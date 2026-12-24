/** @fileoverview Run all test files, or one group, from any working directory. */

import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join, resolve, sep} from 'node:path';

const root = resolve(import.meta.dirname, '..');
const groups = process.argv.slice(2);
const files = readdirSync(join(root, 'tests'), {
  recursive: true,
  encoding: 'utf8',
})
  .filter(file => file.endsWith('.test.ts'))
  .sort();
for (const group of groups) {
  if (!files.some(file => file.startsWith(group + sep))) {
    console.error(`Unknown test group: ${group}`);
    process.exit(1);
  }
}
const selected = files.filter(
  file => !groups.length || groups.includes(file.split(sep)[0]),
);
if (!selected.length) throw new Error('No tests found');
const result = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-concurrency=2',
    // Provide stable case names and skip reasons for the Windows CI summary.
    ...(process.env.GITHUB_ACTIONS && process.platform === 'win32'
      ? ['--test-reporter=tap']
      : []),
    ...selected.map(file => join('tests', file)),
  ],
  {cwd: root, stdio: 'inherit'},
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
