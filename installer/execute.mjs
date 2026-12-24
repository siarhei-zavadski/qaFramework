/** @fileoverview Apply a plan and stop on failure before any cleanup. */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {dirname} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {PLUGIN, ours} from './source.mjs';
import {WINDOWS, isRecord, exec} from './system.mjs';
import {canRemoveMarketplace} from './plan-claude.mjs';
import {
  classifyLink,
  detectClaude,
  detectClone,
  parseJsonc,
} from './detect.mjs';
import {verifyResult} from './verify.mjs';

/** @import {Harness, Options, Env, RunStep, Step, Result} from './types.mjs' */

/**
 * Last line of `claude plugin … --json`; usage errors print none.
 * @param {string} stdout
 * @returns {Result}
 */
export function parseResult(stdout) {
  const last = stdout.trim().split('\n').at(-1) ?? '';
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(last);
  } catch {
    return {ok: false, message: 'no result line'};
  }
  if (
    !isRecord(parsed) ||
    typeof parsed.command !== 'string' ||
    typeof parsed.outcome !== 'string' ||
    typeof parsed.message !== 'string'
  ) {
    return {ok: false, message: 'no result line'};
  }
  const code =
    typeof parsed.failureCode === 'string' ? ` (${parsed.failureCode})` : '';
  return {ok: parsed.outcome === 'ok', message: `${parsed.message}${code}`};
}

/**
 * @param {Step[]} steps
 * @param {Options} options
 * @param {Env} env
 * @returns {boolean}
 */
export function runSteps(steps, options, env) {
  if (steps.some(step => step.kind === 'stop')) {
    for (const step of steps) {
      if (step.kind === 'stop') print('✖', step.harness, step.text);
    }
    console.log('Nothing was changed.');
    return false;
  }
  for (const step of steps) {
    if (!runStep(step, options.dryRun, env)) return false;
  }
  return true;
}

/**
 * @param {Step} step
 * @returns {string | undefined} what a changing step does
 */
export function describe(step) {
  switch (step.kind) {
    case 'run':
      return [step.cmd, ...step.args].join(' ');
    case 'remove':
      return `delete ${step.path}`;
    case 'link':
      return `link ${step.path} -> ${step.target}`;
    case 'unlink':
      return `unlink ${step.path}`;
    case 'mcp-set':
      return `add ${PLUGIN} to ${step.file}: ${step.server.command} ${step.server.args.join(' ')}`;
    case 'mcp-remove':
      return `remove ${PLUGIN} from ${step.file}`;
    default:
      return undefined;
  }
}

/**
 * @param {Step} step
 * @param {boolean} dryRun
 * @param {Env} env
 */
function runStep(step, dryRun, env) {
  if (step.kind === 'note') {
    print('i', step.harness, step.text);
    return true;
  }
  if (step.kind === 'skip') {
    print('·', step.harness, step.text);
    return true;
  }
  if (step.kind === 'stop') return false;
  if (step.kind === 'verify') return verify(step, dryRun, env);
  if (step.kind === 'run') return runCommand(step, dryRun, env);
  print('→', step.harness, describe(step) ?? '');
  if (dryRun) return true;
  if (step.kind === 'remove') {
    const clone = detectClone(step.path, env.git, 'uninstall');
    if (!ours(env, clone) || clone.dirty) {
      print('✖', 'cursor', `Clone changed since preflight: ${step.path}`);
      return false;
    }
    rmSync(step.path, {recursive: true, force: true});
  } else if (step.kind === 'link') {
    mkdirSync(dirname(step.path), {recursive: true});
    // ponytail: Windows file symlinks need Developer Mode; dirs use junctions.
    const type = WINDOWS && !step.path.endsWith('.md') ? 'junction' : undefined;
    symlinkSync(step.target, step.path, type);
  } else if (step.kind === 'unlink') {
    const {state} = classifyLink(step.path, env.cursor.root);
    if (state !== 'ours' && state !== 'dangling') {
      print('✖', 'cursor', `Link changed since preflight: ${step.path}`);
      return false;
    }
    unlinkSync(step.path);
  } else if (step.kind === 'mcp-set' || step.kind === 'mcp-remove') {
    if (!editMcpFile(step)) {
      print(
        '✖',
        'cursor',
        `MCP configuration changed since preflight: ${step.file}`,
      );
      return false;
    }
  }
  return true;
}

/**
 * Sets or removes the qa-framework server, keeping everything else.
 * @param {Extract<Step, {kind: 'mcp-set' | 'mcp-remove'}>} step
 */
function editMcpFile(step) {
  const {file, expected} = step;
  const exists = existsSync(file);
  const {value: config, comments} = parseJsonc(
    exists ? readFileSync(file, 'utf8') : '',
  );
  if (comments || !isRecord(config)) return false;
  const {mcpServers: servers = {}} = config;
  if (!isRecord(servers) || !isDeepStrictEqual(servers[PLUGIN], expected))
    return false;
  if (step.kind === 'mcp-set') {
    servers[PLUGIN] = {...expected, ...step.server};
  } else {
    if (!expected) return false;
    delete servers[PLUGIN];
  }
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(
    file,
    `${JSON.stringify({...config, mcpServers: servers}, null, 2)}\n`,
    {flag: exists ? 'w' : 'wx'},
  );
  return true;
}

/**
 * @param {RunStep} step
 * @param {boolean} dryRun
 * @param {Env} env
 */
function runCommand(step, dryRun, env) {
  print('→', step.harness, describe(step) ?? '');
  if (dryRun) return true;
  if (step.recheckMarketplace) {
    const claude = detectClaude((cmd, args) =>
      exec(cmd, args, {cwd: step.cwd}),
    );
    if (!canRemoveMarketplace({...env, claude})) {
      print(
        '✖',
        'claude',
        'Cannot confirm an unused marketplace from the expected source. Marketplace kept.',
      );
      return false;
    }
  }
  const child = exec(step.cmd, step.args, {cwd: step.cwd, timeout: 300_000});
  const result = step.json
    ? parseResult(child.stdout)
    : {ok: child.ok, message: child.stderr.trim()};
  if (result.ok && child.ok) {
    if (step.json) print(' ', step.harness, result.message);
    return true;
  }
  print('✖', step.harness, `exit ${child.status}: ${result.message}`);
  if (child.stderr.trim()) console.error(child.stderr.trim());
  return false;
}

/**
 * @param {Extract<Step, {kind: 'verify'}>} step
 * @param {boolean} dryRun
 * @param {Env} env
 */
function verify(step, dryRun, env) {
  if (dryRun) {
    print('→', step.harness, 'check that the installed MCP server answers');
    return true;
  }
  const result = verifyResult(step, env);
  print(result.ok ? '✔' : '✖', step.harness, result.message);
  return result.ok;
}

/**
 * @param {string} mark
 * @param {Harness} harness
 * @param {string} text
 */
function print(mark, harness, text) {
  const name = harness === 'claude' ? 'Claude Code' : 'Cursor';
  console.log(`${mark} ${name}: ${text}`);
}
