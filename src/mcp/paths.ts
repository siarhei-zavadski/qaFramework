/** @fileoverview Resolve worker files and confine file tools to permitted paths. */

import {existsSync, lstatSync, realpathSync} from 'node:fs';
import {generatedPath} from '../cli/io.ts';
import {isAbsolute, relative, resolve, sep} from 'node:path';

export const SRC = resolve(import.meta.dirname, '..');
export const REFERENCE_SPEC = resolve(
  SRC,
  '../fixtures/price-calculation.spec.json',
);

const READ_FLAGS = ['spec', 'bva', 'ep', 'verify'];
const FIXTURES = realpathSync(resolve(SRC, '../fixtures'));

function inside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Replace read flags with the exact paths checked inside cwd or fixtures/.
 * Passing raw paths with a symlink followed by .. can open a different file.
 * Only permit new .json outputs under <cwd>/generated/ without symlinks.
 */
export function preparePaths(
  flags: Record<string, unknown>,
  root: string,
): string {
  for (const flag of READ_FLAGS) {
    if (flags[flag] === undefined) continue;
    const value = String(flags[flag]);
    if (!value.trim()) continue; // Let the CLI report an empty file argument.
    const path = resolve(root, value);
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!inside(real, root) && !inside(real, FIXTURES)) {
      return `${flag} must be inside cwd`;
    }
    flags[flag] = real;
  }
  if (flags.out === undefined) return '';
  try {
    const file = generatedPath(String(flags.out), false, root);
    if (lstatSync(file, {throwIfNoEntry: false})) return 'out already exists';
  } catch {
    return 'out must be a .json file under generated/ in cwd';
  }
  return '';
}
