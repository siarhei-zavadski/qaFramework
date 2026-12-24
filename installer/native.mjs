/** @fileoverview Manage user-owned native QA files independently of MCP. */
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {
  openSync,
  closeSync,
  renameSync,
  lstatSync,
  readFileSync,
  mkdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {RUNTIME, runtimeIdentity} from './portable.mjs';
import {isRecord, readJson} from './system.mjs';
import {PLUGIN} from './source.mjs';
import {validSnapshotId} from './verify.mjs';

/** @import {Harness, Options, Env} from './types.mjs' */

const folder = 'qa-framework-cli';
const receipt = folder + '/install.json';
const hosts = /** @type {const} */ (['claude', 'cursor']);
const assets = RUNTIME.filter(file => file.startsWith('.cursor/'));
const paths = [
  ...RUNTIME.map(file => folder + '/' + file),
  ...assets.map(file => file.slice('.cursor/'.length)),
];

/** @param {string} path */
function stat(path) {
  return lstatSync(path, {throwIfNoEntry: false});
}

/** @param {Harness} host */
function home(host) {
  if (host === 'claude' && process.env.CLAUDE_CONFIG_DIR)
    return resolve(process.env.CLAUDE_CONFIG_DIR);
  return join(homedir(), '.' + host);
}

/** Reject links, shared hard links and unexpected file types.
 * @param {string} root @param {string} name */
function inspect(root, name) {
  let path = root;
  for (const part of ['', ...name.split('/')]) {
    path = join(path, part);
    const info = stat(path);
    if (!info) return undefined;
    if (info.isSymbolicLink()) throw new Error('Unexpected link: ' + path);
    if (path === join(root, name)) {
      if (!info.isFile() || info.nlink !== 1)
        throw new Error('Unsafe file: ' + path);
      return readFileSync(path);
    }
    if (!info.isDirectory()) throw new Error('Expected directory: ' + path);
  }
}

/** @param {Buffer} data */
function digest(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** @param {Harness} host @param {Env} env */
function conflicts(host, env) {
  if (host === 'cursor') {
    const c = env.cursor;
    if (
      c.mcpState !== 'missing' ||
      c.plugin.state !== 'absent' ||
      c.marketplaceCopies.length
    )
      throw new Error(
        'Check the existing Cursor QA plugin or MCP configuration first',
      );
    return;
  }
  if (env.claude.plugins.some(p => p.id.split('@')[0] === PLUGIN))
    throw new Error('Claude QA plugin already installed');
  for (const file of [
    join(home(host), 'plugins', 'installed_plugins.json'),
    join(homedir(), '.claude.json'),
    join(home(host), '.claude.json'),
    join(env.cwd, '.mcp.json'),
  ]) {
    if (!stat(file)) continue;
    const config = readJson(file);
    if (!isRecord(config)) throw new Error('Cannot verify ' + file);
    const tables = [config.plugins, config.mcpServers];
    if (isRecord(config.projects)) {
      const project = config.projects[env.cwd];
      if (isRecord(project)) tables.push(project.mcpServers);
    }
    if (
      tables.some(
        table =>
          isRecord(table) &&
          Object.keys(table).some(id => id.split('@')[0] === PLUGIN),
      )
    )
      throw new Error('Existing QA registration in ' + file);
  }
}

/** @param {Harness} host @param {Env} env */
function payload(host, env) {
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  for (const name of RUNTIME) {
    const data = inspect(env.root, name);
    if (!data?.length) throw new Error('Missing package file: ' + name);
    files.set(folder + '/' + name, data);
    if (!name.startsWith('.cursor/')) continue;
    const target = name.slice('.cursor/'.length);
    const agent = target.startsWith('agents/');
    const hint =
      '\n\nResolve ' +
      (agent ? '../' : '../../') +
      'qa-framework-cli/src/workflow.ts from this file. Use Node with caller cwd.' +
      (agent
        ? ' Resolve src/, fixtures/ and .cursor/ under the CLI package root.'
        : '') +
      '\n';
    files.set(
      target,
      agent || target === 'skills/qa/SKILL.md'
        ? Buffer.from(data.toString().trimEnd() + hint)
        : data,
    );
  }
  const pkg = readJson(join(env.root, 'package.json'));
  if (!isRecord(pkg) || pkg.name !== PLUGIN || typeof pkg.version !== 'string')
    throw new Error('Invalid QA package');
  const hashes = Object.fromEntries(
    [...files].map(([key, data]) => [key, digest(data)]),
  );
  files.set(
    receipt,
    Buffer.from(
      JSON.stringify(
        {
          schema: 1,
          mode: 'cli-only',
          host,
          source: env.source,
          version: pkg.version,
          hashes,
        },
        null,
        2,
      ) + '\n',
    ),
  );
  return files;
}

/** Only layouts shipped with this installer may supply relative paths.
 * @param {string[]} names */
function layout(names) {
  return digest(Buffer.from(JSON.stringify([...names].sort())));
}

const trustedLayouts = new Set([
  layout(paths),
  // Earlier draft installations had no ordered review module.
  '4dce1314de8ecae1cb238c85701cede9f3cb78084199c9b04ab150b6187ec81f',
  // Accept the 0.6.0 inventory so updates can remove both retired guide files.
  'ea57a51aeddebc72c943e9cb7efef71dc6bc39f803d2c61cb65e9b8d3118acd5',
  '4fbe33e1b9c0e812648c060375e4755588db9ad332ff6b45c0ee5cbec19b0d45',
]);

/** Validate the complete inventory before resolving any destination.
 * @param {Harness} host @param {Env} env @param {Options} options */
function prepare(host, env, options) {
  const root = home(host);
  const marker = inspect(root, receipt);
  /** @type {Map<string, Buffer>} */
  const before = new Map();
  if (marker) {
    const saved = JSON.parse(marker.toString());
    if (
      (saved.schema ?? 1) !== 1 ||
      saved.mode !== 'cli-only' ||
      saved.host !== host ||
      !isRecord(saved.hashes) ||
      !trustedLayouts.has(layout(Object.keys(saved.hashes)))
    )
      throw new Error('Invalid or incompatible CLI-only inventory: ' + root);
    for (const name of Object.keys(saved.hashes)) {
      const data = inspect(root, name);
      if (!data || saved.hashes[name] !== digest(data))
        throw new Error(
          'Changed or incomplete installation: ' + join(root, name),
        );
      before.set(name, data);
    }
    before.set(receipt, marker);
    if (options.command === 'doctor') {
      const current = payload(host, env);
      if (
        current.size !== before.size ||
        [...current].some(
          ([name, data]) =>
            name !== receipt &&
            !data.equals(before.get(name) ?? Buffer.alloc(0)),
        )
      )
        console.warn(
          'Installed QA build differs from the current package. Check for updates.',
        );
    }
    if (
      ['install', 'update'].includes(options.command) &&
      saved.source !== env.source
    )
      throw new Error('Use the original QA source: ' + saved.source);
  } else {
    if (stat(join(root, folder)))
      throw new Error(
        'Missing CLI-only receipt. Inspect the remaining files. Move the runtime folder aside before reinstalling: ' +
          join(root, folder),
      );
    if (options.command !== 'install')
      throw new Error('No CLI-only installation: ' + root);
    for (const name of ['skills/qa', ...paths]) {
      if (stat(join(root, name)))
        throw new Error('Existing path: ' + join(root, name));
    }
    for (const name of paths) inspect(root, name);
  }
  if (options.command !== 'uninstall') conflicts(host, env);
  let after = before;
  if (options.command === 'uninstall') after = new Map();
  else if (options.command !== 'doctor') after = payload(host, env);
  for (const name of after.keys()) {
    if (!before.has(name) && inspect(root, name))
      throw new Error('Unmanaged file: ' + join(root, name));
  }
  return {host, root, before, after};
}

/** @param {string} root */
function verify(root) {
  const pkg = readJson(join(root, folder, 'package.json'));
  if (!isRecord(pkg) || typeof pkg.version !== 'string')
    throw new Error('Invalid QA version');
  const entry = join(root, folder, 'src/workflow.ts');
  const spec = readJson(
    join(root, folder, 'fixtures/price-calculation.spec.json'),
  );
  const plan = {
    revision: 'local',
    claims: [
      {
        id: 'C1',
        statement: 'Check the price',
        source: 'fixture',
        confidence: 'confirmed',
        risk: 'low',
      },
    ],
  };
  for (const command of ['guide', 'plan', 'check', 'knowledge', 'handoff']) {
    const args =
      command === 'guide'
        ? ['guide', 'auto']
        : command === 'knowledge'
          ? [command, 'resolve']
          : [command];
    const result = spawnSync(process.execPath, [entry, ...args], {
      input: JSON.stringify(
        command === 'plan'
          ? plan
          : command === 'knowledge'
            ? {task: 'repo', phase: 'inspection', evidence: 'local'}
            : {spec},
      ),
      encoding: 'utf8',
      timeout: 15000,
    });
    const reply =
      command !== 'guide' && result.stdout ? JSON.parse(result.stdout) : {};
    if (
      result.status !== 0 ||
      !result.stdout ||
      (command === 'guide' &&
        !result.stdout.includes('QA from a single request')) ||
      (command === 'plan' && reply.revision !== 'local') ||
      (command === 'knowledge' && !reply.required?.includes('requirements')) ||
      (command === 'handoff' &&
        (!validSnapshotId(reply.snapshotId) ||
          reply.generatorVersion !== pkg.version ||
          !reply.result?.cases?.length)) ||
      (command === 'check' && !reply.cases?.length)
    )
      throw new Error('CLI verification failed: ' + command);
  }
  console.log('QA runtime ' + runtimeIdentity(join(root, folder)));
  console.log(
    'CLI verified (guide, plan, check, knowledge, handoff): node "' +
      entry +
      '"',
  );
}

/** @typedef {ReturnType<typeof prepare>} Job */

/** Publish a complete file. New destinations must not exist.
 * @param {string} path @param {Buffer} data @param {boolean} replace */
function publish(path, data, replace) {
  const target = replace ? path + '.' + randomUUID() + '.tmp' : path;
  const fd = openSync(target, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, data);
    } finally {
      closeSync(fd);
    }
    if (replace) renameSync(target, path);
  } catch (error) {
    unlinkSync(target);
    throw error;
  }
}

/** Remove only empty directories, starting with their children.
 * @param {Set<string>} dirs */
function clean(dirs) {
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(dir);
    } catch {
      /* Keep directories with other files. */
    }
  }
}

/** @param {Job[]} jobs */
function apply(jobs) {
  /** @type {Array<() => void>} */
  const undo = [];
  /** @type {Set<string>} */
  const dirs = new Set();
  /** @type {Set<string>} */
  const created = new Set();
  try {
    for (const {root, before, after} of jobs) {
      if (
        before.size === after.size &&
        [...before].every(([name, data]) => after.get(name)?.equals(data))
      ) {
        console.log('Already current. No files changed: ' + root);
        continue;
      }
      const names = new Set([...before.keys(), ...after.keys()]);
      names.delete(receipt);
      names.add(receipt);
      for (const name of names) {
        const old = before.get(name);
        const data = after.get(name);
        if (old && data && old.equals(data)) continue;
        const path = join(root, name);
        const current = inspect(root, name);
        if (old ? !current?.equals(old) : current !== undefined)
          throw new Error('Concurrent change: ' + path);
        if (data) {
          for (let dir = dirname(path); !stat(dir); dir = dirname(dir))
            created.add(dir);
          mkdirSync(dirname(path), {recursive: true});
          publish(path, data, !!old);
          undo.push(() => {
            if (!inspect(root, name)?.equals(data))
              throw new Error('Concurrent edit: ' + path);
            if (old) publish(path, old, true);
            else unlinkSync(path);
          });
        } else if (old) {
          unlinkSync(path);
          undo.push(() => publish(path, old, false));
          for (let dir = dirname(path); dir !== root; dir = dirname(dir))
            if (dir !== join(root, 'skills') && dir !== join(root, 'agents'))
              dirs.add(dir);
        }
      }
      if (after.size) verify(root);
    }
  } catch (error) {
    for (const rollback of undo.reverse()) {
      try {
        rollback();
      } catch (failure) {
        console.error('Rollback failed:', failure);
      }
    }
    clean(created);
    throw error;
  }
  clean(dirs);
}

/** Check explicit CLI-only requests before host detection, including previews.
 * @param {Options} options */
export function validateNativeOptions(options) {
  if (!options.claude && !options.cursor)
    throw new Error('--cli-only requires --claude or --cursor or both');
  if (
    options.source !== undefined ||
    options.cursorMode ||
    options.smoke ||
    (options.scope && options.scope !== 'user')
  )
    throw new Error(
      'CLI-only uses the invoking package and user scope. Omit --source, --cursor-mode and --smoke.',
    );
}

/** Return false for the existing plugin installer.
 * @param {Options} options @param {Env} env
 * @param {() => Promise<boolean>} trusted */
export async function nativeSetup(options, env, trusted) {
  const selected = hosts.filter(host => options[host]);
  const native = selected.filter(
    host => options.cliOnly || stat(join(home(host), folder)),
  );
  if (!native.length) return false;
  validateNativeOptions(options);
  if (native.length !== selected.length && options.command !== 'doctor')
    throw new Error('Mixed installation modes. Select each host separately.');
  if (['install', 'update'].includes(options.command) && !(await trusted()))
    return true;
  const jobs = native.map(host => prepare(host, env, options));
  for (const job of jobs) {
    console.log(job.host + ' CLI-only ' + options.command + ' at ' + job.root);
  }
  if (options.dryRun) return true;
  if (options.command === 'uninstall' && !options.yes) {
    if (!env.tty) throw new Error('pass --yes to uninstall without a terminal');
    const rl = createInterface({input: process.stdin, output: process.stdout});
    try {
      if (
        !/^y(es)?$/i.test(
          (await rl.question('Remove these native QA files? [y/N] ')).trim(),
        )
      )
        return true;
    } finally {
      rl.close();
    }
  }
  if (options.command === 'doctor') {
    for (const job of jobs) verify(job.root);
    for (const host of native) options[host] = false;
    return !options.claude && !options.cursor;
  }
  apply(jobs);
  return true;
}
