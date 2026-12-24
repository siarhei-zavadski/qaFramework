/** @fileoverview Identify installations, sources, paths and versions. */

import {existsSync, realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {isAbsolute, resolve} from 'node:path';
import {WINDOWS, isRecord} from './system.mjs';

/** @import {ClaudePlugin, Clone, Env} from './types.mjs' */

export const PLUGIN = 'qa-framework';
export const MARKETPLACE = 'siarhei-zavadski';
export const PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;
export const MIN_CLAUDE = '2.1.292';
/** @param {string} source */
export function isRemote(source) {
  if (isAbsolute(source)) return false;
  return (
    /^(https?:\/\/|git@|ssh:\/\/)/.test(source) ||
    /^[\w.-]+\/[\w.-]+$/.test(source)
  );
}

/**
 * @param {string} root
 * @param {'checkout' | 'package'} mode
 * @param {string | undefined} flag
 * @param {unknown} pkg
 * @returns {{source: string, cloneUrl: string}}
 */
export function resolveSource(root, mode, flag, pkg) {
  if (
    flag !== undefined &&
    (flag.startsWith('-') || (WINDOWS && /[&|<>^%"`]/.test(flag)))
  ) {
    throw new Error(`--source ${flag}: unsafe characters`);
  }
  if (flag !== undefined && (isAbsolute(flag) || /^[.~]/.test(flag))) {
    const local = resolve(flag.replace(/^~(?=$|[/\\])/, homedir()));
    if (!existsSync(local))
      throw new Error(`--source ${flag}: no such directory`);
    const path = realpathSync(local);
    return {source: path, cloneUrl: path};
  }
  if (flag !== undefined) {
    const repo = flag.replace(/^github:/, '');
    if (/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      return {source: repo, cloneUrl: `https://github.com/${repo}.git`};
    }
    if (/^(https:\/\/|git@|ssh:\/\/)/.test(flag))
      return {source: flag, cloneUrl: flag};
    throw new Error(
      `--source ${flag}: use a path (/…, ./…, ~/…), owner/repo or an https/ssh URL`,
    );
  }
  if (mode === 'checkout') return {source: root, cloneUrl: root};
  const repository = isRecord(pkg) ? pkg.repository : undefined;
  const spec = isRecord(repository) ? repository.url : repository;
  const match =
    typeof spec === 'string'
      ? /(?:github:|github\.com[/:])([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(spec)
      : null;
  if (!match?.[1]) {
    throw new Error('package.json has no GitHub repository, so pass --source');
  }
  return {source: match[1], cloneUrl: `https://github.com/${match[1]}.git`};
}

/**
 * In-place plugins report their folder as readFromFolder, not installPath.
 * @param {ClaudePlugin} plugin
 */
export function pluginRoot(plugin) {
  return plugin.readFromFolder ?? plugin.installPath;
}

/**
 * Plugin installs Claude Code lists for this directory: local and project
 * entries of other projects are left alone.
 * @param {Env} env
 */
export function relevantPlugins(env) {
  return env.claude.plugins.filter(
    p =>
      p.id === PLUGIN_ID &&
      (p.scope === 'user' ||
        p.projectPath === undefined ||
        samePath(p.projectPath, env.cwd)),
  );
}

/**
 * @param {Env} env
 * @param {string} scope
 */
export function installedAt(env, scope) {
  return relevantPlugins(env).filter(p => p.scope === scope);
}

/**
 * @param {Env} env
 * @param {Clone} clone
 */
export function ours(env, clone) {
  return (
    clone.state === 'clone' &&
    clone.origin !== undefined &&
    sameSource({origin: clone.origin}, env.cloneUrl)
  );
}

/**
 * @param {Record<string, unknown>} entry
 * @param {string} source
 */
export function sameSource(entry, source) {
  const wanted = normalizeSource(source);
  return Object.entries(entry).some(
    ([key, value]) =>
      key !== 'name' &&
      typeof value === 'string' &&
      normalizeSource(value) === wanted,
  );
}

/** @param {string} source */
export function normalizeSource(source) {
  const trimmed = source
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .replace(/^(https:\/\/|git@|ssh:\/\/git@)github\.com(:\d+)?[/:]/, '');
  if (isAbsolute(trimmed) && existsSync(trimmed)) return realpathSync(trimmed);
  return trimmed.toLowerCase();
}

/** @param {Record<string, unknown>} entry */
export function describeSource(entry) {
  const fields = ['repo', 'url', 'path', 'source']
    .map(key => entry[key])
    .filter(value => typeof value === 'string');
  return fields.join(' ') || JSON.stringify(entry);
}

/**
 * @param {string} a
 * @param {string} b
 */
export function samePath(a, b) {
  const real = (/** @type {string} */ path) =>
    existsSync(path) ? realpathSync(path) : resolve(path);
  return real(a) === real(b);
}

/**
 * @param {string} a
 * @param {string} b
 */
export function compareVersions(a, b) {
  const left = a.split(/[.-]/).map(Number);
  const right = b.split(/[.-]/).map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return Math.sign(diff);
  }
  return 0;
}
