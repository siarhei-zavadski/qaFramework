/** @fileoverview Compare identical references via one or three CLI starts. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';

const bin = resolve(import.meta.dirname, '../installer/qa-framework.mjs');
const names = ['requirements', 'strategy', 'plan'];
const samples = {separate: [], batch: []};
function run(...args) {
  const result = spawnSync(process.execPath, [bin, 'guide', ...args], {
    encoding: 'utf8', timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
function measure(times, fn) {
  const start = performance.now();
  const output = fn();
  times.push(performance.now() - start);
  return output;
}
for (let i = 0; i < 20; i++) {
  const separate = () => measure(samples.separate,
    () => names.map(name => run('section', name)).join(''));
  const batch = () => measure(samples.batch, () => run('sections', ...names));
  if (i % 2) assert.equal(separate(), batch());
  else assert.equal(batch(), separate());
}
const summary = Object.entries(samples).map(([path, values]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return {path, p50: sorted[9], p95: sorted[18]};
});
console.log(JSON.stringify({names, units: 'ms', summary, samples}, null, 2));
