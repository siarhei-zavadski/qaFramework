/** @fileoverview Read host state, configuration and link ownership. */

import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
} from 'node:fs';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {basename, delimiter, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {hasRuntime} from './portable.mjs';
import {PLUGIN, isRemote, resolveSource, samePath} from './source.mjs';
import {WINDOWS, isRecord, readJson, exec} from './system.mjs';

/** @import {Options, ClaudeEnv, ClaudePlugin, Clone, EntryState, Link, CursorEnv, Env} from './types.mjs' */

/** Read the entry even when directory discovery found no skills. @param {string} dir */
export function hasQaEntry(dir) {
  try {
    const body = readFileSync(join(dir, 'SKILL.md'), 'utf8');
    return /^---\r?\nname: qa\r?\n[\s\S]+?\r?\n---\r?\n\s*\S/.test(body);
  } catch {
    return false;
  }
}

/**
 * @param {Options} options
 * @returns {Env}
 */
export function detect(options) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const mode = existsSync(join(root, '.git')) ? 'checkout' : 'package';
  const {source, cloneUrl} = resolveSource(
    root,
    mode,
    options.source,
    readJson(join(root, 'package.json')),
  );
  const git = exec('git', ['--version']).ok;
  const sourceDirty =
    mode === 'checkout' &&
    git &&
    exec('git', ['-C', root, 'status', '--porcelain']).stdout.trim() !== '';
  const node = stableNode();
  return {
    root,
    mode,
    hasManifests: [root, ...(isRemote(source) ? [] : [source])].every(
      dir =>
        existsSync(join(dir, '.claude-plugin', 'marketplace.json')) &&
        existsSync(join(dir, '.cursor-plugin', 'plugin.json')) &&
        hasRuntime(dir) &&
        hasQaEntry(join(dir, '.cursor', 'skills', 'qa')),
    ),
    source,
    cloneUrl,
    sourceDirty,
    git,
    tty: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    cwd: process.cwd(),
    node,
    claude: detectClaude(),
    cursor: detectCursor(root, source, git, node, options.command),
  };
}

/**
 * The `node` on PATH when it is this Node (often a stable symlink such as
 * /opt/homebrew/bin/node), else this Node's own path.
 */
function stableNode() {
  const name = WINDOWS ? 'node.exe' : 'node';
  const own = realpathSync(process.execPath);
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const candidate = join(dir, name);
    if (dir && existsSync(candidate) && realpathSync(candidate) === own) {
      return candidate;
    }
  }
  return process.execPath;
}

/**
 * An empty list authorizes marketplace cleanup. Never use it as an error value.
 * @param {ReturnType<typeof exec>} result
 * @returns {unknown[] | undefined}
 */
function claudeList(result) {
  if (!result.ok) return undefined;
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(result.stdout);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {unknown} plugin
 * @returns {plugin is ClaudePlugin}
 */
function isClaudePlugin(plugin) {
  return (
    isRecord(plugin) &&
    typeof plugin.id === 'string' &&
    /^[^@\s]+@[^@\s]+$/.test(plugin.id) &&
    typeof plugin.scope === 'string' &&
    plugin.scope.trim().length > 0 &&
    typeof plugin.enabled === 'boolean' &&
    [plugin.installPath, plugin.readFromFolder, plugin.projectPath].every(
      path =>
        path === undefined || (typeof path === 'string' && path.trim() !== ''),
    )
  );
}

/**
 * @param {typeof exec} [run]
 * @returns {ClaudeEnv}
 */
export function detectClaude(run = exec) {
  const version = /\d+\.\d+\.\d+/.exec(
    run('claude', ['--version']).stdout,
  )?.[0];
  if (!version) return {version: undefined, marketplaces: [], plugins: []};
  const markets = claudeList(
    run('claude', ['plugin', 'marketplace', 'list', '--json']),
  );
  const marketplaces = markets?.filter(isRecord) ?? [];
  const entries = claudeList(run('claude', ['plugin', 'list', '--json']));
  const plugins = entries?.filter(isClaudePlugin) ?? [];
  return {
    version,
    marketplaces,
    marketplaceListFailed:
      markets?.length !== marketplaces.length ||
      marketplaces.some(m => typeof m.name !== 'string' || !m.name.trim()),
    plugins,
    pluginListFailed: entries?.length !== plugins.length,
  };
}

/**
 * @param {string} root
 * @param {string} source
 * @param {boolean} git
 * @param {string} node
 * @param {Options['command']} command
 * @returns {CursorEnv}
 */
function detectCursor(root, source, git, node, command) {
  const home = join(homedir(), '.cursor');
  let cli;
  let cliVersion;
  for (const name of ['agent', 'cursor-agent']) {
    const version = /^\d{4}\.\d{2}\.\d{2}\S*/.exec(
      exec(name, ['--version']).stdout.trim(),
    )?.[0];
    if (version) {
      cli = name;
      cliVersion = version;
      break;
    }
  }
  const copy = join(home, PLUGIN);
  const cursorRoot = isRemote(source) ? copy : source;
  const mcpFile = join(home, 'mcp.json');
  const cache = join(home, 'plugins', 'cache');
  /** @type {Link[]} */
  const links = [];
  for (const [kind, files] of /** @type {const} */ ([
    ['skills', false],
    ['agents', true],
  ])) {
    for (const name of listNames(join(root, '.cursor', kind), files)) {
      const path = join(home, kind, name);
      const target = join(cursorRoot, '.cursor', kind, name);
      links.push({path, target, ...classifyLink(path, cursorRoot)});
    }
  }
  const wanted = new Set(links.map(link => link.path));
  const mcp = readMcpFile(mcpFile, cursorRoot, node);
  /** @type {Link[]} */
  const extraLinks = [];
  for (const kind of ['skills', 'agents']) {
    const dir = join(home, kind);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (wanted.has(path)) continue;
      const found = classifyLink(path, cursorRoot);
      if (found.state !== 'foreign') {
        extraLinks.push({path, target: path, ...found});
      }
    }
  }
  return {
    home: existsSync(home),
    cli,
    cliVersion,
    localPlugins: readLocalPluginPolicy(),
    plugin: detectClone(join(home, 'plugins', 'local', PLUGIN), git, command),
    copy: detectClone(copy, git, command),
    root: cursorRoot,
    mcpFile,
    ...mcp,
    links,
    extraLinks,
    marketplaceCopies: existsSync(cache)
      ? readdirSync(cache)
          .map(market => join(cache, market, PLUGIN))
          .filter(path => existsSync(path))
      : [],
  };
}

/**
 * A link is ours when it points at `<root>/.cursor/{skills,agents}/<its own
 * name>`; `dangling` when such a target is gone; `other-root` when it points
 * into another qaFramework tree.
 * Never infer ownership from a name, even if the target is missing.
 * @param {string} path
 * @param {string} cursorRoot
 * @returns {{state: EntryState, otherRoot: string | undefined}}
 */
export function classifyLink(path, cursorRoot) {
  let current;
  try {
    if (!lstatSync(path).isSymbolicLink()) {
      return {state: 'foreign', otherRoot: undefined};
    }
    current = resolve(dirname(path), readlinkSync(path));
  } catch {
    return {state: 'missing', otherRoot: undefined};
  }
  const match = /^(.*)[/\\]\.cursor[/\\](skills|agents)[/\\]([^/\\]+)$/.exec(
    current,
  );
  if (
    !match ||
    match[3] !== basename(path) ||
    match[2] !== basename(dirname(path))
  ) {
    return {state: 'foreign', otherRoot: undefined};
  }
  const root = match[1] ?? '';
  return classifyRoot(root, current, cursorRoot);
}

/**
 * @param {string} root
 * @param {string} target
 * @param {string} cursorRoot
 * @returns {{state: EntryState, otherRoot: string | undefined}}
 */
function classifyRoot(root, target, cursorRoot) {
  if (samePath(root, cursorRoot)) {
    return {
      state: existsSync(target) ? 'ours' : 'dangling',
      otherRoot: undefined,
    };
  }
  return existsSync(join(root, '.cursor-plugin', 'plugin.json'))
    ? {state: 'other-root', otherRoot: root}
    : {state: 'foreign', otherRoot: undefined};
}

/**
 * @param {string} dir
 * @param {boolean} files
 */
function listNames(dir, files) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes: true})
    .filter(entry => (files ? entry.name.endsWith('.md') : entry.isDirectory()))
    .map(entry => entry.name)
    .sort();
}

/**
 * Removal also checks ignored files such as projects/ and generated/.
 * @param {string} path
 * @param {boolean} git
 * @param {Options['command']} [command]
 * @returns {Clone}
 */
export function detectClone(path, git, command = 'uninstall') {
  if (!existsSync(join(path, '.git'))) {
    return {
      path,
      state: existsSync(path) ? 'other' : 'absent',
      origin: undefined,
      dirty: false,
    };
  }
  if (!git) return {path, state: 'clone', origin: undefined, dirty: true};
  const origin = exec('git', ['remote', 'get-url', 'origin'], {cwd: path});
  return {
    path,
    state: 'clone',
    origin: origin.stdout.trim() || undefined,
    dirty: !origin.ok || hasLocalWork(path, command === 'uninstall'),
  };
}

/** @param {string} path @param {boolean} removing */
function hasLocalWork(path, removing) {
  /** @param {...string} args */
  const inspect = (...args) => exec('git', args, {cwd: path});
  const status = inspect(
    'status',
    '--porcelain=v2',
    '--branch',
    '--show-stash',
    '--untracked-files=normal',
    ...(removing ? ['--ignored'] : []),
  );
  // A clean checkout has only branch headers. A missing upstream has no
  // ahead/behind counts, and a different remote would change the pull source.
  if (
    !status.ok ||
    !/^# branch\.upstream origin\//m.test(status.stdout) ||
    !/^# branch\.ab \+0 -\d+$/m.test(status.stdout) ||
    status.stdout
      .trimEnd()
      .split('\n')
      .some(line => !line.startsWith('# branch.'))
  )
    return true;
  // Status covers only the current branch. One commit outside origin is enough.
  const local = inspect(
    'rev-list',
    '--max-count=1',
    '--branches',
    '--tags',
    '--not',
    '--remotes=origin',
  );
  if (!local.ok || local.stdout.trim() !== '') return true;
  // A second checkout can depend on this clone even with a detached HEAD.
  const trees = inspect('worktree', 'list', '--porcelain');
  if (!trees.ok || trees.stdout.match(/^worktree /gm)?.length !== 1)
    return true;
  // Lowercase tags mean assume-unchanged. S means skip-worktree.
  const index = inspect('ls-files', '-v', '-z');
  return !index.ok || /(?:^|\0)[a-zS] /.test(index.stdout);
}

/**
 * @param {string} file
 * @param {string} cursorRoot
 * @param {string} node
 * @returns {Pick<CursorEnv, 'mcpState' | 'mcpServer' | 'mcpOtherRoot' |
 *   'mcpError' | 'mcpComments'>}
 */
export function readMcpFile(file, cursorRoot, node) {
  const none = {
    mcpServer: undefined,
    mcpOtherRoot: undefined,
    mcpError: undefined,
  };
  if (!existsSync(file)) {
    return {...none, mcpState: 'missing', mcpComments: false};
  }
  const {value, comments, error} = parseJsonc(readFileSync(file, 'utf8'));
  /** @param {string} reason */
  const invalid = reason => ({
    ...none,
    mcpState: /** @type {const} */ ('invalid'),
    mcpError: reason,
    mcpComments: comments,
  });
  if (!isRecord(value)) return invalid(error ?? 'expected an object');
  const servers = value.mcpServers;
  if (servers !== undefined && !isRecord(servers)) {
    return invalid('mcpServers must be an object');
  }
  const entry = servers?.[PLUGIN];
  if (entry === undefined) {
    return {...none, mcpState: 'missing', mcpComments: comments};
  }
  if (!isRecord(entry)) {
    return invalid(`mcpServers.${PLUGIN} must be an object`);
  }
  // Keep all fields for the write-time comparison. Only string commands
  // and arguments can identify a managed entry.
  const server = {
    ...entry,
    command: typeof entry.command === 'string' ? entry.command : '',
    args:
      Array.isArray(entry.args) &&
      entry.args.every(arg => typeof arg === 'string')
        ? entry.args
        : [],
  };
  const script = server.args[0] ?? '';
  const match =
    server.command && server.args.length === 1
      ? /^(.*)[/\\]src[/\\]mcp\.ts$/.exec(resolve(script))
      : null;
  /** @type {{state: EntryState | 'stale-node', otherRoot: string | undefined}} */
  let found = {state: 'foreign', otherRoot: undefined};
  if (match) found = classifyRoot(match[1] ?? '', script, cursorRoot);
  if (
    found.state === 'ours' &&
    server.command !== node &&
    !existsSync(server.command)
  ) {
    found = {state: 'stale-node', otherRoot: undefined};
  }
  return {
    mcpState: found.state,
    mcpServer: server,
    mcpOtherRoot: found.otherRoot,
    mcpError: undefined,
    mcpComments: comments,
  };
}

/**
 * JSON with comments and trailing commas, which Cursor accepts.
 * @param {string} text
 * @returns {{value: unknown, comments: boolean, error: string | undefined}}
 */
export function parseJsonc(text) {
  const source = text.replace(/^﻿/, '');
  if (!source.trim()) return {value: {}, comments: false, error: undefined};
  let comments = false;
  let clean = '';
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '"') {
      const end = stringEnd(source, i);
      clean += source.slice(i, end);
      i = end - 1;
    } else if (source.startsWith('//', i)) {
      comments = true;
      const newline = source.indexOf('\n', i);
      i = newline < 0 ? source.length : newline - 1;
    } else if (source.startsWith('/*', i)) {
      comments = true;
      const close = source.indexOf('*/', i + 2);
      i = close < 0 ? source.length : close + 1;
    } else {
      clean += source[i];
    }
  }
  let json = '';
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === '"') {
      const end = stringEnd(clean, i);
      json += clean.slice(i, end);
      i = end - 1;
    } else if (clean[i] !== ',' || !/^\s*[}\]]/.test(clean.slice(i + 1))) {
      json += clean[i];
    }
  }
  try {
    return {value: JSON.parse(json), comments, error: undefined};
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return {value: undefined, comments, error};
  }
}

/**
 * @param {string} text
 * @param {number} start index of the opening quote
 */
function stringEnd(text, start) {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"') return i + 1;
  }
  return text.length;
}

/**
 * `allowUserLocalPluginImports` from Cursor's cached admin settings;
 * undefined when it can't be read.
 * ponytail: reads Cursor's internal state.vscdb; if its layout changes this
 * returns undefined and the installer falls back to config mode.
 * @returns {boolean | undefined}
 */
function readLocalPluginPolicy() {
  const appData =
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : WINDOWS
        ? (process.env.APPDATA ?? '')
        : join(homedir(), '.config');
  const db = join(appData, 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  if (!existsSync(db)) return undefined;
  const emitWarning = process.emitWarning;
  process.emitWarning = () => {};
  try {
    const sqlite = createRequire(import.meta.url)('node:sqlite');
    const database = new sqlite.DatabaseSync(db, {readOnly: true});
    try {
      const row = database
        .prepare(
          "select value from ItemTable where key = 'adminSettings.cached'",
        )
        .get();
      /** @type {unknown} */
      const settings = JSON.parse(String(row?.value ?? 'null'));
      const allowed = isRecord(settings)
        ? settings.allowUserLocalPluginImports
        : undefined;
      return typeof allowed === 'boolean' ? allowed : undefined;
    } finally {
      database.close();
    }
  } catch {
    return undefined;
  } finally {
    process.emitWarning = emitWarning;
  }
}
