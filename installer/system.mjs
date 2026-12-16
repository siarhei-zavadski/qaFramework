/** @fileoverview Run external commands and read local JSON for the installer. */

import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';

export const WINDOWS = process.platform === 'win32';
/**
 * @param {unknown} x
 * @returns {x is Record<string, unknown>}
 */
export function isRecord(x) {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/**
 * @param {string} path
 * @returns {unknown}
 */
export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * ponytail: on Windows `shell` resolves claude.cmd but doesn't quote args;
 * quote them if a path with spaces must pass.
 * @param {string} cmd
 * @param {string[]} args
 * @param {{cwd?: string, timeout?: number, input?: string}} [options]
 */
export function exec(cmd, args, options = {}) {
  const child = spawnSync(cmd, args, {
    cwd: options.cwd ?? (WINDOWS ? homedir() : undefined),
    input: options.input,
    encoding: 'utf8',
    timeout: options.timeout ?? 120_000,
    shell: WINDOWS,
    env: WINDOWS
      ? {...process.env, NoDefaultCurrentDirectoryInExePath: '1'}
      : process.env,
  });
  return {
    ok: !child.error && child.status === 0,
    status: child.status,
    stdout: child.stdout ?? '',
    stderr: child.stderr || child.error?.message || '',
  };
}
