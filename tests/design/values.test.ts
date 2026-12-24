/** @fileoverview Boundaries, partitions, spec validation and formulas. */

import {constants} from 'node:buffer';
import assert from 'node:assert/strict';
import {boundaryValues} from '../../src/bva.ts';
import {partitionValues} from '../../src/ep.ts';
import {merge} from '../../src/pairwise.ts';
import {parseFormula} from '../../src/formula.ts';
import {parseSpec, partitionOf} from '../../src/spec.ts';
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

// EP stays in its partition after JSON serialization, even if adding the
// bounds or taking ten steps would overflow or drift off the step grid.
for (const [range, expected] of [
  [{min: 1e308, max: 1e308}, 1e308],
  [{min: -1.6e308, max: -1e308}, -1.3e308],
  [{min: -1.6e308, max: 1.6e308}, 0],
  [{min: 1e308, step: 1e308}, 1e308],
  [{max: -1e308, step: 1e308}, -1e308],
  [{min: 40960000000000.17, step: 0.01}, 40960000000000.27],
] as const) {
  const f = field({type: 'number', autoInvalid: false, invalid: [], ...range});
  const value = JSON.parse(JSON.stringify(partitionValues(f)[0].value));
  assert.equal(value, expected);
  assert.equal(partitionOf(f, value), f.partitions[0]);
}

// Reject overflowing, collapsed and off-grid automatic edges before either
// technique can emit them. The declared ranges remain usable on their own.
for (const range of [
  {max: 1e308, step: 1e308},
  {min: -1e308, step: 1e308},
  {min: 1e308, max: 1e308},
  {max: 2 ** 53},
  {
    partitions: [
      {label: 'low', max: 2 ** 53},
      {label: 'high', min: 2 ** 53 + 2},
    ],
  },
]) {
  const raw = {type: 'number', invalid: [], ...range};
  assert.throws(() => field(raw), /f: cannot represent .*autoInvalid: false/);
  const f = field({...raw, autoInvalid: false});
  for (const item of [...boundaryValues(f), ...partitionValues(f)]) {
    const value = JSON.parse(JSON.stringify(item.value));
    assert.equal(partitionOf(f, value)?.label, item.partition);
  }
}

// Floating division loses the step index, but the next decimal is exact in JSON.
for (const [max, next] of [
  [2251.799813685405, 2251.799813685406],
  [7323.053646279152, 7323.053646279153],
]) {
  const f = field({type: 'number', max, step: 1e-12, invalid: []});
  const value = JSON.parse(JSON.stringify(boundaryValues(f)[1].value));
  assert.equal(value, next);
  assert.equal(partitionOf(f, value)?.label, 'above');
}

assert.throws(
  () => field({type: 'number', min: 0, step: 1e-101}),
  /step supports at most 100 decimal places/,
);
// Adding 0.01 directly and rounding would repeat the last valid value.
const precise = field({type: 'number', max: 45035996273704.98, step: 0.01});
assert.deepEqual(
  boundaryValues(precise).map(item => [item.value, item.valid]),
  [
    [45035996273704.98, true],
    [45035996273704.99, false],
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
// Zero balances stay zero. Real fractions on either side must survive until
// the step operation, even when the working value has more than 12 digits.
assert.equal(calc('floor(10.01 - 10 - 0.01, 0.01)'), 0);
assert.equal(calc('ceil(0.1 + 0.2 - 0.3, 1)'), 0);
assert.equal(calc('ceil(1 / 3 * 3 - 1, 0.01)'), 0);
assert.equal(calc('ceil(price + 1e-14 - price, 0.01)', {price: 201}), 0.01);
assert.equal(calc('floor(price - 1e-14 - price, 0.01)', {price: 201}), -0.01);
assert.equal(calc('round(0.49999999999999, 1)'), 0);
assert.equal(calc('round(-0.50000000000001, 1)'), -1);
assert.equal(calc('floor(min(2, 1.99999999999999999), 1)'), 1);
assert.equal(calc('ceil(max(-2, -1.99999999999999999), 1)'), -1);
assert.equal(calc('1 / 3'), 0.333333333333);
assert.equal(calc('1e-308 / 2'), 5e-309);
assert.equal(calc('1e308 / 3'), 3.33333333333e307);
assert.equal(calc('0e99999 + .5'), 0.5);
assert.throws(() => calc('1e-9999'), /too small/);
assert.throws(() => calc('1e-300 * 1e-30'), /too small/);
assert.throws(() => calc('-5e-324 / 3'), /too small/);
assert.throws(() => calc('3e-324'), /too small/);
assert.equal(calc('ceil(1e-300 * 1e-30, 1)'), 1);
assert.equal(calc('1e-300 * 1e-30 * 1e30'), 1e-300);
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
// A finite outer result must not hide an invalid operand. JSON loses -0's sign.
for (const price of [-0, 0]) {
  assert.throws(
    () => calc('max(0, min(1, 1 / price))', {price}),
    /not a finite number/,
  );
}
for (const text of [
  'min(10, 1 / 0)',
  '1 / (1e308 * 2)',
  'min(2, round(1e308, 1e-308))',
  'min(1.79769313486231575e308, 2)',
  'min(2, price)',
]) {
  assert.throws(() => calc(text, {price: Infinity}), /not a finite number/);
}
assert.throws(
  () => parseFormula('min(10, 1e999)', [], 'r'),
  /not a finite number/,
);
for (const name of ['round', 'floor', 'ceil']) {
  assert.throws(() => calc(`${name}(2.5, -1)`), /step must be > 0/);
  const formula = parseFormula(`${name}(2.5, price - 1)`, ['price'], 'r');
  for (const price of [0, 1]) {
    assert.throws(() => formula.evaluate({price}), /step must be > 0/);
  }
  assert.equal(formula.evaluate({price: 1.5}), 2.5);
}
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

const wrongTypes = [null, 'null', true, 'true', 'invalid:null'];
const negatives = partitionValues(
  field({type: 'number', min: 0, invalid: wrongTypes}),
).slice(-wrongTypes.length);
assert.ok(negatives.every(item => !item.valid));
assert.deepEqual(
  negatives.map(item => item.value),
  wrongTypes,
);
assert.equal(
  new Set(negatives.map(item => item.partition)).size,
  wrongTypes.length,
);
assert.throws(
  () => field({type: 'number', min: 0, invalid: [null, null]}),
  /duplicate|more than one/,
);

const maxLength = constants.MAX_STRING_LENGTH;
assert.throws(
  () => field({type: 'string', minLength: maxLength + 1}),
  /exceeds maximum length/,
);
assert.throws(
  () => field({type: 'string', maxLength}),
  /cannot represent an invalid boundary/,
);
assert.doesNotThrow(() =>
  field({type: 'string', maxLength, autoInvalid: false}),
);
