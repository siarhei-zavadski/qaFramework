/** @fileoverview Parse options and coordinate setup for Claude Code and Cursor. */

import {createInterface} from 'node:readline/promises';
import {isRemote, normalizeSource} from './source.mjs';
import {planSteps} from './plan.mjs';
import {detect} from './detect.mjs';
import {runSteps, describe} from './execute.mjs';
import {doctor, previewDoctor} from './doctor.mjs';
import {nativeSetup, validateNativeOptions} from './native.mjs';

/** @typedef {import('./types.mjs').Command} Command */
/** @typedef {import('./types.mjs').Scope} Scope */
/** @typedef {import('./types.mjs').CursorMode} CursorMode */
/** @typedef {import('./types.mjs').Harness} Harness */
/** @typedef {import('./types.mjs').Options} Options */
/** @typedef {import('./types.mjs').ClaudePlugin} ClaudePlugin */
/** @typedef {import('./types.mjs').ClaudeEnv} ClaudeEnv */
/** @typedef {import('./types.mjs').Clone} Clone */
/** @typedef {import('./types.mjs').McpServer} McpServer */
/** @typedef {import('./types.mjs').EntryState} EntryState */
/** @typedef {import('./types.mjs').Link} Link */
/** @typedef {import('./types.mjs').CursorEnv} CursorEnv */
/** @typedef {import('./types.mjs').Env} Env */
/** @typedef {import('./types.mjs').RunStep} RunStep */
/** @typedef {import('./types.mjs').Step} Step */
/** @typedef {import('./types.mjs').Result} Result */
/** @typedef {import('./types.mjs').Planner} Planner */
/** @typedef {import('./types.mjs').Check} Check */

export {
  PLUGIN,
  MARKETPLACE,
  PLUGIN_ID,
  isRemote,
  resolveSource,
  pluginRoot,
  compareVersions,
} from './source.mjs';
export {planSteps} from './plan.mjs';
export {cursorMode, cursorWarnings} from './plan-cursor.mjs';
export {detect, parseJsonc} from './detect.mjs';
export {parseResult, runSteps} from './execute.mjs';
export {probe, handshake} from './verify.mjs';
export {doctor} from './doctor.mjs';

const OWN_REPO = 'siarhei-zavadski/qaFramework';
const COMMANDS = ['install', 'update', 'uninstall', 'doctor', 'help'];
const SCOPES = ['user', 'local', 'project'];
const CURSOR_MODES = ['config', 'plugin'];

export const USAGE = `Usage: npx github:siarhei-zavadski/qaFramework [command] [options]

Commands:
  mcp        Start the MCP server on stdin and stdout
  guide      Print instructions for any LLM. Use guide [auto|design|repo|change]
             or guide section <name> or guide sections <name> ...
  review     Follow the ordered QA steps over one JSON Lines session
  knowledge  Use stats, list, graph, resolve or select (JSON on stdin)
  plan       Rank claims and reconcile evidence from stdin
  handoff    Return QA data from stdin [--summary] [--out generated/name.json]
  check      Check JSON from stdin [--summary] [--out generated/name.json]
  install    Install for Claude Code, Cursor or both (default)
  update     Update what is installed
  uninstall  Remove the installation
  doctor     Check the installation and change nothing
  help       Show this text

Options:
  --cli-only             Install the native qa skill and agents without MCP.
                         User scope only. Select --claude or --cursor or both.
  --claude               Claude Code
  --cursor               Cursor (desktop and the agent CLI)
  --scope <scope>        Claude Code scope: user, local or project. The default
                         is user for install and uninstall. Doctor and update
                         check all applicable scopes unless you select one.
  --cursor-mode <mode>   config: ~/.cursor/mcp.json and links to the skill
                         and agents. plugin: a local plugin. If you do not
                         set it, the installer uses plugin when your Cursor
                         admin permits local plugins, and config if not.
  --source <source>      A local checkout path or owner/repo
  --yes, -y              Do not ask for approval to uninstall
  --dry-run              Print the steps and do not run them
  --smoke                With doctor: send at most one real bva prompt for an
                         enabled Claude Code user plugin. Skipped on Windows
                         and with --dry-run.

For installation, omit --claude and --cursor to choose the tools interactively.`;

/**
 * @param {string[]} argv
 * @returns {Options}
 */
export function parseArgs(argv) {
  /** @type {Options} */
  const options = {
    command: 'install',
    claude: false,
    cursor: false,
    scope: undefined,
    cursorMode: undefined,
    source: undefined,
    yes: false,
    dryRun: false,
    smoke: false,
  };
  let commandSeen = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const [flag, inline] = arg.startsWith('--') ? arg.split(/=(.*)/s) : [arg];
    const value = () => {
      const next = inline ?? argv[++i];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`${flag} needs a value`);
      }
      return next;
    };
    if (arg === '--cli-only') options.cliOnly = true;
    else if (flag === '--claude') options.claude = true;
    else if (flag === '--cursor') options.cursor = true;
    else if (flag === '--yes' || flag === '-y') options.yes = true;
    else if (flag === '--dry-run') options.dryRun = true;
    else if (flag === '--smoke') options.smoke = true;
    else if (flag === '--help' || flag === '-h') options.command = 'help';
    else if (flag === '--source') options.source = value();
    else if (flag === '--scope') {
      const scope = value();
      if (!isScope(scope)) {
        throw new Error(`--scope must be one of ${SCOPES.join(', ')}`);
      }
      options.scope = scope;
    } else if (flag === '--cursor-mode') {
      const mode = value();
      if (!isCursorMode(mode)) {
        throw new Error(
          `--cursor-mode must be one of ${CURSOR_MODES.join(', ')}`,
        );
      }
      options.cursorMode = mode;
    } else if (!commandSeen && isCommand(arg)) {
      options.command = options.command === 'help' ? 'help' : arg;
      commandSeen = true;
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  if (options.cliOnly && options.command !== 'help')
    validateNativeOptions(options);
  return options;
}

/**
 * @param {string} value
 * @returns {value is Command}
 */
function isCommand(value) {
  return COMMANDS.includes(value);
}

/**
 * @param {string} value
 * @returns {value is Scope}
 */
function isScope(value) {
  return SCOPES.includes(value);
}

/**
 * @param {string} value
 * @returns {value is CursorMode}
 */
function isCursorMode(value) {
  return CURSOR_MODES.includes(value);
}

/**
 * @param {Options} options
 * @param {Env} env
 */
export async function choose(options, env) {
  if (options.claude || options.cursor) return;
  if (options.command === 'doctor') {
    options.claude = true;
    options.cursor = true;
    return;
  }
  if (!env.tty) {
    throw new Error(
      `choose the tools: pass --claude, --cursor or both\n\n${USAGE}`,
    );
  }
  const found = (/** @type {boolean} */ yes) => (yes ? 'found' : 'not found');
  const rl = createInterface({input: process.stdin, output: process.stdout});
  try {
    console.log(
      `${options.command} qaFramework for:\n` +
        `  1) Claude Code (${found(Boolean(env.claude.version))})\n` +
        `  2) Cursor (${found(env.cursor.home || Boolean(env.cursor.cli))})\n` +
        '  3) Both',
    );
    const tools = await ask(rl, ['1', '2', '3']);
    options.claude = tools !== '2';
    options.cursor = tools !== '1';
    if (options.command !== 'install' || !options.claude || options.scope) {
      return;
    }
    const remote = isRemote(env.source);
    console.log(
      'Claude Code scope:\n' +
        '  1) user: all your projects [Enter]\n' +
        `  2) local: only you, in ${env.cwd}` +
        (remote
          ? `\n  3) project: everyone in ${env.cwd} (committed .claude/settings.json)`
          : ''),
    );
    const answer = await ask(rl, remote ? ['', '1', '2', '3'] : ['', '1', '2']);
    /** @type {Record<string, Scope>} */
    const scopes = {'': 'user', 1: 'user', 2: 'local', 3: 'project'};
    options.scope = scopes[answer];
  } finally {
    rl.close();
  }
}

/**
 * @param {import('node:readline/promises').Interface} rl
 * @param {string[]} valid
 */
async function ask(rl, valid) {
  for (;;) {
    const answer = (await rl.question('> ')).trim();
    if (valid.includes(answer)) return answer;
  }
}

/**
 * Lists what uninstall would change, then asks.
 * @param {Options} options
 * @param {Env} env
 * @param {Step[]} steps
 */
async function confirm(options, env, steps) {
  if (options.dryRun || steps.some(step => step.kind === 'stop')) return true;
  const changes = steps.flatMap(step => {
    const text = describe(step);
    return text ? [text] : [];
  });
  if (!changes.length || options.yes) return true;
  if (!env.tty) throw new Error('pass --yes to uninstall without a terminal');
  console.log(`This will:\n${changes.map(text => `  - ${text}`).join('\n')}`);
  const rl = createInterface({input: process.stdin, output: process.stdout});
  try {
    const answer = await rl.question('Uninstall qaFramework? [y/N] ');
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/**
 * Code from a GitHub repo other than this one runs on the machine (as a
 * plugin and an MCP server), so it needs an explicit yes.
 * @param {Options} options
 * @param {Env} env
 * @param {boolean} runsCode
 */
async function trustSource(options, env, runsCode) {
  const remote = isRemote(env.source);
  if (!remote || normalizeSource(env.source) === normalizeSource(OWN_REPO)) {
    return true;
  }
  if (options.yes || options.dryRun || !runsCode) {
    return true;
  }
  if (!env.tty) {
    throw new Error(`pass --yes to install from ${env.cloneUrl}`);
  }
  const rl = createInterface({input: process.stdin, output: process.stdout});
  try {
    const answer = await rl.question(
      `Install from ${env.cloneUrl}? Its code will run on this machine. [y/N] `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** @param {string[]} argv */
export async function main(argv) {
  try {
    const options = parseArgs(argv);
    if (options.command === 'help') {
      console.log(USAGE);
      return;
    }
    if (options.command === 'doctor' && options.dryRun) {
      previewDoctor(options);
      return;
    }
    const env = detect(options);
    await choose(options, env);
    console.log(
      `qaFramework ${options.command} (${env.mode} mode, source ${env.source})`,
    );
    if (await nativeSetup(options, env, () => trustSource(options, env, true)))
      return;
    if (options.command === 'doctor') {
      if (!doctor(options, env)) process.exitCode = 1;
      return;
    }
    const steps = planSteps(options, env);
    if (
      !(await trustSource(
        options,
        env,
        steps.some(step => step.kind === 'run'),
      ))
    ) {
      console.log('Nothing was changed.');
      return;
    }
    if (
      options.command === 'uninstall' &&
      !(await confirm(options, env, steps))
    ) {
      console.log('Nothing was changed.');
      return;
    }
    if (!runSteps(steps, options, env)) process.exitCode = 1;
  } catch (e) {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
