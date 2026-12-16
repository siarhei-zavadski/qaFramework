/** @fileoverview Resolve worker files and confine file tools to permitted paths. */

import {existsSync, lstatSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve} from 'node:path';

export const SRC = resolve(import.meta.dirname, '..');
export const REFERENCE_SPEC = resolve(
  SRC,
  '../fixtures/price-calculation.spec.json',
);

const READ_FLAGS = ['spec', 'bva', 'ep', 'verify'];
const FIXTURES = realpathSync(resolve(SRC, '../fixtures'));

function inside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Tool arguments come from an agent that may be prompt-injected, so reads
 * stay inside cwd (or fixtures/, for the reference spec) and `out` only
 * writes a .json under <cwd>/generated/, never through a symlink.
 */
export function pathError(flags: Record<string, unknown>, cwd: string): string {
  const root = realpathSync(cwd);
  for (const flag of READ_FLAGS) {
    if (flags[flag] === undefined) continue;
    const path = resolve(root, String(flags[flag]));
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!inside(real, root) && !inside(real, FIXTURES)) {
      return `${flag} must be inside cwd`;
    }
  }
  if (flags.out === undefined) return '';
  const out = resolve(root, String(flags.out));
  const parent = dirname(out);
  if (
    !out.endsWith('.json') ||
    !inside(out, join(root, 'generated')) ||
    (existsSync(out) && lstatSync(out).isSymbolicLink()) ||
    (existsSync(parent) && !inside(realpathSync(parent), root))
  ) {
    return 'out must be a .json file under generated/ in cwd';
  }
  return '';
}
