/** @fileoverview Check the installed files and exercise the MCP server and workers. */

import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {hasRuntime, runtimeIdentity} from './portable.mjs';
import {PLUGIN, PLUGIN_ID, pluginRoot, installedAt, ours} from './source.mjs';
import {isRecord, readJson} from './system.mjs';
import {
  hasQaEntry,
  detectClaude,
  classifyLink,
  detectClone,
  readMcpFile,
} from './detect.mjs';

/** @import {Harness, McpServer, Env, Step, Result} from './types.mjs' */

export const TOOLS = [
  'bva',
  'ep',
  'pairwise',
  'qa_workflow',
  'qa_check',
  'qa_plan',
  'qa_handoff',
];

/** Handoffs use a lower-case SHA-256 digest. @param {unknown} value */
export function validSnapshotId(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** @param {string} root */
function runtimeProblem(root) {
  const pkg = readJson(join(root, 'package.json'));
  if (isRecord(pkg) && pkg.name === PLUGIN && pkg.version === '0.5.4')
    return 'QA 0.5.4 has no qa_handoff. Refresh the installed plugin and run doctor again.';
  if (isRecord(pkg) && pkg.name === PLUGIN && pkg.version === '0.6.0')
    return 'QA 0.6.0 has no ordered reviews. Refresh the installed plugin and run doctor again.';
  return hasRuntime(root) ? undefined : 'Incomplete QA runtime';
}

/**
 * Exercise the guide and inline workers on synthetic data before cleanup.
 * @param {McpServer} server
 * @param {string} [root]
 * @returns {Result}
 */
export function probe(server, root = join(import.meta.dirname, '..')) {
  const problem = runtimeProblem(root);
  if (problem) return {ok: false, message: problem};
  const rpc = (/** @type {number} */ id, /** @type {string} */ method) =>
    JSON.stringify({jsonrpc: '2.0', id, method, params: {}});
  const call = (
    /** @type {number} */ id,
    /** @type {string} */ name,
    /** @type {object} */ args,
  ) =>
    JSON.stringify({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: {name, arguments: args},
    });
  const child = spawnSync(server.command, server.args, {
    encoding: 'utf8',
    timeout: 30_000,
    input: [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {protocolVersion: '2025-06-18'},
      }),
      JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
      rpc(2, 'tools/list'),
      call(3, 'qa_workflow', {}),
      call(6, 'qa_handoff', {
        spec: {
          fields: [{name: 'sample', type: 'enum', values: ['ok'], invalid: []}],
        },
      }),
      call(4, 'qa_check', {
        spec: {
          fields: [{name: 'sample', type: 'enum', values: ['ok'], invalid: []}],
        },
      }),
      call(5, 'qa_plan', {
        revision: 'probe',
        claims: [
          {
            id: 'sample',
            source: 'probe',
            statement: 'Check availability',
            confidence: 'unknown',
            risk: 'low',
          },
        ],
      }),
    ].join('\n'),
  });
  if (child.error) return {ok: false, message: child.error.message};
  if (child.status !== 0)
    return {
      ok: false,
      message: `MCP server exited with ${child.status ?? child.signal}`,
    };
  /** @type {string[]} */
  let names = [];
  const pkg = readJson(join(root, 'package.json'));
  if (!isRecord(pkg) || typeof pkg.version !== 'string')
    return {ok: false, message: 'Invalid QA version'};
  let initialized = false;
  let hasGuide = false;
  let hasCheck = false;
  let hasHandoff = false;
  let hasPlan = false;
  for (const line of (child.stdout ?? '').split('\n')) {
    /** @type {unknown} */
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(message) || message.jsonrpc !== '2.0') continue;
    if (message.error !== undefined)
      return {ok: false, message: `MCP error on request ${String(message.id)}`};
    if (message.id === 1 && isRecord(message.result)) {
      const ready = message.result;
      initialized =
        ready.protocolVersion === '2025-06-18' &&
        isRecord(ready.capabilities) &&
        isRecord(ready.capabilities.tools) &&
        isRecord(ready.serverInfo) &&
        ready.serverInfo.name === PLUGIN &&
        ready.serverInfo.version === pkg.version;
    }
    const result = message.id === 2 ? message.result : undefined;
    if (
      message.id === 3 &&
      isRecord(message.result) &&
      !message.result.isError
    ) {
      const content = message.result.content;
      hasGuide =
        Array.isArray(content) &&
        content.some(
          c =>
            isRecord(c) &&
            typeof c.text === 'string' &&
            c.text.includes('qa_check'),
        );
    }
    if (
      (message.id === 4 || message.id === 5 || message.id === 6) &&
      isRecord(message.result) &&
      !message.result.isError
    ) {
      const content = message.result.content;
      const first = Array.isArray(content) ? content[0] : undefined;
      if (isRecord(first) && typeof first.text === 'string') {
        try {
          /** @type {unknown} */
          const reply = JSON.parse(first.text);
          if (isRecord(reply) && isRecord(reply.summary)) {
            if (message.id === 6)
              hasHandoff =
                reply.generatorVersion === pkg.version &&
                validSnapshotId(reply.snapshotId) &&
                reply.summary.positive === 1;
            else if (message.id === 4)
              hasCheck =
                reply.summary.positive === 1 && reply.summary.negative === 0;
            else
              hasPlan =
                reply.summary.claims === 1 && reply.verdict === 'unverified';
          }
        } catch {
          return {ok: false, message: 'Invalid QA worker response'};
        }
      }
    }
    const tools = isRecord(result) ? result.tools : undefined;
    if (Array.isArray(tools)) {
      names = tools.map(t => (isRecord(t) ? String(t.name) : ''));
    }
  }
  const missing = TOOLS.filter(tool => !names.includes(tool));
  if (!initialized) missing.push('MCP initialization');
  if (!hasGuide) missing.push('QA guide');
  if (!hasCheck) missing.push('qa_check response');
  if (!hasHandoff) missing.push('qa_handoff response');
  if (!hasPlan) missing.push('qa_plan response');
  return missing.length
    ? {
        ok: false,
        message: `missing ${missing.join(', ')}; ${child.stderr.trim() || 'no output'}`,
      }
    : {
        ok: true,
        message: `MCP server answers: ${names.join(', ')} ${runtimeIdentity(root)}`,
      };
}

/**
 * Starts the worker declared in the manifest. This checks the worker
 * independently of whether a host has loaded the plugin.
 * @param {string} root
 * @param {Harness} harness
 * @returns {Result}
 */
export function handshake(root, harness) {
  const problem = runtimeProblem(root);
  if (problem) return {ok: false, message: problem};
  const manifest =
    harness === 'claude'
      ? readJson(join(root, '.claude-plugin', 'plugin.json'))
      : readJson(join(root, 'mcp.json'));
  const servers = isRecord(manifest) ? manifest.mcpServers : undefined;
  const server = isRecord(servers) ? servers[PLUGIN] : undefined;
  if (
    !isRecord(server) ||
    typeof server.command !== 'string' ||
    !Array.isArray(server.args)
  ) {
    return {
      ok: false,
      message: `no ${PLUGIN} server in the ${harness} manifest`,
    };
  }
  const variable =
    harness === 'claude' ? '${CLAUDE_PLUGIN_ROOT}' : '${CURSOR_PLUGIN_ROOT}';
  const expand = (/** @type {unknown} */ value) =>
    String(value).split(variable).join(root);
  return probe(
    {
      command: expand(server.command),
      args: server.args.map(expand),
    },
    root,
  );
}

/**
 * @param {Extract<Step, {kind: 'verify'}>} step
 * @param {Env} env
 * @returns {Result}
 */
export function verifyResult(step, env) {
  const home = join(homedir(), '.cursor');
  if (step.harness === 'cursor' && step.mode === 'config') {
    const problem = runtimeProblem(env.cursor.root);
    if (problem) return {ok: false, message: problem};
    const {mcpServer, mcpState} = readMcpFile(
      join(home, 'mcp.json'),
      env.cursor.root,
      env.node,
    );
    const qa = join(home, 'skills', 'qa');
    if (classifyLink(qa, env.cursor.root).state !== 'ours' || !hasQaEntry(qa)) {
      return {ok: false, message: `Missing or unrelated QA skill: ${qa}`};
    }
    const broken = env.cursor.links.find(
      link =>
        classifyLink(link.path, env.cursor.root).state !== 'ours' ||
        (basename(dirname(link.path)) === 'skills' &&
          !existsSync(join(link.path, 'SKILL.md'))),
    );
    if (broken)
      return {
        ok: false,
        message: `Missing or unrelated Cursor link: ${broken.path}`,
      };
    if (mcpServer && mcpState === 'ours')
      return probe(mcpServer, env.cursor.root);
    return {
      ok: false,
      message: `the ${PLUGIN} server in ~/.cursor/mcp.json is ${mcpState}, not started`,
    };
  }
  if (step.harness === 'cursor') {
    const clone = detectClone(join(home, 'plugins', 'local', PLUGIN), env.git);
    return ours(env, clone)
      ? handshake(clone.path, 'cursor')
      : {ok: false, message: `${clone.path} is not this install, not started`};
  }
  const fresh = {...env, claude: detectClaude()};
  if (fresh.claude.pluginListFailed)
    return {ok: false, message: 'Cannot verify the Claude Code plugin list'};
  const scope = step.scope ?? 'user';
  const name = `${PLUGIN_ID} at ${scope} scope`;
  const installed = installedAt(fresh, scope);
  if (!installed.length)
    return {
      ok: false,
      message: `${name} is not listed by \`claude plugin list\``,
    };
  const enabled = installed.filter(plugin => plugin.enabled);
  if (!enabled.length) return {ok: false, message: `${name} is disabled`};
  const root = enabled.map(pluginRoot).find(Boolean);
  if (!root) return {ok: false, message: `${name} has no installation root`};
  const worker = handshake(root, 'claude');
  return {ok: worker.ok, message: `${name} enabled. ${worker.message}`};
}
