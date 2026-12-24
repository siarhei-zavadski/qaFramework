/** @fileoverview Plan Cursor operations and migration of managed entries. */

import {join} from 'node:path';
import {PLUGIN, isRemote, ours} from './source.mjs';
import {needsGit, noManifests, note, skip, stop} from './steps.mjs';

/** @import {CursorMode, Options, Clone, McpServer, Link, CursorEnv, Env, Step, Planner} from './types.mjs' */

/**
 * Plugin mode only when the Cursor admin settings allow local plugins.
 * @param {Options} options
 * @param {Env} env
 * @returns {CursorMode}
 */
export function cursorMode(options, env) {
  return options.cursorMode ?? (env.cursor.localPlugins ? 'plugin' : 'config');
}

/** @type {Planner} */
export function planCursorInstall(options, env, steps) {
  const cursor = env.cursor;
  if (!cursor.home && !cursor.cli) {
    steps.push(
      stop('cursor', 'Cursor not found (no ~/.cursor and no `agent` CLI)'),
    );
    return;
  }
  if (!env.hasManifests) {
    steps.push(stop('cursor', noManifests(env)));
    return;
  }
  if (cursorMode(options, env) === 'plugin') {
    planPluginInstall(env, steps);
  } else {
    planConfigInstall(env, steps);
  }
  cursorWarnings(options, env).forEach(text =>
    steps.push(note('cursor', text)),
  );
}

/**
 * @param {Env} env
 * @param {Step[]} steps
 */
function planPluginInstall(env, steps) {
  const plugin = env.cursor.plugin;
  if (!needsGit(env, steps)) return;
  if (plugin.state === 'absent') {
    steps.push(cloneStep(env, plugin.path));
    if (env.sourceDirty) {
      steps.push(
        note(
          'cursor',
          'The checkout has uncommitted changes; the clone gets committed ' +
            'changes only.',
        ),
      );
    }
  } else if (!ours(env, plugin)) {
    steps.push(notOurs(env, plugin));
    return;
  } else {
    steps.push(skip('cursor', `plugin already at ${plugin.path}`));
  }
  steps.push(
    {kind: 'verify', harness: 'cursor', mode: 'plugin'},
    note(
      'cursor',
      'Run "Developer: Reload Window" in Cursor. The CLI loads it with ' +
        `\`agent --plugin-dir ${plugin.path}\`.`,
    ),
  );
}

/**
 * @param {Env} env
 * @param {Step[]} steps
 */
function planConfigInstall(env, steps) {
  const cursor = env.cursor;
  /** @type {Step[]} */
  const planned = [];
  if (isRemote(env.source)) {
    if (!needsGit(env, steps)) return;
    if (cursor.copy.state === 'absent') {
      planned.push(cloneStep(env, cursor.copy.path));
    } else if (!ours(env, cursor.copy)) {
      steps.push(notOurs(env, cursor.copy));
      return;
    }
  }
  if (!configRepairs(env, planned, steps)) return;
  if (!planned.length) {
    steps.push(skip('cursor', `already set up from ${cursor.root}`));
  }
  planned.push({kind: 'verify', harness: 'cursor', mode: 'config'});
  removeObsoleteLinks(cursor, planned);
  steps.push(
    ...planned,
    note(
      'cursor',
      `Cursor reads ${cursor.mcpFile}, ~/.cursor/skills and ~/.cursor/agents; ` +
        'reload the window if qa-framework does not appear.',
    ),
  );
}

/**
 * Plans what brings the server entry and links in line with cursor.root.
 * Stop before any changes if a path has another owner.
 * @param {Env} env
 * @param {Step[]} planned
 * @param {Step[]} steps
 * @returns {boolean} false when a stop was planned
 */
function configRepairs(env, planned, steps) {
  const cursor = env.cursor;
  /** @type {(text: string) => boolean} */
  const conflict = text => {
    steps.push(stop('cursor', text));
    return false;
  };
  const server = mcpServerFor(env);
  const state = cursor.mcpState;
  if (state === 'invalid') {
    return conflict(invalidMcp(cursor));
  }
  if (state === 'missing' || state === 'stale-node' || state === 'dangling') {
    if (cursor.mcpComments) {
      return conflict(byHand(cursor, server));
    } else {
      planned.push({
        kind: 'mcp-set',
        harness: 'cursor',
        file: cursor.mcpFile,
        expected: cursor.mcpServer,
        server,
      });
    }
  } else if (state === 'other-root') {
    return conflict(otherRootHint(cursor.mcpOtherRoot));
  } else if (state === 'foreign') {
    const args = cursor.mcpServer?.args.join(' ') ?? '';
    return conflict(
      `${cursor.mcpFile} already has a ${PLUGIN} server (${args}): remove it first`,
    );
  }
  for (const link of cursor.links) {
    if (link.state === 'missing') {
      planned.push(linkStep(link));
    } else if (link.state === 'dangling') {
      planned.push(
        {kind: 'unlink', harness: 'cursor', path: link.path},
        linkStep(link),
      );
    } else if (link.state === 'other-root') {
      return conflict(otherRootHint(link.otherRoot));
    } else if (link.state === 'foreign') {
      return conflict(`${link.path} already exists: move it away first`);
    }
  }
  return true;
}

/** @param {CursorEnv} cursor @param {Step[]} planned */
function removeObsoleteLinks(cursor, planned) {
  for (const link of cursor.extraLinks) {
    if (link.state === 'ours' || link.state === 'dangling') {
      planned.push({kind: 'unlink', harness: 'cursor', path: link.path});
    }
  }
}

/** @type {Planner} */
export function planCursorUpdate(_options, env, steps) {
  if (!env.hasManifests) {
    steps.push(stop('cursor', noManifests(env)));
    return;
  }
  const cursor = env.cursor;
  /** @type {Step[]} */
  const planned = [];
  const configured =
    ['ours', 'stale-node', 'dangling'].includes(cursor.mcpState) ||
    [...cursor.links, ...cursor.extraLinks].some(
      link => link.state === 'ours' || link.state === 'dangling',
    );
  const clones = [cursor.plugin, cursor.copy].filter(c => c.state !== 'absent');
  for (const clone of clones) {
    if (!ours(env, clone)) {
      planned.push(
        note('cursor', `kept ${clone.path}: not installed from here`),
      );
    } else if (clone === cursor.copy && !configured) {
      planned.push(
        note('cursor', `kept ${clone.path}: no managed links or MCP entry`),
      );
    } else if (clone.dirty) {
      steps.push(dirty(clone));
      return;
    } else {
      planned.push(...updateSteps(clone));
    }
  }
  if (configured) {
    if (isRemote(env.source) && !ours(env, cursor.copy)) {
      steps.push(notOurs(env, cursor.copy));
      return;
    }
    if (!configRepairs(env, planned, steps)) return;
    if (!isRemote(env.source)) {
      planned.push(
        skip(
          'cursor',
          `links point at ${cursor.root}: edits apply after Reload Window`,
        ),
      );
    }
    planned.push({kind: 'verify', harness: 'cursor', mode: 'config'});
  }
  if (ours(env, cursor.plugin)) {
    planned.push({kind: 'verify', harness: 'cursor', mode: 'plugin'});
  }
  if (configured) removeObsoleteLinks(cursor, planned);
  if (!planned.some(step => step.kind !== 'note')) {
    steps.push(skip('cursor', 'not installed'), ...planned);
    return;
  }
  steps.push(
    ...planned,
    note('cursor', 'Run "Developer: Reload Window" in Cursor.'),
  );
}

/** @type {Planner} */
export function planCursorUninstall(_options, env, steps) {
  const cursor = env.cursor;
  /** @type {Step[]} */
  const planned = [];
  for (const clone of [cursor.plugin, cursor.copy]) {
    if (clone.state === 'absent') continue;
    if (!ours(env, clone)) {
      planned.push(
        note('cursor', `kept ${clone.path}: not installed from here`),
      );
    } else if (clone.dirty) {
      steps.push(dirty(clone));
      return;
    } else {
      planned.push({kind: 'remove', harness: 'cursor', path: clone.path});
    }
  }
  if (
    isRemote(env.source) &&
    cursor.copy.state !== 'absent' &&
    !ours(env, cursor.copy)
  ) {
    steps.push(
      ...planned,
      note('cursor', 'Kept links and MCP config for an unrelated checkout.'),
    );
    return;
  }
  const state = cursor.mcpState;
  if (state === 'invalid') {
    planned.push(
      note('cursor', `${invalidMcp(cursor)}; remove "${PLUGIN}" by hand`),
    );
  } else if (
    state === 'ours' ||
    state === 'stale-node' ||
    state === 'dangling'
  ) {
    planned.unshift(
      cursor.mcpComments
        ? note(
            'cursor',
            `remove "${PLUGIN}" from ${cursor.mcpFile} by hand (it has comments)`,
          )
        : {
            kind: 'mcp-remove',
            harness: 'cursor',
            file: cursor.mcpFile,
            expected: cursor.mcpServer,
          },
    );
  } else if (state === 'other-root') {
    planned.push(note('cursor', otherRootHint(cursor.mcpOtherRoot)));
  } else if (state === 'foreign') {
    planned.push(
      note(
        'cursor',
        `kept the ${PLUGIN} server in ${cursor.mcpFile}: not ours`,
      ),
    );
  }
  for (const link of [...cursor.links, ...cursor.extraLinks]) {
    if (link.state === 'ours' || link.state === 'dangling') {
      planned.push({kind: 'unlink', harness: 'cursor', path: link.path});
    } else if (link.state === 'other-root') {
      const text = otherRootHint(link.otherRoot);
      if (!planned.some(step => 'text' in step && step.text === text)) {
        planned.push(note('cursor', text));
      }
    }
  }
  if (!planned.some(step => step.kind !== 'note')) {
    steps.push(skip('cursor', 'not installed'), ...planned);
    return;
  }
  steps.push(
    ...planned,
    note('cursor', 'Run "Developer: Reload Window" in Cursor.'),
  );
}

/** @param {CursorEnv} cursor */
export function invalidMcp(cursor) {
  return (
    `${cursor.mcpFile} is not valid JSON for Cursor (${cursor.mcpError ?? 'unreadable'}); ` +
    'Cursor tolerates some errors, but the installer will not rewrite it: fix it first'
  );
}

/**
 * @param {CursorEnv} cursor
 * @param {McpServer} server
 */
function byHand(cursor, server) {
  return (
    `${cursor.mcpFile} has comments, which a rewrite would drop. Set this ` +
    `under "mcpServers" by hand, then rerun: "${PLUGIN}": ${JSON.stringify(server)}`
  );
}

/** @param {string | undefined} root */
export function otherRootHint(root) {
  return (
    `qa-framework entries come from the install at ${root}: rerun with ` +
    `--source ${root}, or uninstall with that --source first`
  );
}

/** @param {Env} env */
function mcpServerFor(env) {
  return {command: env.node, args: [join(env.cursor.root, 'src', 'mcp.ts')]};
}

/**
 * @param {Link} link
 * @returns {Step}
 */
function linkStep(link) {
  return {
    kind: 'link',
    harness: 'cursor',
    path: link.path,
    target: link.target,
  };
}

/**
 * @param {Env} env
 * @param {Clone} clone
 * @returns {Step}
 */
function notOurs(env, clone) {
  const what =
    clone.state === 'clone'
      ? `a clone of ${clone.origin ?? 'an unknown origin'}`
      : 'not a git clone';
  return stop(
    'cursor',
    `${clone.path} is ${what}, not of ${env.cloneUrl}: move it away first`,
  );
}

/**
 * @param {Clone} clone
 * @returns {Step}
 */
function dirty(clone) {
  return stop(
    'cursor',
    `Cannot confirm a clean clone at ${clone.path}. ` +
      'Check git status --ignored --branch, stashes and worktrees. Back up local files before retrying.',
  );
}

/**
 * @param {Env} env
 * @param {string} path
 * @returns {Step}
 */
function cloneStep(env, path) {
  return {
    kind: 'run',
    harness: 'cursor',
    cmd: 'git',
    args: ['clone', '--quiet', env.cloneUrl, path],
  };
}

/**
 * @param {Clone} clone
 * @returns {Step[]}
 */
function updateSteps(clone) {
  // Pull can overwrite ignored files. Merge explicitly to refuse collisions.
  /** @param {...string} args @returns {Step} */
  const git = (...args) => ({
    kind: 'run',
    harness: 'cursor',
    cmd: 'git',
    cwd: clone.path,
    args,
  });
  return [
    git('fetch', '--quiet', 'origin'),
    git(
      'merge',
      '--ff-only',
      '--quiet',
      '--no-overwrite-ignore',
      '@{upstream}',
    ),
  ];
}

/**
 * @param {Options} options
 * @param {Env} env
 * @returns {string[]}
 */
export function cursorWarnings(options, env) {
  const cursor = env.cursor;
  const mode = cursorMode(options, env);
  /** @type {string[]} */
  const warnings = [];
  if (mode === 'plugin' && cursor.localPlugins === false) {
    warnings.push(
      'Your Cursor admin blocks local plugins (Allow Local Plugin Imports), ' +
        'so the plugin will not load: use --cursor-mode config.',
    );
  }
  if (mode === 'config' && cursor.plugin.state !== 'absent') {
    warnings.push(
      `${cursor.plugin.path} is a local plugin ` +
        (cursor.localPlugins === false
          ? 'that Cursor ignores under your admin settings.'
          : 'and loads next to the user config: remove one.'),
    );
  }
  if (mode === 'plugin' && cursor.mcpServer) {
    warnings.push(
      `${cursor.mcpFile} also defines a ${PLUGIN} server, which runs next ` +
        "to the plugin's own: remove it from that file.",
    );
  }
  if (mode === 'plugin' && cursor.links.some(link => link.state === 'ours')) {
    warnings.push(
      '~/.cursor/skills and ~/.cursor/agents still link qa-framework and load ' +
        'next to the plugin: run uninstall --cursor first.',
    );
  }
  for (const copy of cursor.marketplaceCopies) {
    warnings.push(
      `A marketplace copy at ${copy} takes precedence over a local one.`,
    );
  }
  return warnings;
}
