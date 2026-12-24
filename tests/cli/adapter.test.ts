/** @fileoverview Adapter conversion and errors. */

import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {adaptCases} from '../../src/cli/adapter.ts';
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

test('direct adapter calls identify a single fault without parsing its label', async () => {
  const file = join(dir, 'change.mjs');
  writeFileSync(file, 'export const toInput = () => ({n: "changed"});');
  const negative = {
    id: 'N',
    valid: false,
    input: {n: 'bad'},
    expected: 'invalid',
    fault: 'n: ep invalid:bad',
  };
  const {warnings} = await adaptCases(file, [negative]);
  assert.deepEqual(warnings, [
    'warning: N: toInput changes the faulty value n from "bad" to "changed"',
  ]);
  const ambiguous = {
    ...negative,
    input: {n: 5, 'n: g': 'bad'},
    fault: 'n: g: ep invalid:bad',
  };
  await assert.rejects(
    adaptCases(join(dir, 'prefix.mjs'), [ambiguous]),
    /N: .*negative case needs its base row/,
  );
});

test('identical nested requests warn only for conflicting positive outcomes', () => {
  const roles = join(dir, 'roles.json');
  writeFileSync(
    roles,
    JSON.stringify({
      fields: [
        {
          name: 'role',
          type: 'enum',
          values: ['ADMIN', 'Admin', 'admin'],
          invalid: [],
        },
      ],
      rules: [
        {when: {role: ['ADMIN', 'Admin']}, expected: 'authorized'},
        {when: {role: 'admin'}, expected: 'denied'},
      ],
    }),
  );
  writeFileSync(
    join(dir, 'lower.mjs'),
    `export function toInput({role}) {
      const name = role.toLowerCase();
      return {requests: [role === "admin" ? {name, id: 1} : {id: 1, name}]};
    }`,
  );
  const result = adapted('lower.mjs', roles);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stderr,
    /warning: toInput maps positive cases TC-001 and TC-003 .*conflicting expected outcomes "authorized" and "denied"/,
  );
  assert.equal(
    result.stderr.match(/conflicting expected outcomes/g)?.length,
    1,
  );
  writeFileSync(
    join(dir, 'ordered.mjs'),
    'export const toInput = ({role}) => ({events: role === "admin" ? [1, 2] : [2, 1]});',
  );
  const ordered = adapted('ordered.mjs', roles);
  assert.equal(ordered.status, 0, ordered.stderr);
  assert.doesNotMatch(ordered.stderr, /conflicting expected outcomes/);
});

test('toInput sees the sign of zero written to the suite', () => {
  const signed = join(dir, 'signed.json');
  writeFileSync(
    signed,
    '{"fields":[{"name":"n","type":"enum","values":[-0],"invalid":[]}]}',
  );
  writeFileSync(
    join(dir, 'signed.mjs'),
    'export const toInput = ({n}) => ({negative: Object.is(n, -0)});',
  );
  const result = adapted('signed.mjs', signed);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stderr,
    /warning: TC-001: .*toInput gets 0 instead of -0/,
  );
  const saved = JSON.parse(readFileSync(join(dir, 'cases.mode.json'), 'utf8'));
  const converted = JSON.parse(
    readFileSync(join(dir, 'cases.mode.system.json'), 'utf8'),
  );
  assert.equal(saved.cases[0].input.n, 0);
  assert.deepEqual(converted.cases[0].input, {negative: false});
});

test('the adapter snapshot keeps nested zeros as written in JSON', async () => {
  const file = join(dir, 'nested-zero.mjs');
  writeFileSync(
    file,
    'export const toInput = ({n}) => ({items: [{n: n ? -0 : 0}]});',
  );
  const {systemCases, warnings} = await adaptCases(file, [
    {id: 'A', valid: true, input: {n: true}, expected: 1},
    {id: 'B', valid: true, input: {n: false}, expected: '1'},
  ]);
  assert.deepEqual(systemCases[0].input, {items: [{n: 0}]});
  assert.match(
    warnings[0],
    /A: JSON writes -0 from toInput at items\.0\.n as 0/,
  );
  assert.match(warnings.join('\n'), /conflicting expected outcomes 1 and "1"/);
});
