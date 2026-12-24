/** @fileoverview Catch-all warnings for large enums and mixed partitions. */

import assert from 'node:assert/strict';
import {maskWarnings} from '../../src/pairwise.ts';
import {parseSpec} from '../../src/spec.ts';

// Bound both partition scans and repeated row searches independently of CPU speed.
const values = Array.from({length: 80}, (_, index) => `v${index}`);
const large = parseSpec({
  fields: [{name: 'tier', type: 'enum', values, invalid: []}],
  rules: [{when: {tier: 'v0'}, expected: 'hold'}, {expected: 'ok'}],
});
let partitionReads = 0;
for (const partition of large.fields[0].partitions) {
  const members = partition.values;
  Object.defineProperty(partition, 'values', {
    get() {
      partitionReads++;
      return members;
    },
  });
}
let rowReads = 0;
const rows = values.map(value => ({
  get tier() {
    rowReads++;
    return value;
  },
}));
assert.deepEqual(maskWarnings(large, rows), []);
assert.ok(
  partitionReads <= 4 * values.length,
  `${partitionReads} partition reads`,
);
assert.ok(rowReads <= 4 * values.length, `${rowReads} row reads`);

const mixed = parseSpec({
  fields: [
    {
      name: 'tier',
      type: 'enum',
      partitions: [
        {label: 'basic', values: [false, 1]},
        {label: 'pro', values: ['1']},
        {label: 'vip', values: [true]},
        {label: 'guest', values: [null]},
      ],
    },
    {
      name: 'amount',
      type: 'number',
      step: 0.5,
      partitions: [
        {label: 'small', min: 0, max: 1},
        {label: 'large', min: 2, max: 3},
        {label: 'missing', values: [null]},
      ],
      invalid: [],
    },
    {name: 'status', type: 'enum', values: ['a', 'b', 'c']},
  ],
  rules: [
    {when: {tier: ['basic', 'vip'], amount: 'small'}, expected: 'low'},
    {expected: 'rest'},
  ],
});
const base = {tier: 1, amount: 0.5, status: 'b'};
// An off-grid amount makes the first match undecidable for a VIP.
const undecided = {tier: true, amount: 0.25, status: 'c'};
const baseWarning =
  'warning: negative base row matches rule 1 (low), not the catch-all';
assert.deepEqual(maskWarnings(mixed, [base, undecided], base), [baseWarning]);
const samples = [
  base,
  undecided,
  {tier: '1', amount: 2.5, status: 'a'},
  {tier: '1', amount: null, status: 'a'},
];
assert.deepEqual(maskWarnings(mixed, samples, base), [
  baseWarning,
  'warning: tier=guest never reaches the catch-all (rest)',
  'warning: status=b never reaches the catch-all (rest)',
  'warning: status=c never reaches the catch-all (rest)',
]);

// A caller can edit a parsed spec between runs.
const [first, second] = mixed.fields[2].partitions;
[first.values, second.values] = [second.values, first.values];
assert.deepEqual(maskWarnings(mixed, samples), [
  'warning: tier=guest never reaches the catch-all (rest)',
  'warning: status=a never reaches the catch-all (rest)',
  'warning: status=c never reaches the catch-all (rest)',
]);
