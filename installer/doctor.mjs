/** @fileoverview Diagnose installed hosts and run the optional smoke check. */

import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  PLUGIN,
  PLUGIN_ID,
  MIN_CLAUDE,
  isRemote,
  pluginRoot,
  relevantPlugins,
  installedAt,
  ours,
  compareVersions,
} from './source.mjs';
import {WINDOWS, isRecord, readJson, exec} from './system.mjs';
import {
  cursorMode,
  invalidMcp,
  otherRootHint,
  cursorWarnings,
} from './plan-cursor.mjs';
import {TOOLS, probe, handshake} from './verify.mjs';

/** @import {Harness, Options, Clone, Env, Result, Check} from './types.mjs' */

const MIN_AGENT = '2026.08.11';

/** @param {Options} options */
function smokeUnavailable(options) {
  if (WINDOWS) return 'unavailable on Windows';
  if (options.scope && options.scope !== 'user') return 'user scope only';
}

/**
 * Describe the selected checks without detecting hosts or starting workers.
 * @param {Options} options
 */
export function previewDoctor(options) {
  const both = !options.claude && !options.cursor;
  console.log('Dry run. No checks or prompts will run.');
  console.log('→ Check Node');
  if (options.claude || both) {
    const scope = options.scope ? ` at ${options.scope} scope` : '';
    console.log(
      options.cliOnly
        ? '→ Verify Claude Code CLI-only files and runtime'
        : `→ Check Claude Code files and verify the CLI or plugin MCP server${scope}`,
    );
    if (options.smoke) {
      const reason = smokeUnavailable(options);
      if (reason) console.log(`· Claude Code smoke skipped: ${reason}`);
      else
        console.log(
          '→ Send one smoke prompt if an enabled user-scope plugin passes verification',
        );
    }
  }
  if (options.cursor || both) {
    console.log(
      options.cliOnly
        ? '→ Verify Cursor CLI-only files and runtime'
        : '→ Check Cursor configuration, links, plugins and runtime',
    );
  }
}

/**
 * @param {Options} options
 * @param {Env} env
 */
export function doctor(options, env) {
  if (options.dryRun) {
    previewDoctor(options);
    return true;
  }
  /** @type {Check[]} */
  const checks = [
    {status: 'ok', harness: 'node', text: `Node ${process.versions.node}`},
  ];
  if (options.claude) checks.push(...claudeChecks(options, env));
  if (options.cursor) checks.push(...cursorChecks(options, env));
  const marks = {ok: '✔', warn: '⚠', fail: '✖', skip: '·'};
  for (const check of checks) {
    const name = {node: 'Node', claude: 'Claude Code', cursor: 'Cursor'}[
      check.harness
    ];
    console.log(`${marks[check.status]} ${name}: ${check.text}`);
  }
  return !checks.some(check => check.status === 'fail');
}

/**
 * @param {Options} options
 * @param {Env} env
 * @returns {Check[]}
 */
function claudeChecks(options, env) {
  const version = env.claude.version;
  if (!version) {
    return [
      {status: 'skip', harness: 'claude', text: '`claude` is not on PATH'},
    ];
  }
  /** @type {Check[]} */
  const checks = [
    {
      status: compareVersions(version, MIN_CLAUDE) < 0 ? 'warn' : 'ok',
      harness: 'claude',
      text: `Claude Code ${version} (installer needs ${MIN_CLAUDE}+)`,
    },
  ];
  if (env.claude.pluginListFailed) {
    checks.push({
      status: 'fail',
      harness: 'claude',
      text: 'Cannot verify the Claude Code plugin list',
    });
    return checks;
  }
  const plugins = options.scope
    ? installedAt(env, options.scope)
    : relevantPlugins(env);
  if (!plugins.length) {
    const scope = options.scope ? ` at ${options.scope} scope` : '';
    checks.push({
      status: options.scope ? 'fail' : 'skip',
      harness: 'claude',
      text: `${PLUGIN_ID} not installed${scope}`,
    });
  }
  const roots = new Set();
  let userPlugin = false;
  for (const plugin of plugins) {
    const root = pluginRoot(plugin);
    if (!plugin.enabled || !root) {
      checks.push({
        status: plugin.enabled ? 'fail' : 'warn',
        harness: 'claude',
        text: `${plugin.scope} scope, ${plugin.enabled ? 'missing installation root' : 'disabled'}, worker check skipped`,
      });
      continue;
    }
    if (plugin.scope === 'user') userPlugin = true;
    const where = plugin.readFromFolder
      ? 'in place (edits apply after /reload-plugins)'
      : 'copied (run update after changes)';
    checks.push({
      status: 'ok',
      harness: 'claude',
      text: `${plugin.scope} scope, enabled, ${where}`,
    });
    if (roots.has(root)) continue;
    if (!roots.size) checks.push(claudeDetails(env));
    roots.add(root);
    checks.push(claudeAgentsCheck(root));
    checks.push(asCheck('claude', handshake(root, 'claude')));
  }
  if (options.smoke) {
    const reason = smokeUnavailable(options);
    if (reason || !userPlugin || checks.some(check => check.status === 'fail'))
      checks.push({
        status: 'skip',
        harness: 'claude',
        text: `smoke skipped: ${reason ?? 'requires a verified, enabled user plugin'}`,
      });
    else checks.push(claudeSmoke());
  }
  return checks;
}

/**
 * @param {Env} env
 * @returns {Check}
 */
function claudeDetails(env) {
  const details = exec('claude', ['plugin', 'details', PLUGIN_ID], {
    cwd: env.cwd,
  });
  const count = (/** @type {string} */ label) =>
    Number(new RegExp(`${label} \\((\\d+)\\)`).exec(details.stdout)?.[1] ?? -1);
  // `plugin details` doesn't count agents listed by file; check those below.
  const skills = count('Skills');
  const servers = count('MCP servers');
  return {
    status: details.ok && skills === 1 && servers === 1 ? 'ok' : 'fail',
    harness: 'claude',
    text: `${skills} skill, ${servers} MCP server (expected 1, 1)`,
  };
}

/**
 * @param {string} root
 * @returns {Check}
 */
function claudeAgentsCheck(root) {
  const manifest = readJson(join(root, '.claude-plugin', 'plugin.json'));
  const agents = isRecord(manifest) ? manifest.agents : undefined;
  const files = Array.isArray(agents) ? agents.map(String) : [];
  const missing = files.filter(file => !existsSync(join(root, file)));
  return {
    status: files.length === 3 && !missing.length ? 'ok' : 'fail',
    harness: 'claude',
    text: missing.length
      ? `agent files missing: ${missing.join(', ')}`
      : `${files.length} agents (expected 3)`,
  };
}

/**
 * @param {Options} options
 * @param {Env} env
 * @returns {Check[]}
 */
function cursorChecks(options, env) {
  const cursor = env.cursor;
  if (!cursor.home && !cursor.cli) {
    return [{status: 'skip', harness: 'cursor', text: 'Cursor not found'}];
  }
  /** @type {Check[]} */
  const checks = [];
  if (cursor.cli && cursor.cliVersion) {
    checks.push({
      status: compareVersions(cursor.cliVersion, MIN_AGENT) < 0 ? 'warn' : 'ok',
      harness: 'cursor',
      text: `${cursor.cli} ${cursor.cliVersion} (checks need ${MIN_AGENT}+)`,
    });
  }
  /** @type {Record<string, string>} */
  const policy = {
    true: 'admin settings allow local plugins',
    false: 'admin settings block local plugins: using the user config',
    undefined: 'admin settings unknown: using the user config',
  };
  const mode = cursorMode(options, env);
  checks.push({
    status: 'ok',
    harness: 'cursor',
    text: `${policy[String(cursor.localPlugins)]} (mode: ${mode})`,
  });
  for (const text of cursorWarnings(options, env)) {
    checks.push({status: 'warn', harness: 'cursor', text});
  }
  const configured =
    ['ours', 'stale-node', 'dangling', 'other-root'].includes(
      cursor.mcpState,
    ) ||
    [...cursor.links, ...cursor.extraLinks].some(
      link => link.state !== 'missing' && link.state !== 'foreign',
    );
  if (configured) {
    checks.push(...configChecks(env));
  } else if (cursor.mcpState === 'invalid' && mode === 'config') {
    checks.push({status: 'fail', harness: 'cursor', text: invalidMcp(cursor)});
  } else if (cursor.plugin.state === 'absent') {
    checks.push({status: 'skip', harness: 'cursor', text: 'not installed'});
  }
  if (cursor.plugin.state !== 'absent') checks.push(...pluginChecks(env));
  return checks;
}

/**
 * @param {Env} env
 * @returns {Check[]}
 */
function configChecks(env) {
  const cursor = env.cursor;
  /** @type {Check[]} */
  const checks = [];
  /** @type {Record<string, string>} */
  const problems = {
    missing: `no ${PLUGIN} server in ${cursor.mcpFile}: run install`,
    invalid: invalidMcp(cursor),
    'stale-node': `${cursor.mcpServer?.command} is gone: run install to repair`,
    dangling: `${cursor.mcpServer?.args[0]} is gone: run install to repair`,
    'other-root': otherRootHint(cursor.mcpOtherRoot),
    foreign: `${cursor.mcpFile} has a ${PLUGIN} server that is not ours`,
  };
  if (cursor.mcpState === 'ours' && cursor.mcpServer) {
    checks.push(asCheck('cursor', probe(cursor.mcpServer, cursor.root)));
  } else {
    checks.push({
      status: cursor.mcpState === 'other-root' ? 'warn' : 'fail',
      harness: 'cursor',
      text: problems[cursor.mcpState] ?? cursor.mcpState,
    });
  }
  const elsewhere = cursor.links.filter(link => link.state === 'other-root');
  const broken = cursor.links.filter(
    link => link.state !== 'ours' && link.state !== 'other-root',
  );
  const stale = cursor.extraLinks.filter(
    link => link.state === 'ours' || link.state === 'dangling',
  );
  const hints = new Set(elsewhere.map(link => otherRootHint(link.otherRoot)));
  hints.delete(problems['other-root'] ?? '');
  for (const text of hints)
    checks.push({status: 'warn', harness: 'cursor', text});
  if (broken.length || stale.length) {
    checks.push({
      status: 'fail',
      harness: 'cursor',
      text: `links to fix (run install): ${[...broken, ...stale].map(link => link.path).join(', ')}`,
    });
  } else if (!elsewhere.length) {
    checks.push({
      status: 'ok',
      harness: 'cursor',
      text: `${cursor.links.length} skills and agents linked to ${cursor.root}`,
    });
  }
  if (isRemote(env.source) && cursor.copy.state === 'clone') {
    checks.push(upToDate(cursor.copy));
  }
  if (cursor.cli) checks.push(cliCheck(cursor.cli));
  return checks;
}

/**
 * @param {Env} env
 * @returns {Check[]}
 */
function pluginChecks(env) {
  const plugin = env.cursor.plugin;
  if (plugin.state === 'other' || !plugin.origin) {
    return [
      {
        status: 'fail',
        harness: 'cursor',
        text: `${plugin.path} is not a git clone`,
      },
    ];
  }
  const manifest = readJson(join(plugin.path, '.cursor-plugin', 'plugin.json'));
  const paths = isRecord(manifest) ? [manifest.skills, manifest.agents] : [];
  const missing = paths.filter(
    path => typeof path !== 'string' || !existsSync(join(plugin.path, path)),
  );
  return [
    {
      status: ours(env, plugin) ? 'ok' : 'warn',
      harness: 'cursor',
      text: `plugin clone of ${plugin.origin}${plugin.dirty ? ' with unpublished work' : ''}`,
    },
    upToDate(plugin),
    {
      status: paths.length && !missing.length ? 'ok' : 'fail',
      harness: 'cursor',
      text: missing.length
        ? `manifest paths missing: ${missing.join(', ')}`
        : 'manifest skills and agents paths exist',
    },
    ours(env, plugin)
      ? asCheck('cursor', handshake(plugin.path, 'cursor'))
      : {
          status: 'warn',
          harness: 'cursor',
          text: 'not starting its MCP server: the clone is not this install',
        },
  ];
}

/**
 * @param {Clone} clone
 * @returns {Check}
 */
function upToDate(clone) {
  const origin = clone.origin ?? '';
  const head = exec('git', [
    '-C',
    clone.path,
    'rev-parse',
    'HEAD',
  ]).stdout.trim();
  const upstream = isRemote(origin)
    ? exec('git', ['ls-remote', origin, 'HEAD']).stdout.split(/\s/)[0]
    : exec('git', ['-C', origin, 'rev-parse', 'HEAD']).stdout.trim();
  const current = Boolean(upstream) && upstream === head;
  return {
    status: current ? 'ok' : 'warn',
    harness: 'cursor',
    text: current
      ? `${clone.path} is up to date`
      : `${clone.path} differs from its source: run update`,
  };
}

/**
 * The `mcp` commands read ~/.cursor/mcp.json only, never plugins.
 * @param {string} cli
 * @returns {Check}
 */
function cliCheck(cli) {
  const listed = exec(cli, ['mcp', 'list'], {timeout: 60_000});
  const line = listed.stdout
    .split('\n')
    .find(row => row.startsWith(`${PLUGIN}:`));
  if (!line) {
    return {
      status: 'warn',
      harness: 'cursor',
      text: `\`${cli} mcp list\` doesn't show ${PLUGIN}: check Customize in Cursor`,
    };
  }
  const tools = exec(cli, ['mcp', 'list-tools', PLUGIN], {timeout: 60_000});
  const missing = TOOLS.filter(tool => !tools.stdout.includes(tool));
  return {
    status: missing.length ? 'fail' : 'ok',
    harness: 'cursor',
    text: missing.length
      ? `${cli}: ${line.trim()}; tools missing: ${missing.join(', ')}`
      : `${cli} connects to ${PLUGIN}: ${TOOLS.join(', ')}`,
  };
}

/**
 * @param {Harness} harness
 * @param {Result} result
 * @returns {Check}
 */
function asCheck(harness, result) {
  return {status: result.ok ? 'ok' : 'fail', harness, text: result.message};
}

/** Verify the tool's output file independently of the model's reply.
 * @param {unknown} result */
function smokePassed(result) {
  if (
    !isRecord(result) ||
    result.technique !== 'bva' ||
    !isRecord(result.fields)
  )
    return false;
  const price = result.fields.price;
  const expected = [0, 0.01, 999.99, 1000];
  return (
    Array.isArray(price) &&
    price.length === expected.length &&
    expected.every((value, i) => {
      const item = price[i];
      return (
        isRecord(item) &&
        item.value === value &&
        item.valid === (i === 1 || i === 2)
      );
    })
  );
}

/**
 * Runs in an empty temp folder, so no project settings or hooks load; the
 * model may call only the bva tool. Local and project installs don't load
 * there, and Windows would split the prompt (see exec), so both are skipped.
 * @returns {Check}
 */
function claudeSmoke() {
  const dir = mkdtempSync(join(tmpdir(), 'qaf-smoke-'));
  const out = 'generated/smoke.json';
  const prompt =
    'Call the bva tool of the qa-framework MCP server once with ' +
    `cwd=${dir}, name=price, min=0.01, max=999.99, step=0.01, out=${out}. ` +
    'Do nothing else.';
  try {
    const run = exec(
      'claude',
      [
        '-p',
        prompt,
        '--allowedTools=mcp__plugin_qa-framework_qa-framework__bva,ToolSearch',
      ],
      {cwd: dir, timeout: 300_000, input: ''},
    );
    if (!run.ok)
      return {
        status: 'fail',
        harness: 'claude',
        text: `smoke failed: ${run.stderr.trim()}`,
      };
    const passed = smokePassed(readJson(join(dir, out)));
    return {
      status: passed ? 'ok' : 'fail',
      harness: 'claude',
      text: passed
        ? 'smoke: verified bva price boundaries'
        : 'smoke failed: missing or invalid bva output',
    };
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}
