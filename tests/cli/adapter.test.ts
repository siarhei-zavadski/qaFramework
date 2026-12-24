/** @fileoverview Adapter conversion and errors. */

import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {cli, tempDir} from '../helpers.ts';

// --adapter writes <out>.system.json through toInput, nested values included,
// and refuses a non-JSON object or an adapter that maps a negative onto a
// valid row (base row or another positive row). The error names the key that
// is not JSON, and the fault of a negative case that toInput throws on.
const dir = tempDir('qaf-check-');
const adapterSpec = join(dir, 'spec.json');
writeFileSync(
  adapterSpec,
  JSON.stringify({fields: [{name: 'n', type: 'number', min: 1, max: 9}]}),
);
writeFileSync(
  join(dir, 'good.mjs'),
  'export const toInput = row => ({qty: row.n, events: [{qty: row.n}]});',
);
writeFileSync(join(dir, 'drop.mjs'), 'export const toInput = () => ({});');
writeFileSync(
  join(dir, 'clamp.mjs'),
  'export const toInput = row => ({qty: typeof row.n === "number" ? Math.min(9, Math.max(1, row.n)) : row.n});',
);
writeFileSync(
  join(dir, 'nan.mjs'),
  'export const toInput = () => ({qty: 1, events: [{qty: NaN}]});',
);
writeFileSync(
  join(dir, 'map.mjs'),
  'export const toInput = () => ({qty: new Map()});',
);
for (const [file, code] of [
  ['none.mjs', 'export const toInput = () => undefined;'],
  [
    'negnan.mjs',
    'export const toInput = row => ({qty: typeof row.n === "number" ? row.n : NaN});',
  ],
  [
    'cycle.mjs',
    'export const toInput = row => { const out = {qty: row.n}; out.self = out; return out; };',
  ],
  [
    'klass.mjs',
    'class Qty {} export const toInput = () => ({qty: new Qty()});',
  ],
]) {
  writeFileSync(join(dir, file), code);
}
writeFileSync(
  join(dir, 'strict.mjs'),
  'export const toInput = row => { if (typeof row.n !== "number") throw new Error("not a number"); return {qty: row.n}; };',
);
writeFileSync(
  join(dir, 'move.mjs'),
  'export const toInput = row => ({n: row.n === 9 ? 5 : row.n === 0 ? -1 : row.n});',
);
writeFileSync(
  join(dir, 'boom.mjs'),
  'export const toInput = row => { if (row.n === 9) throw new Error("bad 9"); return {qty: row.n}; };',
);
const adapted = (adapter: string, spec = adapterSpec) =>
  cli(
    'pairwise',
    '--spec',
    spec,
    '--out',
    join(dir, 'cases.mode.json'),
    '--adapter',
    join(dir, adapter),
  );
const good = adapted('good.mjs');
assert.equal(good.status, 0, good.stderr);
const system = JSON.parse(
  readFileSync(join(dir, 'cases.mode.system.json'), 'utf8'),
);
assert.ok(system.cases.length > 0);
assert.ok(
  system.cases.every(
    (c: {input: Record<string, unknown>}) =>
      'qty' in c.input && !('n' in c.input),
  ),
);
assert.deepEqual(system.cases[0].input.events, [
  {qty: system.cases[0].input.qty},
]);
const drop = adapted('drop.mjs');
assert.equal(drop.status, 1);
assert.match(
  drop.stderr,
  /onto a valid row \(base row\), which hides its fault/,
);
const clamp = adapted('clamp.mjs');
assert.equal(clamp.status, 1);
assert.match(
  clamp.stderr,
  /onto a valid row \(TC-00\d\), which hides its fault/,
);
// Reordering object keys cannot distinguish the invalid 0 from the valid 9.
const quantity =
  'row.n === 0 ? {qty: 9, unit: "kg"} : {unit: "kg", qty: row.n}';
for (const [file, input] of [
  ['keys.mjs', quantity],
  ['nested.mjs', `({events: [${quantity}]})`],
]) {
  writeFileSync(join(dir, file), `export const toInput = row => ${input};`);
  const reordered = adapted(file);
  assert.equal(reordered.status, 1);
  assert.match(reordered.stderr, /onto a valid row \(TC-00\d\)/);
}
// The order of events does distinguish [9, 1] from [1, 9].
writeFileSync(
  join(dir, 'events.mjs'),
  'export const toInput = row => ({events: row.n === 0 ? [9, 1] : [1, row.n]});',
);
const events = adapted('events.mjs');
assert.equal(events.status, 0, events.stderr);
// Capture each conversion even when the adapter reuses a nested object.
writeFileSync(
  join(dir, 'reuse.mjs'),
  'const item = {}; export const toInput = row => { item.qty = row.n; return {item}; };',
);
const reuse = adapted('reuse.mjs');
assert.equal(reuse.status, 0, reuse.stderr);
const reused = JSON.parse(
  readFileSync(join(dir, 'cases.mode.system.json'), 'utf8'),
);
assert.deepEqual(
  reused.cases.map((c: {input: {item: {qty: unknown}}}) => c.input.item.qty),
  system.cases.map((c: {input: {qty: unknown}}) => c.input.qty),
);
// Write the validated value even if a getter would return NaN on a second read.
writeFileSync(
  join(dir, 'getter.mjs'),
  'export const toInput = row => { let reads = 0; return {qty: row.n, events: [{get qty() { return reads++ ? NaN : row.n; }}]}; };',
);
const getter = adapted('getter.mjs');
assert.equal(getter.status, 0, getter.stderr);
const captured = JSON.parse(
  readFileSync(join(dir, 'cases.mode.system.json'), 'utf8'),
);
assert.deepEqual(captured.cases, system.cases);
const nan = adapted('nan.mjs');
assert.equal(nan.status, 1);
assert.match(
  nan.stderr,
  /toInput must return a JSON object \(events\.0\.qty is NaN\)/,
);
const mapOut = adapted('map.mjs');
assert.equal(mapOut.status, 1);
assert.match(
  mapOut.stderr,
  /toInput must return a JSON object \(qty is a Map\)/,
);
for (const [file, message] of [
  ['none.mjs', /toInput must return a JSON object \(it returned undefined\)/],
  [
    'negnan.mjs',
    /TC-\d+ \(n: ep invalid:abc\): toInput must return a JSON object \(qty is NaN\)/,
  ],
  ['cycle.mjs', /toInput must return a JSON object \(self is circular\)/],
  ['klass.mjs', /toInput must return a JSON object \(qty is a Qty\)/],
] as const) {
  const result = adapted(file);
  assert.equal(result.status, 1);
  assert.match(result.stderr, message);
}
const strict = adapted('strict.mjs');
assert.equal(strict.status, 1);
assert.match(strict.stderr, /TC-\d+ \(n: ep invalid:abc\): not a number/);
const move = adapted('move.mjs');
assert.equal(move.status, 0, move.stderr);
assert.match(move.stderr, /toInput changes n in 1 of \d+ cases: TC-\d+/);
assert.match(
  move.stderr,
  /warning: TC-\d+: toInput changes the faulty value n from 0 to -1/,
);
assert.doesNotMatch(good.stderr, /toInput changes/);
const boom = adapted('boom.mjs');
assert.equal(boom.status, 1);
assert.match(boom.stderr, /TC-00\d: bad 9/);
const verifyAdapter = cli(
  'pairwise',
  '--spec',
  adapterSpec,
  '--verify',
  join(dir, 'cases.mode.json'),
  '--adapter',
  join(dir, 'good.mjs'),
);
assert.equal(verifyAdapter.status, 1);
assert.match(verifyAdapter.stderr, /--verify does not take --adapter/);
// Re-running without --adapter removes a stale <out>.system.json.
const noAdapter = cli(
  'pairwise',
  '--spec',
  adapterSpec,
  '--out',
  join(dir, 'cases.mode.json'),
);
assert.equal(noAdapter.status, 0, noAdapter.stderr);
assert.throws(() => readFileSync(join(dir, 'cases.mode.system.json')));

// The fault description for "n: g" also starts with "n: ".
const prefixSpec = join(dir, 'prefix.json');
writeFileSync(
  prefixSpec,
  JSON.stringify({
    fields: [
      {name: 'n', type: 'number', min: 1, max: 9},
      {name: 'n: g', type: 'enum', values: ['ok'], invalid: ['bad', 'other']},
    ],
  }),
);
writeFileSync(
  join(dir, 'prefix.mjs'),
  `export function toInput(row) {
    if (row["n: g"] === "bad") return {...row, n: 7};
    if (row["n: g"] === "other") return {...row, "n: g": "changed"};
    return row;
  }`,
);
const prefix = adapted('prefix.mjs', prefixSpec);
assert.equal(prefix.status, 0, prefix.stderr);
assert.match(prefix.stderr, /toInput changes n in 1 of \d+ cases: TC-\d+/);
assert.doesNotMatch(prefix.stderr, /faulty value n from/);
assert.match(
  prefix.stderr,
  /warning: TC-\d+: toInput changes the faulty value n: g from "other" to "changed"/,
);
