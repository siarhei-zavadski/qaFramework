/** @fileoverview Boundaries, partitions, spec validation and formulas. */

import assert from 'node:assert/strict';
import {boundaryValues} from '../../src/bva.ts';
import {partitionValues} from '../../src/ep.ts';
import {merge} from '../../src/pairwise.ts';
import {parseFormula} from '../../src/formula.ts';
import {parseSpec} from '../../src/spec.ts';
import {load} from '../helpers.ts';

function field(raw: object) {
  return parseSpec({fields: [{name: 'f', ...raw}]}).fields[0];
}

// BVA shorthand: outer edges on a decimal step, no float noise.
assert.deepEqual(
  boundaryValues(
    field({type: 'number', min: 0.01, max: 999.99, step: 0.01}),
  ).map(i => [i.value, i.valid]),
  [
    [0, false],
    [0.01, true],
    [999.99, true],
    [1000, false],
  ],
);

// BVA on bands: internal edges on both sides, the auto-filled negative edge,
// nothing past an open side; no `below` with autoInvalid: false.
const priceCalc = load('fixtures/price-calculation.spec.json');
assert.deepEqual(
  boundaryValues(priceCalc.fields[0]).map(i => [i.value, i.valid]),
  [
    [-0.1, false],
    [0, true],
    [100, true],
    [100.1, true],
    [199.9, true],
    [200, true],
  ],
);
assert.deepEqual(
  boundaryValues(
    field({type: 'number', min: 0, max: 5, autoInvalid: false}),
  ).map(i => i.value),
  [0, 5],
);

// One-sided range: `price >= 200` is below-invalid, valid from 200 up.
assert.deepEqual(
  partitionValues(field({type: 'number', min: 200, invalid: []})).map(i => [
    i.value,
    i.valid,
  ]),
  [
    [189, false],
    [210, true],
  ],
);

// String lengths: BVA values are strings of the boundary lengths.
assert.deepEqual(
  boundaryValues(field({type: 'string', minLength: 1, maxLength: 8})).map(i => [
    typeof i.value === 'string' ? i.value.length : i.value,
    i.valid,
  ]),
  [
    [0, false],
    [1, true],
    [8, true],
    [9, false],
  ],
);

// EP on an enum keeps value types and adds the invalid class.
assert.deepEqual(
  partitionValues(
    field({type: 'enum', values: [1, 'BY'], invalid: ['XX']}),
  ).map(i => [i.value, i.valid]),
  [
    [1, true],
    ['BY', true],
    ['XX', false],
  ],
);
// Spec validation.
const rejects = (raw: object, message: RegExp) =>
  assert.throws(() => parseSpec(raw), message);
rejects(
  {fields: [{name: 'x', type: 'number', min: 5, max: 4}]},
  /min must be <= max/,
);
rejects(
  {fields: [{name: 'x', type: 'number', min: 0.15, step: 0.1}]},
  /multiple of step/,
);
rejects(
  {
    fields: [
      {
        name: 'x',
        type: 'number',
        partitions: [
          {label: 'a', min: 0, max: 5},
          {label: 'b', min: 5},
        ],
      },
    ],
  },
  /overlap/,
);
rejects(
  {fields: [{name: 'x', type: 'number', min: 0, invalid: [3]}]},
  /more than one partition/,
);
// An off-step value is in no range, so it can be an invalid value.
assert.deepEqual(
  partitionValues(field({type: 'number', min: 1, max: 9, invalid: [1.5]})).at(
    -1,
  ),
  {label: 'invalid:1.5', value: 1.5, valid: false, partition: 'invalid:1.5'},
);
rejects(
  {
    fields: [
      {
        name: 'email',
        type: 'string',
        minLength: 5,
        maxLength: 50,
        invalid: ['abcdef'],
      },
    ],
  },
  /is in more than one partition, valid and invalid:abcdef/,
);
rejects(
  {
    fields: [
      {name: 'x', type: 'enum', partitions: [{label: 'a', values: ['p', 'p']}]},
    ],
  },
  /listed twice in a/,
);
for (const name of ['__proto__', 'constructor']) {
  rejects(
    {fields: [{name, type: 'number', min: 0, max: 1}]},
    /reserved field name/,
  );
}
// A misspelt key fails at every level instead of being ignored.
const goodField = {name: 'x', type: 'number', min: 0};
for (const [raw, message] of [
  [
    {fields: [goodField], strenght: 3},
    /spec: unknown key strenght \(allowed: fields, rules, exclude, strength\)/,
  ],
  [{fields: [{...goodField, autoinvalid: false}]}, /x: .* autoinvalid/],
  [
    {
      fields: [
        {name: 'x', type: 'number', partitions: [{label: 'a', minn: 0}]},
      ],
    },
    /x\.a: .* minn/,
  ],
  [
    {fields: [{...goodField, partitions: [{label: 'a', min: 0}]}]},
    /x: unknown key min/,
  ],
  [
    {fields: [goodField], rules: [{wehn: {}, expected: 'e'}]},
    /rule 1: .* wehn/,
  ],
] as const) {
  rejects(raw, message);
}
rejects(
  {
    fields: [{name: 'x', type: 'enum', values: ['a']}],
    rules: [{when: {x: 'b'}, expected: 'e'}],
  },
  /not a valid partition/,
);
rejects(
  {
    fields: [{name: 'x', type: 'enum', values: ['a', 'b']}],
    rules: [{when: {x: 'a'}, expected: 'e'}],
  },
  /no rule matches x=b/,
);

// Each early rule covers all later fields. The only gap is the all-b row.
const flags = Array.from({length: 28}, (_, index) => ({
  name: `flag${index}`,
  type: 'enum',
  values: ['a', 'b'],
}));
rejects(
  {
    fields: flags,
    rules: flags.map(({name}) => ({when: {[name]: 'a'}, expected: 'matched'})),
  },
  /no rule matches flag0=b, flag1=b, .*flag27=b/,
);
// Formulas: precedence, unary signs, exponents, functions, ties rounded toward
// +infinity like Math.round, no float noise; names are checked when parsed,
// values when evaluated.
const calc = (text: string, row = {}) =>
  parseFormula(text, ['price', 'code'], 'r').evaluate(row);
assert.equal(calc('2 + 3 * -(1 - 5) / 2'), 8);
assert.equal(calc('+5 - +2'), 3);
assert.equal(calc('1e-5 * 2E6'), 20);
assert.equal(calc('min(3, 1, 2) + max(4, 5)'), 6);
assert.equal(calc('0.1 + 0.2'), 0.3);
assert.equal(calc('round(0.85 * price, 0.1)', {price: 201}), 170.9);
assert.equal(calc('round(price, 5)', {price: 12.5}), 15);
assert.equal(calc('round(price, 1)', {price: -2.5}), -2);
assert.equal(calc('floor(price, 0.1)', {price: 0.3}), 0.3);
assert.equal(calc('ceil(price, 0.5)', {price: 1.01}), 1.5);
for (const [text, message] of [
  ['0.9 * pric', /unknown name pric/],
  ['round(price)', /takes 2 arguments/],
  ['price +', /ends too early/],
  ['price )', /unexpected \)/],
  ['sqrt(price)', /unknown function sqrt/],
] as const) {
  assert.throws(() => calc(text), message);
}
assert.throws(() => calc('code * 2', {code: 'abc'}), /"abc", not a number/);
assert.throws(() => calc('1 / price', {price: 0}), /not a finite number/);
// `order-size` is refused whether or not `order - size` would also parse.
for (const names of [['order-size'], ['order', 'size', 'order-size']]) {
  assert.throws(
    () => parseFormula('order-size', names, 'r'),
    /field order-size is not an identifier/,
  );
}
// A field named like an operator doesn't trip that guard.
assert.equal(
  parseFormula('price - 1', ['price', '-'], 'r').evaluate({price: 5}),
  4,
);

// Merge refuses a value that one technique calls valid and another invalid.
assert.throws(
  () =>
    merge([
      {
        technique: 'ep',
        fields: {x: [{label: 'a', value: 0, valid: true, partition: 'a'}]},
      },
      {
        technique: 'bva',
        fields: {x: [{label: 'b', value: 0, valid: false, partition: 'b'}]},
      },
    ]),
  /valid in one/,
);
