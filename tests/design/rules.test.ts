/** @fileoverview Decision tables, masking and boundary mutants. */

import assert from 'node:assert/strict';
import {generateCases, maskWarnings, validDomains} from '../../src/pairwise.ts';
import {matchRule, rowsForRules, uncoveredRules} from '../../src/rules.ts';
import {parseSpec} from '../../src/spec.ts';
import {load, valuesOf} from '../helpers.ts';

// A complete decision table needs no catch-all.
const complete = parseSpec({
  fields: [{name: 'plan', type: 'enum', values: ['basic', 'pro']}],
  rules: [
    {when: {plan: 'basic'}, expected: '=10'},
    {when: {plan: 'pro'}, expected: 'twenty'},
  ],
});
assert.deepEqual(
  generateCases(valuesOf(complete), complete)
    .filter(c => c.valid)
    .map(c => [c.input.plan, c.expected, c.formula]),
  [
    ['basic', 10, '10'],
    ['pro', 'twenty', undefined],
  ],
);
// With only one field, each move is already covered. Bound rule checks
// instead of measuring wall time on a busy test runner.
const labels = Array.from({length: 24}, (_, index) => String(index));
const manyRules = parseSpec({
  fields: [{name: 'id', type: 'enum', values: labels}],
  rules: labels.map(id => ({when: {id}, expected: id})),
});
let partitionReads = 0;
for (const partition of manyRules.fields[0].partitions) {
  const {values} = partition;
  Object.defineProperty(partition, 'values', {
    get() {
      partitionReads++;
      return values;
    },
  });
}
let ruleChecks = 0;
for (const rule of manyRules.rules) {
  const {when} = rule;
  Object.defineProperty(rule, 'when', {
    get() {
      ruleChecks++;
      return when;
    },
  });
}
let probeValues = 0;
const idDomain = [...labels];
Object.defineProperty(idDomain, Symbol.iterator, {
  *value() {
    for (const id of labels) {
      probeValues++;
      yield id;
    }
  },
});
assert.deepEqual(
  rowsForRules(
    manyRules,
    {id: idDomain},
    labels.map(id => ({id})),
  ),
  [],
);
assert.ok(
  partitionReads <= 4 * labels.length,
  `${partitionReads} partition reads`,
);
assert.ok(ruleChecks < 2 * labels.length ** 2, `${ruleChecks} rule checks`);
assert.ok(probeValues <= 2 * labels.length, `${probeValues} probe values`);
// When other conditions are fixed, probes from different bases can still
// cover different rows, even if the same column is varied.
const fixed = parseSpec({
  fields: ['a', 'b'].map(name => ({
    name,
    type: 'enum',
    values: ['x', 'y', 'z'],
  })),
  rules: [
    {when: {a: 'x', b: 'x'}, expected: 'first'},
    {when: {a: 'y', b: 'y'}, expected: 'second'},
    {expected: 'rest'},
  ],
});
const fixedRows = rowsForRules(fixed, validDomains(valuesOf(fixed)), [
  {a: 'x', b: 'x'},
  {a: 'y', b: 'y'},
]);
assert.deepEqual(fixedRows.map(row => `${row.a}${row.b}`).sort(), [
  'xy',
  'xz',
  'yx',
  'yz',
  'zx',
  'zy',
]);
const priceCalc = load('fixtures/price-calculation.spec.json');
// Rules: every rule is covered, and the cases kill boundary mutants of the
// test-design.org price calculation, including those inside the 3-field R5
// that plain pairwise misses.
const priceCases = generateCases(valuesOf(priceCalc), priceCalc);
assert.deepEqual(
  uncoveredRules(
    priceCalc,
    priceCases.map(c => c.input),
  ),
  [],
);
// A value in no valid partition decides no rule that names it, so an
// off-step price can't credit `{card: yes}`, while a `-` weight still
// credits the catch-all for a mid price without a card.
assert.equal(
  uncoveredRules(priceCalc, [{price: 250.05, weight: 2.5, card: true}]).length,
  priceCalc.rules.length,
);
assert.deepEqual(
  uncoveredRules(priceCalc, [{price: 150, weight: '-', card: false}]),
  priceCalc.rules.slice(0, -1),
);

interface PriceLogic {
  high: (price: number) => boolean;
  cheap: (price: number) => boolean;
  heavy: (weight: number) => boolean;
  r5High: (price: number) => boolean;
  r5Light: (weight: number) => boolean;
}
const correct: PriceLogic = {
  high: p => p >= 200,
  cheap: p => p <= 100,
  heavy: w => w >= 5,
  r5High: p => p >= 200,
  r5Light: w => w < 5,
};

function pricePaid(
  logic: PriceLogic,
  price: number,
  weight: number,
  card: boolean,
) {
  let goods = logic.high(price) ? 0.9 * price : price;
  if (card) goods *= 0.97;
  const delivery = logic.heavy(weight) && logic.cheap(price) ? weight : 0;
  const total =
    card && logic.r5High(price) && logic.r5Light(weight)
      ? 0.85 * price
      : goods + delivery;
  // toPrecision drops float noise so 170.85 rounds up, like formula round().
  return Math.round(Number((total * 10).toPrecision(12))) / 10;
}
const mutants: Record<string, Partial<PriceLogic>> = {
  'R1 price > 200': {high: p => p > 200},
  'R3 price < 100': {cheap: p => p < 100},
  'R2 weight > 5': {heavy: w => w > 5},
  'R5 price > 200': {r5High: p => p > 200},
  'R5 weight <= 5': {r5Light: w => w <= 5},
  'R5 weight < 6': {r5Light: w => w < 6},
  'R5 weight < 4': {r5Light: w => w < 4},
};
for (const [name, change] of Object.entries(mutants)) {
  const mutant = {...correct, ...change};
  const killed = priceCases.some(({valid, input: {price, weight, card}}) => {
    if (!valid || typeof price !== 'number' || typeof weight !== 'number') {
      return false;
    }
    const paysByCard = card === true;
    return (
      pricePaid(mutant, price, weight, paysByCard) !==
      pricePaid(correct, price, weight, paysByCard)
    );
  });
  assert.ok(killed, `mutant "${name}" survives the price-calculation cases`);
}
// The fixture's formulas compute what the price logic pays.
for (const {valid, expected, input} of priceCases) {
  const {price, weight, card} = input;
  if (!valid || typeof price !== 'number' || typeof weight !== 'number') {
    continue;
  }
  assert.equal(
    expected,
    pricePaid(correct, price, weight, card === true),
    JSON.stringify(input),
  );
}
const shadowed = parseSpec({
  fields: [{name: 'x', type: 'enum', values: ['a']}],
  rules: [{expected: 'first'}, {expected: 'never'}],
});
assert.throws(
  () => generateCases(valuesOf(shadowed), shadowed),
  /can never match/,
);
// Rule 1 captures rule 2's probes at low prices; switching tier frees them,
// so rule 2 keeps the probe at price=100 that kills the mutant `price >= 100`.
const claim = parseSpec({
  fields: [
    {
      name: 'price',
      type: 'number',
      step: 0.1,
      partitions: [
        {label: 'low', min: 0, max: 100},
        {label: 'high', min: 200, max: 300},
      ],
    },
    {name: 'tier', type: 'enum', values: ['vip', 'std']},
    {name: 'card', type: 'enum', values: ['yes', 'no']},
  ],
  rules: [
    {when: {price: 'low', tier: 'vip'}, expected: 'R1'},
    {when: {price: 'high', card: 'yes'}, expected: 'R2'},
    {when: {}, expected: 'R3'},
  ],
});
for (const rows of [[], [{price: 100, tier: 'vip', card: 'yes'}]]) {
  assert.ok(
    rowsForRules(claim, validDomains(valuesOf(claim)), rows).some(
      row => row.price === 100 && row.tier === 'std' && row.card === 'yes',
    ),
    'rule 2 has no probe at price=100 outside rule 1',
  );
}
assert.throws(
  () => rowsForRules(claim, {tier: ['vip', 'std'], card: ['yes', 'no']}, []),
  /rule 1: price has no generated values/,
);
// Rule 1 always captures rule 2's move to A=x. The direct move is excluded,
// so the probe needs a different D while B and C stay fixed.
const captured = {
  fields: [...'ABCD'].map(name => ({
    name,
    type: 'enum',
    values: ['x', 'y', 'z'],
    invalid: [],
  })),
  rules: [
    {when: {A: 'x'}, expected: 'first'},
    {when: {A: 'y', B: 'x', C: 'z'}, expected: 'second'},
    {expected: 'rest'},
  ],
};
const feasible = parseSpec({...captured, exclude: [{A: 'x', D: 'x'}]});
const probes = generateCases(valuesOf(feasible), feasible).filter(
  ({input}) => input.A === 'x' && input.B === 'x' && input.C === 'z',
);
assert.ok(probes.length);
for (const {input, expected} of probes) {
  assert.ok(input.D === 'y' || input.D === 'z');
  assert.equal(expected, 'first');
}
// Only the middle assignment is legal. Backtracking must not overwrite it.
const onlyY = parseSpec({...captured, exclude: [{A: 'x', D: ['x', 'z']}]});
assert.ok(
  rowsForRules(onlyY, validDomains(valuesOf(onlyY)), []).some(
    row => row.A === 'x' && row.B === 'x' && row.C === 'z' && row.D === 'y',
  ),
);
const infeasible = parseSpec({
  ...captured,
  exclude: [
    {A: 'x', D: 'x'},
    {A: 'x', C: 'z', D: ['y', 'z']},
  ],
});
const legalRows = rowsForRules(
  infeasible,
  validDomains(valuesOf(infeasible)),
  [],
);
assert.ok(
  legalRows.some(row => row.A === 'y' && row.B === 'x' && row.C === 'z'),
);
assert.ok(legalRows.every(row => row.A !== 'x' || row.C !== 'z'));
// Exhaust every exclusion subset for a move with two free fields. Only yy
// escapes both earlier rules. If blocked, take the first legal combination.
const moves = ['xx', 'xy', 'yx', 'yy'].map(([C, D]) => ({
  A: 'y',
  B: 'y',
  C,
  D,
}));
for (let mask = 0; mask < 2 ** moves.length; mask++) {
  const exclude = moves.filter((_, index) => mask & (1 << index));
  const table = parseSpec({
    fields: captured.fields.map(field => ({...field, values: ['x', 'y']})),
    rules: [
      {when: {A: 'y', C: 'x'}, expected: 'first'},
      {when: {A: 'y', C: 'y', D: 'x'}, expected: 'second'},
      {when: {A: 'x', B: 'y'}, expected: 'selected'},
      {expected: 'rest'},
    ],
    ...(exclude.length && {exclude}),
  });
  const legal = moves.filter(move => !exclude.includes(move));
  const best = legal.find(move => move.C === 'y' && move.D === 'y') ?? legal[0];
  const rows = rowsForRules(table, validDomains(valuesOf(table)), []);
  assert.deepEqual(
    rows.filter(row => row.A === 'y' && row.B === 'y'),
    best ? [best] : [],
    JSON.stringify(exclude),
  );
}
// Moving A always triggers the first rule. The other flags cannot help,
// even when the direct move is excluded and we need the first legal fallback.
const flags = Array.from({length: 12}, (_, index) => `flag${index}`);
const names = ['A', 'B', ...flags];
for (const excluded of [false, true]) {
  const table = parseSpec({
    fields: names.map(name => ({
      name,
      type: 'enum',
      values: ['off', 'on'],
      invalid: [],
    })),
    rules: [
      ...['A', ...flags].map(name => ({when: {[name]: 'on'}, expected: name})),
      {when: {A: 'off', B: 'on'}, expected: 'selected'},
      {expected: 'rest'},
    ],
    ...(excluded && {exclude: [{A: 'on', B: 'on', flag0: 'off'}]}),
  });
  let visits = 0;
  const first = table.rules[0];
  const {when} = first;
  Object.defineProperty(first, 'when', {
    get() {
      visits++;
      return when;
    },
  });
  const domains = Object.fromEntries(names.map(name => [name, ['off', 'on']]));
  const rows = rowsForRules(table, domains, []);
  const off = Object.fromEntries(flags.map(name => [name, 'off']));
  assert.deepEqual(
    rows.filter(row => row.A === 'on' && row.B === 'on'),
    [{A: 'on', B: 'on', ...off, flag0: excluded ? 'on' : 'off'}],
  );
  assert.ok(visits <= 10 * names.length, `${visits} first rule visits`);
}
// `when` takes a label list: it matches either label, escapes an earlier rule
// through its other label, and still reports shadowing and gaps.
const plans = (rules: object[]) =>
  parseSpec({
    fields: [
      {name: 'plan', type: 'enum', values: ['basic', 'pro', 'free']},
      {name: 'n', type: 'number', min: 0, max: 9, step: 1},
    ],
    rules,
  });
const anyPlan = plans([
  {when: {plan: 'basic'}, expected: 'b'},
  {when: {plan: ['basic', 'pro']}, expected: 'paid'},
  {when: {}, expected: 'free'},
]);
// Array callbacks also receive an index and the array after the row.
assert.deepEqual(
  [
    {plan: 'basic', n: 1},
    {plan: 'pro', n: 1},
    {plan: 'free', n: 1},
  ].map(matchRule.bind(null, anyPlan)),
  anyPlan.rules,
);
assert.equal(matchRule(anyPlan, {plan: 'pro', n: 1})?.expected, 'paid');
assert.equal(matchRule(anyPlan, {plan: 'free', n: 1})?.expected, 'free');
const anyPlanCases = generateCases(valuesOf(anyPlan), anyPlan);
assert.ok(
  anyPlanCases.some(c => c.valid && c.expected === 'paid'),
  'rule 2 escapes rule 1 through plan=pro',
);
const proShadowed = plans([
  {when: {plan: ['basic', 'pro']}, expected: 'paid'},
  {when: {plan: 'pro'}, expected: 'never'},
  {when: {}, expected: 'free'},
]);
assert.throws(
  () => generateCases(valuesOf(proShadowed), proShadowed),
  /rule 2 \(never\) can never match/,
);
assert.throws(
  () => plans([{when: {plan: ['basic', 'pro']}, expected: 'paid'}]),
  /no rule matches .*plan=free/,
);
assert.throws(
  () =>
    plans([
      {when: {plan: []}, expected: 'e'},
      {when: {}, expected: 'f'},
    ]),
  /plan needs a label or a non-empty list/,
);

// Negatives start from the first declared valid partition, not the lowest.
const highFirst = parseSpec({
  fields: [
    {
      name: 'n',
      type: 'number',
      step: 1,
      partitions: [
        {label: 'high', min: 100, max: 200},
        {label: 'low', min: 0, max: 99},
      ],
    },
    {name: 'm', type: 'enum', values: ['a', 'b'], invalid: ['zz']},
  ],
});
for (const c of generateCases(valuesOf(highFirst), highFirst)) {
  if (!c.valid && c.fault?.startsWith('m:')) {
    assert.ok(Number(c.input.n) >= 100, JSON.stringify(c.input));
  }
}

// Masking warnings: a valid partition no earlier rule names that never
// reaches the catch-all, and a base row decided by another rule.
const masked = parseSpec({
  fields: [
    {name: 'm', type: 'enum', values: ['a', 'b']},
    {name: 'c', type: 'enum', values: ['x', 'y']},
  ],
  rules: [
    {when: {m: 'a'}, expected: 'A'},
    {when: {}, expected: 'D'},
  ],
});
assert.deepEqual(
  maskWarnings(
    masked,
    [
      {m: 'a', c: 'x'},
      {m: 'a', c: 'y'},
      {m: 'b', c: 'x'},
    ],
    {m: 'a', c: 'x'},
  ),
  [
    'warning: negative base row matches rule 1 (A), not the catch-all',
    'warning: c=y never reaches the catch-all (D)',
  ],
);
// A complete table has no catch-all, so its last rule is no reference.
assert.deepEqual(
  maskWarnings(complete, [{plan: 'basic'}], {plan: 'basic'}),
  [],
);
