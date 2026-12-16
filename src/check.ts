/**
 * @fileoverview Self-check for the CLI; run with `npm test` after any change.
 */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {analyzeBoundaries, boundaryValues} from './bva.ts';
import {analyzePartitions, partitionValues} from './ep.ts';
import {
  coveringRows,
  generateCases,
  maskWarnings,
  merge,
  report,
  validDomains,
  type Case,
} from './pairwise.ts';
import {plan as assess} from './plan.ts';
import {prompts as promptsForEval, score} from './evaluate.ts';
import {audit, check} from './workflow.ts';
import {sectionNames, workflowGuide} from './guide.ts';
import {parseFormula} from './formula.ts';
import {matchRule, rowsForRules, uncoveredRules} from './rules.ts';
import {isRecord, parseSpec, readJson, type Spec} from './spec.ts';
import {
  choose,
  doctor,
  handshake,
  parseArgs,
  parseJsonc,
  parseResult,
  planSteps,
  pluginRoot,
  resolveSource,
  type Env,
} from '../installer/setup.mjs';

process.chdir(`${import.meta.dirname}/..`);

function load(file: string): Spec {
  return parseSpec(readJson(file));
}

function valuesOf(spec: Spec) {
  return merge([analyzePartitions(spec), analyzeBoundaries(spec)]);
}

function cli(script: string, ...args: string[]) {
  return spawnSync(process.execPath, [`src/${script}.ts`, ...args], {
    encoding: 'utf8',
  });
}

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
const cliEnum = cli('ep', '--name', 'n', '--values', '1,007,true');
assert.deepEqual(
  JSON.parse(cliEnum.stdout)
    .fields.n.slice(0, 3)
    .map((i: {value: unknown}) => i.value),
  [1, '007', true],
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

// Pairwise: 3x3x2 fully covered in fewer cases than the 18-case product.
const small = {a: ['1', '2', '3'], b: ['x', 'y', 'z'], c: ['on', 'off']};
const smallRows = coveringRows(small, 2);
assert.deepEqual(report(small, smallRows, 2).uncovered, []);
assert.ok(smallRows.length < 18, `3x3x2 took ${smallRows.length} cases`);
// A real '-' value is covered, not taken for the --verify don't-care marker.
const dash = {op: ['+', '-'], mode: ['a', 'b']};
assert.deepEqual(report(dash, coveringRows(dash, 2), 2).uncovered, []);

// Keep the greedy row order and distinguish 1 from '1' after sorting by size.
const mixedDomains = {
  z: [null, false],
  a: [true, 1, '1'],
  b: ['', 'x'],
  c: [1, 0],
};
const mixedRows = coveringRows(mixedDomains, 2);
assert.deepEqual(mixedRows, [
  {z: null, a: true, b: '', c: 1},
  {z: false, a: true, b: 'x', c: 0},
  {z: null, a: 1, b: 'x', c: 1},
  {z: false, a: 1, b: '', c: 0},
  {z: null, a: '1', b: '', c: 0},
  {z: false, a: '1', b: 'x', c: 1},
]);
// A partial row with an unknown value still covers its known pair, once.
const partialRows = [
  ...mixedRows.slice(0, -1),
  {a: '1', c: 1, b: '?'},
  {a: '1', c: 1},
];
assert.deepEqual(report(mixedDomains, partialRows, 2), {
  strength: 2,
  totalTuples: 30,
  excludedTuples: 0,
  newTuplesPerCase: [6, 6, 5, 5, 4, 1, 0],
  lowerBound: 6,
  uncovered: ['a="1" & z=false', 'a="1" & b="x"', 'c=1 & z=false'],
});

// Direct callers can supply duplicates. The first field in the sort order
// need not have the most distinct values. Formulas can see the sign of zero.
const repeated = {a: [-0, -0, -0], b: [2, 3], c: [4, 5]};
assert.deepEqual(coveringRows(repeated, 1), [
  {a: -0, b: 2, c: 4},
  {a: -0, b: 3, c: 5},
]);
const repeatedRows = coveringRows(repeated, 2);
assert.equal(repeatedRows.length, 4);
const zeros = {value: [0, -0]};
const skipPositiveZero = (row: {value?: unknown}) => Object.is(row.value, 0);
const signedRows = coveringRows(zeros, 1, skipPositiveZero);
assert.deepEqual(signedRows, [{value: -0}]);
assert.equal(report(zeros, signedRows, 1, skipPositiveZero).totalTuples, 1);
assert.deepEqual(report(repeated, repeatedRows, 2).uncovered, []);

// 3-wise: every triple of a 3x2x2x2 domain.
const triple = {a: [1, 2, 3], b: [1, 2], c: [1, 2], d: [1, 2]};
const tripleRows = coveringRows(triple, 3);
assert.deepEqual(report(triple, tripleRows, 3).uncovered, []);
assert.ok(tripleRows.length < 24, `3-wise took ${tripleRows.length} cases`);

// The tuple budget refuses 30 fields x 10 values at 4-wise (274M tuples)
// before building them, instead of running out of memory.
const tenValues = [...Array.from({length: 10}).keys()];
const wide = Object.fromEntries(
  [...Array.from({length: 30}).keys()].map(i => [`f${i}`, tenValues]),
);
assert.throws(
  () => coveringRows(wide, 4),
  /lower the strength or use fewer values/,
);
// A high strength can have few tuples. Do not visit all smaller subsets.
const singletons = Object.fromEntries(
  Array.from({length: 32}, (_, index) => [`f${index}`, [index]]),
);
const nearlyFull = coveringRows(singletons, 31);
assert.equal(nearlyFull.length, 1);
assert.deepEqual(report(singletons, nearlyFull, 31).newTuplesPerCase, [32]);
assert.deepEqual(coveringRows(singletons, 33), nearlyFull);

// Negative cases: exactly one invalid value each, one per invalid value.
const example = valuesOf(load('spec.example.json'));
const negative = generateCases(example).filter(c => !c.valid);
assert.equal(
  negative.length,
  Object.values(example)
    .flat()
    .filter(i => !i.valid).length,
);
for (const c of negative) {
  const faults = Object.entries(c.input).filter(
    ([name, value]) =>
      example[name].find(i => i.value === value)?.valid === false,
  );
  assert.equal(faults.length, 1, `${c.id} has ${faults.length} invalid values`);
}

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
assert.ok(
  rowsForRules(claim, validDomains(valuesOf(claim)), []).some(
    row => row.price === 100 && row.tier === 'std' && row.card === 'yes',
  ),
  'rule 2 has no probe at price=100 outside rule 1',
);
assert.throws(
  () => rowsForRules(claim, {tier: ['vip', 'std'], card: ['yes', 'no']}, []),
  /rule 1: price has no generated values/,
);

// Acceptance: test-design.org configuration exercise (A:4, B:3, C:2, D:4).
const exerciseSpec = 'fixtures/config-testing.spec.json';
const gen = cli('pairwise', '--spec', exerciseSpec);
assert.equal(gen.status, 0, gen.stderr);
assert.equal(
  gen.stdout,
  cli('pairwise', '--spec', exerciseSpec).stdout,
  'output is not deterministic',
);
const generated = JSON.parse(gen.stdout).cases.map((c: Case) => c.input);
const exercise = report(
  validDomains(valuesOf(load(exerciseSpec))),
  generated,
  2,
);
assert.equal(exercise.totalTuples, 62);
assert.deepEqual(exercise.uncovered, []);
assert.ok(generated.length <= 18, `exercise took ${generated.length} cases`);

const verify = (file: string) =>
  cli('pairwise', '--spec', exerciseSpec, '--verify', file);
const reference = verify('fixtures/config-testing.reference.json');
assert.equal(reference.status, 0, reference.stderr);
assert.doesNotMatch(reference.stderr, /warning/);
const diffPair = verify('fixtures/config-testing.diffpair.json');
assert.equal(diffPair.status, 1, 'diff-pair table should not satisfy pairwise');
assert.match(diffPair.stderr, /uncovered:\n/);
const badSuite = verify('package.json');
assert.equal(badSuite.status, 1);
assert.match(badSuite.stderr, /expected an array of rows/);
// A suite cell in no domain warns; uncovered rules are listed by number.
const strayCell = spawnSync(
  process.execPath,
  [
    'src/pairwise.ts',
    '--spec',
    'fixtures/price-calculation.spec.json',
    '--verify',
    '/dev/stdin',
  ],
  {
    encoding: 'utf8',
    input: JSON.stringify([
      {price: 42, weight: 0, card: false, expected: 42},
      {price: 42, weight: 0, card: false},
    ]),
  },
);
// One warning per distinct cell; columns that aren't spec fields are ignored.
assert.match(strayCell.stderr, /^warning: price=42 is in no domain\n2-tuples/);
assert.match(strayCell.stderr, /uncovered rules:\n {2}rule 1 \(=/);
// --debug shows the row every negative case starts from, with its outcome.
const debug = cli(
  'pairwise',
  '--spec',
  'fixtures/price-calculation.spec.json',
  '--debug',
);
assert.match(debug.stderr, /positive cases: 62 \(lower bound 40\)/);
assert.match(debug.stderr, /negative cases: 8/);
assert.match(
  debug.stderr,
  /negative base row: \{"price":50,"weight":2\.5,"card":false\} \(expected 50\)/,
);
assert.doesNotMatch(debug.stderr, /warning/);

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

// --adapter writes <out>.system.json through toInput, nested values included,
// and refuses a non-JSON object or an adapter that maps a negative onto a
// valid row (base row or another positive row). The error names the key that
// is not JSON, and the fault of a negative case that toInput throws on.
const dir = mkdtempSync(join(tmpdir(), 'qaf-check-'));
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
const adapted = (adapter: string) =>
  cli(
    'pairwise',
    '--spec',
    adapterSpec,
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
rmSync(dir, {recursive: true});

// --bva alone has no enum, set or invalid-type values, so it is refused.
const bvaOnly = spawnSync(
  process.execPath,
  ['src/pairwise.ts', '--spec', 'spec.example.json', '--bva', '/dev/stdin'],
  {
    encoding: 'utf8',
    input: JSON.stringify(analyzeBoundaries(load('spec.example.json'))),
  },
);
assert.match(
  bvaOnly.stderr,
  /age: partition invalid:abc has no value in the --bva\/--ep files/,
);

// MCP server: lists the tools, runs the CLI in `cwd`, reports a bad `cwd` as
// a tool error; notifications get no response.
const rpc = (id: number, method: string, params: object) =>
  JSON.stringify({jsonrpc: '2.0', id, method, params});
const pairwiseCall = (id: number, args: object) =>
  rpc(id, 'tools/call', {name: 'pairwise', arguments: args});
const mcpDir = realpathSync(mkdtempSync(join(tmpdir(), 'qaf-mcp-')));
writeFileSync(join(mcpDir, 'empty-suite.json'), '[]');
writeFileSync(join(mcpDir, 'spec.json'), readFileSync('spec.example.json'));
mkdirSync(join(mcpDir, 'generated'));
symlinkSync('/etc', join(mcpDir, 'generated', 'escape'));
const mcp = spawnSync(process.execPath, ['src/mcp.ts'], {
  encoding: 'utf8',
  input: [
    rpc(1, 'initialize', {protocolVersion: '2025-06-18'}),
    JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
    rpc(2, 'tools/list', {}),
    pairwiseCall(3, {cwd: process.cwd(), spec: 'spec.example.json'}),
    pairwiseCall(4, {spec: 'spec.example.json'}),
    pairwiseCall(5, {
      cwd: process.cwd(),
      name: 'body',
      type: 'string',
      min: 1,
      max: 1024 * 1024,
      debug: true,
    }),
    pairwiseCall(6, {
      cwd: process.cwd(),
      spec: 'spec.example.json',
      adapter: 'x.mjs',
    }),
    pairwiseCall(7, {
      cwd: mcpDir,
      spec: 'spec.json',
      verify: 'empty-suite.json',
    }),
    pairwiseCall(8, {
      cwd: process.cwd(),
      spec: 'spec.example.json',
      verify: 'spec.example.json',
    }),
    ...[
      {spec: 'spec.json', out: '/tmp/qaf-escape.json'},
      {spec: 'spec.json', out: '../escape.json'},
      {spec: 'spec.json', out: 'generated/cases.txt'},
      {spec: 'spec.json', out: 'generated/escape/cases.json'},
      {spec: '/etc/hosts'},
      {spec: 'spec.json', verify: '../../etc/hosts'},
      {spec: 'spec.json', out: 'generated/cases.json'},
      {spec: resolve('fixtures/price-calculation.spec.json')},
    ].map((args, i) => pairwiseCall(9 + i, {cwd: mcpDir, ...args})),
  ].join('\n'),
});
const [
  init,
  list,
  call,
  noCwd,
  big,
  mcpAdapter,
  gaps,
  mcpBadSuite,
  ...confined
] = mcp.stdout
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
assert.equal(init.result.serverInfo.name, 'qa-framework');
assert.deepEqual(
  list.result.tools.map((t: {name: string}) => t.name),
  ['bva', 'ep', 'pairwise', 'qa_workflow', 'qa_check', 'qa_plan'],
);
assert.equal(call.result.isError, false, call.result.content[0].text);
assert.match(call.result.content[0].text, /"cases"/);
assert.equal(noCwd.result.isError, true);
assert.equal(mcpAdapter.result.isError, true);
assert.match(mcpAdapter.result.content[0].text, /unknown argument adapter/);
// Coverage gaps from `verify` are a report, not an error; a bad suite still is.
assert.equal(gaps.result.isError, false);
assert.match(gaps.result.content[0].text, /^uncovered \(exit 1\)\n2-tuples/);
assert.equal(mcpBadSuite.result.isError, true);
assert.match(mcpBadSuite.result.content[0].text, /^error: /m);
// Prompt-injected arguments can't write outside <cwd>/generated or read
// outside cwd; the reference spec in fixtures/ stays readable.
const confinedText = confined.map(r => r.result.content[0].text);
assert.deepEqual(confinedText.slice(0, 6), [
  'error: out must be a .json file under generated/ in cwd',
  'error: out must be a .json file under generated/ in cwd',
  'error: out must be a .json file under generated/ in cwd',
  'error: out must be a .json file under generated/ in cwd',
  'error: spec must be inside cwd',
  'error: verify must be inside cwd',
]);
assert.equal(confined[6].result.isError, false, confinedText[6]);
assert.ok(existsSync(join(mcpDir, 'generated', 'cases.json')));
assert.equal(confined[7].result.isError, false, confinedText[7]);
assert.ok(!existsSync('/tmp/qaf-escape.json'));
rmSync(mcpDir, {recursive: true});
// Cases on stdout and the debug report on stderr each pass spawnSync's default
// 1 MiB buffer; each is cut to 100k, only the stdout cut hints at `out`
// (which redirects stdout alone), and the two are joined by '\n'.
const bigText = big.result.content[0].text;
const cut = '\n... truncated';
const hint = '; pass out to write a file';
assert.equal(big.result.isError, false, bigText.slice(0, 200));
assert.match(bigText, /tuples covered/);
assert.equal(bigText.indexOf(`${cut}${hint}\n`), 100_000);
assert.ok(bigText.endsWith(cut), bigText.slice(-80));
assert.equal(bigText.length, 2 * (100_000 + cut.length) + hint.length + 1);

// Plugin manifests: Claude Code and Cursor ship the same skills, agents and
// version; Claude Code needs every agent listed by file.
const record = (x: unknown): Record<string, unknown> => {
  assert.ok(isRecord(x), JSON.stringify(x));
  return x;
};
const claudePlugin = record(readJson('.claude-plugin/plugin.json'));
const cursorPlugin = record(readJson('.cursor-plugin/plugin.json'));
const marketplace = record(readJson('.claude-plugin/marketplace.json'));
for (const key of ['name', 'description', 'version', 'repository']) {
  assert.equal(claudePlugin[key], cursorPlugin[key], key);
}
assert.equal(claudePlugin.homepage, cursorPlugin.homepage);
assert.equal(init.result.serverInfo.version, claudePlugin.version);
// The marketplace has its own name; its single entry is the plugin, and the
// version lives only in the plugin manifests (Claude Code warns otherwise).
assert.equal(marketplace.name, 'siarhei-zavadski');
assert.equal(marketplace.description, claudePlugin.description);
assert.ok(Array.isArray(marketplace.plugins));
assert.equal(marketplace.plugins.length, 1);
const listing = record(marketplace.plugins[0]);
assert.equal(listing.name, claudePlugin.name);
assert.equal(listing.description, claudePlugin.description);
assert.equal(listing.source, './');
assert.ok(!Object.hasOwn(listing, 'version'));
const agentFiles = readdirSync('.cursor/agents')
  .filter(file => file.endsWith('.md'))
  .sort()
  .map(file => `./.cursor/agents/${file}`);
assert.deepEqual(claudePlugin.agents, agentFiles);
for (const path of [claudePlugin.skills, ...agentFiles]) {
  assert.ok(typeof path === 'string' && path.startsWith('./'), String(path));
  assert.ok(existsSync(path), path);
}
const mcpServers = record(claudePlugin.mcpServers);
assert.deepEqual(record(mcpServers['qa-framework']).args, [
  '${CLAUDE_PLUGIN_ROOT}/src/mcp.ts',
]);
// Cursor reads its own manifest (component paths replace folder discovery)
// and the root mcp.json.
for (const path of [cursorPlugin.skills, cursorPlugin.agents]) {
  assert.ok(typeof path === 'string' && existsSync(path), String(path));
}
const cursorMcp = record(record(readJson('mcp.json')).mcpServers);
assert.deepEqual(record(cursorMcp['qa-framework']).args, [
  '${CURSOR_PLUGIN_ROOT}/src/mcp.ts',
]);

// Installer: package rules npx depends on, both manifests' MCP commands, and
// the step planner against fake machines.
assert.ok(!existsSync('bin'), 'a top-level bin/ goes on the Bash PATH');
const pkg = record(readJson('package.json'));
assert.equal(pkg.version, claudePlugin.version);
const scripts = record(pkg.scripts);
for (const hook of [
  'build',
  'prepare',
  'prepack',
  'preinstall',
  'install',
  'postinstall',
]) {
  assert.ok(!Object.hasOwn(scripts, hook), `package.json script ${hook}`);
}
assert.ok(!Object.hasOwn(pkg, 'dependencies'));
const entry = String(record(pkg.bin)['qa-framework']);
const entryText = readFileSync(entry, 'utf8');
assert.ok(entryText.startsWith('#!/usr/bin/env node\n'));
assert.doesNotMatch(entryText, /^import\b/m);
assert.match(entryText, /await import\('\.\/setup\.mjs'\)/);
const help = spawnSync(process.execPath, [entry, '--help'], {encoding: 'utf8'});
assert.equal(help.status, 0);
assert.match(help.stdout, /^Usage: npx github:siarhei-zavadski\/qaFramework/);
for (const harness of ['claude', 'cursor'] as const) {
  const shake = handshake(process.cwd(), harness);
  assert.ok(shake.ok, `${harness}: ${shake.message}`);
}

// Portable hosts can use a prompt or a tool without a workspace. The same
// request works from stdin. Only supplied observations count as comparisons.
const inlineSpec = {
  fields: [
    {name: 'plan', type: 'enum', values: ['free', 'pro'], invalid: ['?']},
  ],
  rules: [{when: {plan: 'pro'}, expected: 'premium'}, {expected: 'basic'}],
};
const inlineRequest = {
  spec: inlineSpec,
  actual: {'TC-001': null, 'TC-003': 'invalid'},
};
const designed = check({spec: inlineSpec});
assert.deepEqual(designed.negativeBase, {
  input: {plan: 'free'},
  expected: 'basic',
});
assert.equal(designed.summary.observed, 0);
assert.equal(designed.summary.unobserved, 3);
assert.deepEqual(designed.coverage.uncovered, []);
assert.deepEqual(designed.coverage.uncoveredRules, []);
assert.deepEqual(
  designed.cases.map(test => test.expected),
  ['basic', 'premium', 'invalid'],
);
const checked = check(inlineRequest);
assert.deepEqual(checked.summary, {
  positive: 2,
  negative: 1,
  observed: 2,
  matched: 1,
  mismatches: 1,
  unobserved: 1,
});
assert.equal(checked.findings[0].severity, 'error');
assert.equal(checked.findings[0].id, 'TC-001');
assert.equal(checked.findings[0].expected, 'basic');
assert.equal(checked.findings[0].actual, null);
assert.equal(checked.findings[1].severity, 'gap');
assert.throws(
  () => check({spec: inlineSpec, actual: {unknown: true}}),
  /unknown case/,
);
assert.throws(
  () => check({spec: inlineSpec, adapter: 'x.mjs'}),
  /unknown argument/,
);
assert.throws(
  () => check({spec: inlineSpec, actual: {'TC-001': []}}),
  /JSON scalar/,
);
const inlineCli = spawnSync(process.execPath, [entry, 'check'], {
  input: JSON.stringify(inlineRequest),
  encoding: 'utf8',
});
assert.equal(inlineCli.status, 0, inlineCli.stderr);
assert.deepEqual(JSON.parse(inlineCli.stdout), checked);
// The single native skill and MCP entry share one source. A section cannot
// select arbitrary files or include unrelated modeling instructions.
const qaRoot = '.cursor/skills/qa';
assert.deepEqual(
  readdirSync('.cursor/skills').filter(name => !name.startsWith('.')),
  ['qa'],
);
const native = readFileSync(`${qaRoot}/SKILL.md`, 'utf8');
assert.match(native, /^---\r?\nname: qa\r?\n/);
assert.equal(
  workflowGuide(),
  native.replace(/^---[\s\S]*?\n---\r?\n/, '').trim(),
);
const refFiles = readdirSync(`${qaRoot}/references`).filter(name =>
  name.endsWith('.md'),
);
for (const file of refFiles) {
  const section = file.slice(0, -3);
  assert.ok(sectionNames.includes(section));
  assert.ok(native.includes(`(references/${file})`));
  assert.ok(
    workflowGuide('auto', section).endsWith(
      readFileSync(`${qaRoot}/references/${file}`, 'utf8').trim(),
    ),
  );
}
for (const name of ['../package.json', '__proto__', null, 2, '']) {
  assert.throws(() => workflowGuide('auto', name), /section:/);
}
assert.throws(() => workflowGuide('repo', 'change'), /omit mode/);
const designGuide = workflowGuide('design');
assert.match(designGuide, /test-spec-reviewer\.md/);
assert.match(designGuide, /price-calculation\.spec\.json/);
assert.doesNotMatch(
  designGuide,
  /## \.cursor\/skills\/qa\/references\/(repo|change)\.md/,
);
assert.match(workflowGuide('repo'), /# Analyzing a system repository/);
assert.match(workflowGuide('auto', 'review'), /ISTQB Advanced Test Analyst/);
assert.doesNotMatch(workflowGuide(), /# Generate, verify, review and report/);
assert.match(workflowGuide('auto', 'sources'), /TestRail/);
assert.match(workflowGuide('auto', 'strategy'), /Choose tools by capability/);

// Execute the examples that a model sees, including distinct sources for
// assertions and observations. A generated suite cannot fill an audit gap.
function guideExample(section: string) {
  const found = workflowGuide('auto', section).match(
    /```json\r?\n([\s\S]*?)\r?\n```/,
  );
  assert.ok(found);
  const data: unknown = JSON.parse(found[1]);
  assert.ok(isRecord(data));
  return data;
}
const threshold = guideExample('requirements');
const thresholdCases = check({spec: threshold}).cases;
for (const quantity of [9, 10, 11]) {
  const test = thresholdCases.find(test => test.input.quantity === quantity);
  assert.ok(test);
  assert.equal(test.expected, quantity > 10 ? 'reject' : 'accept');
  assert.deepEqual(test.claimIds, quantity > 10 ? ['R2'] : ['R1']);
  const mismatch = check({spec: threshold, actual: {[test.id]: 'other'}})
    .findings[0];
  assert.deepEqual(mismatch.claimIds, test.claimIds);
}
assert.ok(thresholdCases.some(test => !test.valid && !test.claimIds));
const existing = audit({
  spec: threshold,
  verify: [{id: 'C8', input: {quantity: 8}, expected: 'accept'}],
});
assert.deepEqual(existing.trace, [{id: 'C8', claimIds: ['R1']}]);
assert.deepEqual(existing.coverage.uncoveredRules, [2]);
assert.ok(existing.coverage.uncovered.includes('quantity=11'));
assert.ok(
  existing.findings.some(f => f.severity === 'warning' && f.id === 'C8'),
);
const mappedRequest = guideExample('checks');
const mapped = audit(mappedRequest);
assert.deepEqual(mapped.summary, {
  supplied: 1,
  included: 1,
  skipped: 0,
  compared: 1,
  conflicts: 1,
});
assert.deepEqual(mapped.trace, [{id: 'C17', claimIds: ['R2']}]);
assert.deepEqual(mapped.coverage.uncoveredRules, [1]);
assert.equal(mapped.findings[0].declared, 'premium');
assert.equal(mapped.findings[0].expected, 'basic');
assert.equal(mapped.findings[0].id, 'C17');
assert.ok(!('actual' in mapped.findings[0]) && !('cases' in mapped));
assert.throws(() => audit({...mappedRequest, actual: {}}), /cannot combine/);
const caseRow = {id: 'C20', input: {plan: 'free'}};
for (const verify of [
  null,
  'suite.json',
  [{}],
  [caseRow, caseRow],
  [{...caseRow, input: {plan: []}}],
  [{...caseRow, actual: 'wrong'}],
  [{...caseRow, expected: {}}],
  [{...caseRow, input: {typo: true}}],
]) {
  assert.throws(() => audit({spec: inlineSpec, verify}), /verify/);
}
const incomplete = audit({
  spec: inlineSpec,
  verify: [caseRow, {id: 'C21', input: {}}, {id: 'C22', input: {plan: '?'}}],
});
assert.deepEqual(incomplete.summary, {
  supplied: 3,
  included: 1,
  skipped: 2,
  compared: 0,
  conflicts: 0,
});
assert.deepEqual(incomplete.coverage.uncoveredRules, [1]);
assert.deepEqual(
  audit({spec: inlineSpec, verify: []}).coverage.uncoveredRules,
  [1, 2],
);
const combinations = {
  fields: [
    {name: 'branch', type: 'enum', values: ['main', 'feature']},
    {name: 'kind', type: 'enum', values: ['push', 'review']},
  ],
  exclude: [{branch: 'main', kind: 'review'}],
  rules: [
    {
      when: {branch: 'main', kind: 'push'},
      expected: 'publish',
      claimIds: ['R1', 'R2'],
    },
    {expected: 'skip', claimIds: ['R3']},
  ],
};
const forbidden = audit({
  spec: combinations,
  verify: [{id: 'P1', input: {branch: 'main', kind: 'review'}}],
});
assert.equal(forbidden.summary.skipped, 1);
assert.deepEqual(forbidden.coverage.uncoveredRules, [1, 2]);
assert.deepEqual(
  check({spec: combinations}).cases.find(test => test.expected === 'publish')
    ?.claimIds,
  ['R1', 'R2'],
);
for (const claimIds of [
  null,
  [],
  [''],
  ['  '],
  [' R1'],
  [3],
  ['R1', 'R1'],
  'R1',
]) {
  assert.throws(
    () => parseSpec({...inlineSpec, rules: [{expected: 'basic', claimIds}]}),
    /claimIds/,
  );
}
const formulaAudit = audit({
  spec: {
    fields: [{name: 'quantity', type: 'number', min: 1, max: 10}],
    rules: [{expected: '=quantity * 2', claimIds: ['R1']}],
  },
  verify: [{id: 'C2', input: {quantity: 2}, expected: '4'}],
});
assert.equal(
  formulaAudit.findings.find(f => f.severity === 'error')?.expected,
  4,
);
const auditCli = spawnSync(process.execPath, [entry, 'check'], {
  input: JSON.stringify(mappedRequest),
  encoding: 'utf8',
});
assert.equal(auditCli.status, 0, auditCli.stderr);
assert.deepEqual(JSON.parse(auditCli.stdout), mapped);

// The same invalid models must be caught before a case is blamed.
const shadowedAudit = {...inlineSpec, rules: [...inlineSpec.rules].reverse()};
const emptyDomain = {
  fields: [
    {name: 'a', type: 'enum', values: ['x'], invalid: []},
    {name: 'b', type: 'enum', values: ['y'], invalid: []},
  ],
  exclude: [{a: 'x', b: 'y'}],
};
for (const operation of [check, audit]) {
  const request = operation === audit ? {verify: []} : {};
  assert.throws(
    () => operation({spec: shadowedAudit, ...request}),
    /rule 2.*can never match/,
  );
  const empty = operation({spec: emptyDomain, ...request});
  assert.equal(empty.coverage.totalTuples, 0);
  assert.ok(
    empty.findings.some(
      f => f.severity === 'warning' && f.message.includes('No positive case'),
    ),
  );
}
// Only the audited interior input exposes this fault. It has no assertion.
const interiorFault = {
  fields: [{name: 'x', type: 'number', min: 0, max: 10}],
  rules: [{expected: '=1/(x-3)'}],
};
assert.doesNotThrow(() => check({spec: interiorFault}));
assert.throws(
  () => audit({spec: interiorFault, verify: [{id: 'three', input: {x: 3}}]}),
  /not a finite number/,
);
// Strength one covers (0,0) and (1,1). The first declared EPs give
// the distinct negative base (1,0) where this formula is undefined.
const baseFault = {
  strength: 1,
  fields: [
    {
      name: 'x',
      type: 'number',
      partitions: [
        {label: 'high', min: 1, max: 1},
        {label: 'low', min: 0, max: 0},
      ],
    },
    {name: 'y', type: 'enum', values: [0, 1]},
  ],
  rules: [{expected: '=1/(1-x+y)'}],
};
const baseSuite = [0, 1].map(n => ({
  id: 'B' + n,
  input: {x: n, y: n},
  expected: 1,
}));
assert.throws(() => check({spec: baseFault}), /not a finite number/);
assert.throws(
  () => audit({spec: baseFault, verify: baseSuite}),
  /not a finite number/,
);
const withoutFaults = {
  ...baseFault,
  fields: baseFault.fields.map(field => ({
    ...field,
    invalid: [],
    autoInvalid: false,
  })),
};
assert.equal(
  audit({spec: withoutFaults, verify: baseSuite}).coverage.uncoveredCount,
  0,
);
// A valid null EP declared ahead of a sorted numeric range must survive.
const nullableBase = {
  fields: [
    {
      name: 'x',
      type: 'number',
      partitions: [
        {label: 'none', values: [null]},
        {label: 'one', min: 1, max: 1},
      ],
      invalid: [],
      autoInvalid: false,
    },
    {name: 'y', type: 'enum', values: ['a'], invalid: ['b']},
  ],
  exclude: [{x: 'one', y: 'a'}],
};
const nullSuite = check({spec: nullableBase});
assert.deepEqual(nullSuite.negativeBase?.input, {x: null, y: 'a'});
assert.deepEqual(nullSuite.cases.find(t => !t.valid)?.input, {x: null, y: 'b'});
assert.equal(
  audit({spec: nullableBase, verify: [{id: 'C1', input: {x: null, y: 'a'}}]})
    .summary.included,
  1,
);
const badCalculation = {
  fields: [{name: 'x', type: 'number', min: 0, max: 1}],
  rules: [{expected: '=1/x'}],
};
assert.throws(() => check({spec: badCalculation}), /not a finite number/);
assert.throws(
  () =>
    audit({
      spec: badCalculation,
      verify: [{id: 'one', input: {x: 1}, expected: 1}],
    }),
  /not a finite number/,
);
for (const verify of [
  [],
  [{id: 'C17', input: {plan: 'free'}, expected: 'basic'}],
]) {
  const partial = audit({spec: inlineSpec, verify});
  assert.equal(partial.coverage.uncoveredCount, 2 - verify.length);
  assert.equal(partial.coverage.uncoveredRules.length, 2 - verify.length);
  assert.ok(
    !partial.findings.some(f => f.message.includes('No positive case')),
  );
}
const weakSuite = [
  {id: 'C17', input: {plan: 'free'}, expected: 'premium'},
  {id: 'C18', input: {plan: 'pro'}},
];
const weak = audit({spec: inlineSpec, verify: weakSuite});
assert.deepEqual(weak.coverage.uncoveredRules, []);
assert.deepEqual(weak.assertions, {
  correct: 0,
  unresolved: 1,
  rulesWithCorrectAssertions: 0,
  rulesWithoutCorrectAssertions: [1, 2],
});
assert.equal(weak.summary.conflicts, 1);
assert.deepEqual(
  audit({spec: inlineSpec, verify: [{...weakSuite[0], expected: 'basic'}]})
    .assertions.rulesWithoutCorrectAssertions,
  [1],
);
const zero = thresholdCases.find(c => c.input.quantity === 0);
const eleven = thresholdCases.find(c => c.input.quantity === 11);
assert.ok(zero && eleven);
const quantityComparison = check({
  revision: 'source-v1',
  suiteId: check({spec: threshold, revision: 'source-v1'}).suiteId,
  spec: threshold,
  actual: {[zero.id]: 'accept', [eleven.id]: 'accept'},
});
assert.equal(quantityComparison.binding, 'matched');
assert.equal(quantityComparison.summary.inconclusive, 1);
assert.equal(quantityComparison.summary.mismatches, 1);
assert.equal(
  quantityComparison.findings.find(f => f.id === zero.id)?.severity,
  'gap',
);
assert.equal(
  quantityComparison.findings.find(f => f.id === eleven.id)?.severity,
  'error',
);
const automatic = check({
  spec: {fields: [{name: 'quantity', type: 'number', min: 1, max: 10}]},
});
assert.ok(
  automatic.cases.some(
    c => c.input.quantity === 0 && c.confidence === 'unknown',
  ),
);
for (const confidence of ['assumed', 'conflicting', 'unknown']) {
  const spec = {
    fields: [{...inlineSpec.fields[0], invalidConfidence: confidence}],
    rules: [{expected: 'basic', confidence}],
  };
  const uncertain = check({
    spec,
    actual: {'TC-001': 'basic', 'TC-003': 'valid'},
  });
  assert.equal(uncertain.summary.matched, 0);
  assert.equal(uncertain.summary.mismatches, 0);
  assert.equal(uncertain.summary.inconclusive, 2);
  assert.equal(audit({spec, verify: weakSuite}).assertions.unresolved, 2);
}
assert.throws(
  () =>
    check({spec: {...inlineSpec, rules: [{expected: 'x', confidence: 'yes'}]}}),
  /confidence/,
);
assert.throws(
  () =>
    check({
      spec: {fields: [{...inlineSpec.fields[0], invalidConfidence: 'yes'}]},
    }),
  /invalidConfidence/,
);
const pinned = {...inlineRequest, revision: 'r1'};
const suiteId = check(pinned).suiteId;
assert.equal(check({...pinned, suiteId}).binding, 'matched');
assert.equal(checked.binding, 'unbound');
assert.throws(() => check({...pinned, suiteId, revision: 'r2'}), /suiteId/);
assert.throws(() => check({...pinned, suiteId, spec: threshold}), /suiteId/);
const longAudit = {
  spec: {
    fields: [
      {
        name: 'label',
        type: 'string',
        minLength: 1,
        maxLength: 70000,
        invalid: [],
      },
    ],
  },
  verify: [],
};
const fullAudit = audit(longAudit);
assert.ok(JSON.stringify(fullAudit).length > 100000);

// Reconcile inventory and dependencies without silently reusing results.
const planExample = guideExample('plan');
const openPlan = assess(planExample);
const primary = openPlan.entries[0];
assert.equal(primary.checks[0].tool, 'inspect');
assert.equal(openPlan.verdict, 'unverified');
const countCheck = {
  id: 'C1-count',
  technique: 'reconcile identities',
  need: 'distinct-count',
  expected: 2,
  assertion: 2,
};
const countClaim = {
  id: primary.id,
  source: primary.source,
  statement: primary.statement,
  confidence: 'confirmed',
  risk: 'high',
  checks: [countCheck],
};
const inventory = {...planExample, claims: [countClaim]};
const results = [
  {
    id: 'C1-count',
    key: primary.checks[0].key,
    actual: 2,
    evidence: 'batch 42, event 3',
  },
];
const observedPlan = assess({...inventory, results});
assert.equal(observedPlan.entries[0].checks[0].declared, 2);
assert.equal(
  assess({
    ...inventory,
    results,
    claims: [
      {...countClaim, checks: [{...countCheck, input: 'different event'}]},
    ],
  }).entries[0].checks[0].execution,
  'stale',
);
const challenge = {
  id: 'C1',
  key: observedPlan.entries[0].reviewKey,
  mode: 'independent',
  outcome: 'clear',
  evidence: 'trace v1, second reviewer',
};
const reviewed = {...inventory, results, challenges: [challenge]};
assert.equal(assess(reviewed).verdict, 'pass');
assert.equal(
  assess({...reviewed, revision: 'r2'}).entries[0].checks[0].execution,
  'stale',
);
assert.equal(
  assess({...reviewed, challenges: [{...challenge, mode: 'self-review'}]})
    .verdict,
  'unverified',
);
assert.equal(
  assess({...reviewed, challenges: [{...challenge, outcome: 'gap'}]}).verdict,
  'revise',
);
assert.equal(
  assess({...reviewed, results: [{...results[0], actual: 1}]}).verdict,
  'revise',
);
assert.equal(
  assess({
    ...reviewed,
    results: [{...results[0], evidence: 'replacement trace'}],
  }).verdict,
  'unverified',
);
assert.equal(
  assess({...reviewed, claims: [{...countClaim, confidence: 'unknown'}]})
    .verdict,
  'unverified',
);
assert.equal(
  assess({
    ...reviewed,
    claims: [{...countClaim, checks: [{...countCheck, assertion: 1}]}],
  }).verdict,
  'revise',
);
const viewer = {
  id: 'reader',
  provides: ['distinct-count'],
  authorized: true,
  readOnly: true,
};
const denied = {...viewer, id: 'no', authorized: false};
assert.equal(
  assess({
    ...inventory,
    capabilities: [denied, {...viewer, id: 'writer', readOnly: false}, viewer],
  }).entries[0].checks[0].tool,
  'reader',
);
assert.ok(
  assess({...inventory, capabilities: [denied]}).entries[0].gaps.includes(
    'C1-count: need distinct-count',
  ),
);
const downstream = {
  ...countClaim,
  id: 'C2',
  checks: [{...countCheck, id: 'C2-count'}],
  dependsOn: ['C1'],
};
const unmapped = {...countClaim, id: 'C3', risk: 'low', checks: []};
const linked = {...reviewed, claims: [unmapped, downstream, countClaim]};
const prior = assess(linked);
assert.equal(prior.entries[0].id, 'C2');
assert.equal(prior.summary.withChecks, 2);
assert.equal(prior.summary.withCurrentResults, 1);
assert.equal(prior.summary.verified, 1);
assert.deepEqual(assess({...linked, previous: prior.snapshot}).focus, [
  'C2',
  'C3',
]);
const modified = assess({
  ...linked,
  previous: prior.snapshot,
  claims: [{...countClaim, source: 'amended'}, downstream, unmapped],
});
assert.deepEqual(
  modified.entries
    .filter(c => c.changed)
    .map(c => c.id)
    .sort(),
  ['C1', 'C2'],
);
assert.notEqual(
  prior.entries[0].checks[0].key,
  modified.entries.find(c => c.id === 'C2')?.checks[0].key,
);
const removedPlan = assess({...reviewed, previous: prior.snapshot});
assert.equal(removedPlan.verdict, 'unverified');
assert.deepEqual(removedPlan.removed.sort(), ['C2', 'C3']);
assert.equal(
  assess({...reviewed, previous: removedPlan.snapshot}).verdict,
  'unverified',
);
for (const claims of [
  [],
  [countClaim, countClaim],
  [downstream],
  [{...countClaim, dependsOn: ['C1']}],
  [countClaim, {...countClaim, id: 'C2'}],
]) {
  assert.throws(
    () => assess({...inventory, claims}),
    /cycle|dependency|duplicate|at least/,
  );
}
assert.throws(
  () => assess({...inventory, results: [{...results[0], id: 'missing'}]}),
  /unknown check/,
);
for (const [args, expected] of [
  [['guide', 'brief'], workflowGuide('brief')],
  [['guide', 'section', 'fields'], workflowGuide('auto', 'fields')],
] as const) {
  const output = spawnSync(process.execPath, [entry, ...args], {
    encoding: 'utf8',
  });
  assert.equal(output.stdout.trim(), expected);
}
assert.ok(
  workflowGuide('brief').length < 2000 && workflowGuide().length <= 3303,
);
const planCli = spawnSync(process.execPath, [entry, 'plan'], {
  input: JSON.stringify(reviewed),
  encoding: 'utf8',
});
assert.equal(planCli.status, 0, planCli.stderr);
assert.deepEqual(JSON.parse(planCli.stdout), assess(reviewed));

// The blind request feed has no keys. Score annotated trials, including errors.
const questions = promptsForEval();
assert.equal(questions.length, 16);
assert.ok(questions.every(t => Object.keys(t).join(',') === 'id,request'));
const rubric = readJson('evals/rubric.json');
assert.ok(Array.isArray(rubric));
const annotated = rubric.map(rule => ({
  ...record(rule),
  calls: [],
  reads: ['brief'],
  contextChars: 120,
  violations: [],
}));
const trial = {model: 'synthetic', version: 'a', results: annotated};
const seeded = {
  ...trial,
  version: 'b',
  results: annotated.map((answer, i) =>
    i === 1
      ? {
          ...answer,
          verdict: 'pass',
          claims: [],
          findings: ['invented'],
          techniques: [],
          calls: ['unrelated'],
          reads: ['brief', 'brief'],
          contextChars: null,
        }
      : answer,
  ),
};
const [exactScore, badScore] = score([trial, seeded]);
const invented = score([
  {...trial, results: [{...annotated[0], claims: ['invented-rule']}]},
])[0];
assert.equal(invented.totals.unsupportedClaims, 1);
assert.equal(invented.totals.correct, 0);
assert.ok(exactScore.passed && !badScore.passed);
assert.equal(badScore.totals.falseApprovals, 1);
assert.equal(badScore.totals.missedFindings, 2);
assert.equal(badScore.totals.falsePositives, 1);
assert.equal(badScore.totals.missingClaims, 2);
assert.equal(badScore.totals.missedTechniques, 1);
assert.equal(badScore.totals.unnecessaryCalls, 1);
assert.equal(badScore.totals.repeatedReads, 1);
assert.equal(badScore.totals.contextChars, null);
assert.equal(exactScore.totals.contextChars, 120 * questions.length);
assert.equal(score([{...trial, results: annotated.slice(1)}])[0].passed, false);
assert.throws(
  () => score([{...trial, results: [...annotated, annotated[0]]}]),
  /duplicate ID/,
);
assert.throws(() => score([{...trial, results: [{id: 'bad'}]}]), /unknown ID/);

const portable = spawnSync(process.execPath, [entry, 'mcp'], {
  encoding: 'utf8',
  input: [
    rpc(1, 'initialize', {}),
    rpc(2, 'prompts/list', {}),
    rpc(3, 'prompts/get', {
      name: 'qa',
      arguments: {requirement: 'Check the plan in Jira, TestRail and MR !7'},
    }),
    rpc(4, 'tools/call', {name: 'qa_workflow', arguments: {mode: 'change'}}),
    rpc(5, 'tools/call', {name: 'qa_check', arguments: inlineRequest}),
    rpc(6, 'tools/call', {
      name: 'qa_check',
      arguments: {...inlineRequest, out: 'generated/x.json'},
    }),
    rpc(7, 'tools/call', {
      name: 'qa_workflow',
      arguments: {mode: '../package.json'},
    }),
    rpc(8, 'prompts/get', {name: 'qa', arguments: {mode: 'unknown'}}),
    rpc(9, 'tools/call', {
      name: 'qa_check',
      arguments: {
        spec: {
          fields: [
            // The full result would exceed the 64 MiB child process buffer.
            {name: 'text', type: 'string', minLength: 1, maxLength: 1048576},
            {
              name: 'tier',
              type: 'enum',
              values: Array.from({length: 80}, (_, index) => index),
            },
          ],
        },
      },
    }),
    rpc(10, 'tools/call', {name: 'qa_workflow'}),
    rpc(11, 'tools/call', {
      name: 'qa_workflow',
      arguments: {section: '../package.json'},
    }),
    rpc(12, 'tools/call', {name: 'qa_check', arguments: mappedRequest}),
    rpc(80, 'tools/call', {name: 'qa_plan', arguments: reviewed}),
    rpc(81, 'tools/call', {name: 'qa_check', arguments: longAudit}),
    rpc(82, 'tools/call', {
      name: 'qa_plan',
      arguments: {...inventory, revision: 'v'.repeat(101000)},
    }),
    ...sectionNames.map((section, i) =>
      rpc(13 + i, 'tools/call', {name: 'qa_workflow', arguments: {section}}),
    ),
  ].join('\n'),
});
assert.equal(portable.status, 0, portable.stderr);
const [
  ready,
  prompts,
  design,
  change,
  comparison,
  badOut,
  badMode,
  badPrompt,
  large,
  autoEntry,
  badSection,
  auditReply,
  planReply,
  longReply,
  hugePlan,
  ...sections
] = portable.stdout
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
assert.ok(ready.result.capabilities.prompts);
assert.equal(prompts.result.prompts[0].name, 'qa');
const guide = design.result.messages[0].content.text;
assert.match(guide, /Target repo instructions/);
assert.equal(guide, workflowGuide());
assert.equal(autoEntry.result.content[0].text, guide);
assert.equal(badSection.result.isError, true);
assert.deepEqual(JSON.parse(auditReply.result.content[0].text), mapped);
assert.deepEqual(
  JSON.parse(planReply.result.content[0].text),
  assess(reviewed),
);
const partialAudit = JSON.parse(longReply.result.content[0].text);
assert.equal(partialAudit.truncated, true);
assert.equal(
  partialAudit.coverage.uncoveredCount,
  fullAudit.coverage.uncovered.length,
);
assert.deepEqual(partialAudit.summary, fullAudit.summary);
assert.equal(JSON.parse(hugePlan.result.content[0].text).truncated, true);
assert.equal(sections.length, sectionNames.length);
for (const [index, section] of sectionNames.entries()) {
  assert.equal(
    sections[index].result.content[0].text,
    workflowGuide('auto', section),
  );
}
assert.match(guide, /qa_check/);
assert.match(design.result.messages[1].content.text, /Check the plan/);
assert.match(change.result.content[0].text, /references\/repo\.md/);
assert.equal(change.result.content[0].text, workflowGuide('change'));
assert.match(change.result.content[0].text, /change-judge.md/);
assert.equal(comparison.result.isError, false);
assert.deepEqual(JSON.parse(comparison.result.content[0].text), checked);
assert.equal(badOut.result.isError, true);
assert.equal(badMode.result.isError, true);
assert.equal(badPrompt.error.code, -32602);
assert.ok(JSON.parse(large.result.content[0].text).omittedCases > 0);

const repo = process.cwd();
const home = '/home/u/.cursor';
const pluginDir = `${home}/plugins/local/qa-framework`;
const copyDir = `${home}/qa-framework`;
const absent = (path: string) => ({
  path,
  state: 'absent' as const,
  origin: undefined,
  dirty: false,
});
type LinkState = Env['cursor']['links'][number]['state'];
const links = (root: string, state: LinkState = 'missing') => [
  {
    path: `${home}/skills/qa`,
    target: `${root}/.cursor/skills/qa`,
    state,
    otherRoot: state === 'other-root' ? '/old/qaFramework' : undefined,
  },
  {
    path: `${home}/agents/change-judge.md`,
    target: `${root}/.cursor/agents/change-judge.md`,
    state,
    otherRoot: state === 'other-root' ? '/old/qaFramework' : undefined,
  },
];
const cursorEnv = (root = repo): Env['cursor'] => ({
  home: true,
  cli: 'agent',
  cliVersion: '2026.10.22',
  localPlugins: false,
  plugin: absent(pluginDir),
  copy: absent(copyDir),
  root,
  mcpFile: `${home}/mcp.json`,
  mcpState: 'missing',
  mcpServer: undefined,
  mcpOtherRoot: undefined,
  mcpError: undefined,
  mcpComments: false,
  links: links(root),
  extraLinks: [],
  marketplaceCopies: [],
});
const fakeEnv = (over: Partial<Env> = {}): Env => ({
  root: repo,
  mode: 'checkout',
  hasManifests: true,
  source: repo,
  cloneUrl: repo,
  sourceDirty: false,
  git: true,
  tty: false,
  cwd: '/work/app',
  node: '/usr/bin/node',
  claude: {version: '2.1.317', marketplaces: [], plugins: []},
  cursor: cursorEnv(),
  ...over,
});
const withCursor = (over: Partial<Env['cursor']>) =>
  fakeEnv({cursor: {...cursorEnv(), ...over}});
const userPlugin = {
  id: 'qa-framework@siarhei-zavadski',
  scope: 'user',
  enabled: true,
  installPath: '/cache/qa-framework',
  readFromFolder: undefined,
  projectPath: undefined,
};
const ourMarket = {name: 'siarhei-zavadski', source: 'directory', path: repo};
const withClaude = (
  plugins: Env['claude']['plugins'],
  marketplaces: Env['claude']['marketplaces'] = [ourMarket],
) => fakeEnv({claude: {version: '2.1.317', marketplaces, plugins}});
type Steps = ReturnType<typeof planSteps>;
const plan = (argv: string[], env: Env) => planSteps(parseArgs(argv), env);
const kinds = (steps: Steps) => steps.map(s => s.kind);
const runs = (steps: Steps) =>
  steps.flatMap(s => (s.kind === 'run' ? [[s.cmd, ...s.args].join(' ')] : []));
const edits = (steps: Steps) =>
  steps.flatMap(s => {
    if (s.kind === 'link') return [`link ${s.path} ${s.target}`];
    if (s.kind === 'unlink') return [`unlink ${s.path}`];
    if (s.kind === 'mcp-set')
      return [`mcp ${s.server.command} ${s.server.args}`];
    if (s.kind === 'mcp-remove' || s.kind === 'remove') return [s.kind];
    return [];
  });
const texts = (steps: Steps) =>
  steps.map(s => ('text' in s ? s.text : '')).join('\n');
const stops = (steps: Steps) => kinds(steps).filter(k => k === 'stop').length;

// Checkout, admin blocks local plugins: Claude installs in place, Cursor gets
// the user config pointing at the checkout.
const both = plan(['--claude', '--cursor'], fakeEnv());
assert.deepEqual(runs(both), [
  `claude plugin install qa-framework --marketplace ${repo} --scope user -y --json`,
]);
assert.deepEqual(edits(both), [
  `mcp /usr/bin/node ${repo}/src/mcp.ts`,
  `link ${home}/skills/qa ${repo}/.cursor/skills/qa`,
  `link ${home}/agents/change-judge.md ${repo}/.cursor/agents/change-judge.md`,
]);
// Local plugins allowed: the plugin clone instead.
const allowed = withCursor({localPlugins: true});
assert.deepEqual(runs(plan(['--cursor'], allowed)), [
  `git clone --quiet ${repo} ${pluginDir}`,
]);
assert.deepEqual(edits(plan(['--cursor'], allowed)), []);
assert.match(
  texts(plan(['--cursor', '--cursor-mode', 'plugin'], fakeEnv())),
  /admin blocks local plugins/,
);
assert.match(
  texts(
    plan(
      ['--cursor'],
      withCursor({localPlugins: true, links: links(repo, 'ours')}),
    ),
  ),
  /still link qa-framework/,
);
// GitHub: Claude from owner/repo; Cursor config from a stable clone.
const github = fakeEnv({
  mode: 'package',
  source: 'siarhei-zavadski/qaFramework',
  cloneUrl: 'https://github.com/siarhei-zavadski/qaFramework.git',
  cursor: cursorEnv(copyDir),
});
const fromGithub = plan(['--claude', '--cursor'], github);
assert.deepEqual(runs(fromGithub), [
  'claude plugin install qa-framework --marketplace siarhei-zavadski/qaFramework --scope user -y --json',
  `git clone --quiet https://github.com/siarhei-zavadski/qaFramework.git ${copyDir}`,
]);
assert.equal(edits(fromGithub)[0], `mcp /usr/bin/node ${copyDir}/src/mcp.ts`);
assert.deepEqual(
  runs(plan(['--claude', '--scope', 'project'], github)).map(r =>
    r.split(' ').slice(1, 4).join(' '),
  ),
  ['plugin marketplace add', 'plugin install qa-framework@siarhei-zavadski'],
);
// An insteadOf rewrite turns the clone's origin into ssh://: still ours.
const sshCopy = {
  ...absent(copyDir),
  state: 'clone' as const,
  origin: 'ssh://git@github.com/siarhei-zavadski/qaFramework.git',
};
assert.equal(
  stops(
    plan(['--cursor'], {
      ...github,
      cursor: {...cursorEnv(copyDir), copy: sshCopy},
    }),
  ),
  0,
);
assert.equal(stops(plan(['--claude'], {...github, hasManifests: false})), 1);
assert.equal(stops(plan(['--cursor'], {...github, hasManifests: false})), 1);
assert.equal(stops(plan(['--claude', '--scope', 'project'], fakeEnv())), 1);
const foreign = withClaude(
  [],
  [{name: 'siarhei-zavadski', source: 'github', repo: 'x/y'}],
);
assert.deepEqual(kinds(plan(['--claude'], foreign)), ['stop']);
assert.equal(
  stops(
    plan(
      ['--claude'],
      fakeEnv({claude: {version: '2.1.200', marketplaces: [], plugins: []}}),
    ),
  ),
  1,
);

// Claude: installed is a no-op, disabled gets enabled, uninstall cleans up.
const installed = withClaude([userPlugin]);
assert.deepEqual(runs(plan(['--claude'], installed)), []);
assert.deepEqual(
  runs(plan(['--claude'], withClaude([{...userPlugin, enabled: false}]))),
  ['claude plugin enable qa-framework@siarhei-zavadski --scope user --json'],
);
assert.deepEqual(runs(plan(['uninstall', '--claude'], installed)), [
  'claude plugin uninstall qa-framework@siarhei-zavadski --scope user --json',
  'claude plugin marketplace remove siarhei-zavadski --json',
]);
// Plugin already gone, marketplace left over: still removed.
assert.deepEqual(runs(plan(['uninstall', '--claude'], withClaude([]))), [
  'claude plugin marketplace remove siarhei-zavadski --json',
]);
// Someone else's marketplace of that name is never removed.
assert.deepEqual(
  runs(
    plan(
      ['uninstall', '--claude'],
      withClaude(
        [userPlugin],
        [{name: 'siarhei-zavadski', source: 'github', repo: 'x/y'}],
      ),
    ),
  ),
  ['claude plugin uninstall qa-framework@siarhei-zavadski --scope user --json'],
);
assert.deepEqual(kinds(plan(['uninstall', '--claude'], fakeEnv())), ['skip']);
// Another project's local install: update and uninstall leave it alone.
const elsewhere = {
  ...userPlugin,
  scope: 'local',
  installPath: '/cache/qa-framework',
  projectPath: '/work/other',
};
const copiedUser = {...userPlugin};
assert.deepEqual(
  runs(plan(['update', '--claude'], withClaude([elsewhere, copiedUser]))),
  [
    'claude plugin marketplace update siarhei-zavadski --json',
    'claude plugin update qa-framework@siarhei-zavadski --scope user --json',
  ],
);
assert.deepEqual(
  runs(plan(['uninstall', '--claude'], withClaude([elsewhere, copiedUser]))),
  ['claude plugin uninstall qa-framework@siarhei-zavadski --scope user --json'],
);
const inPlace = {...userPlugin, readFromFolder: repo};
assert.equal(pluginRoot(inPlace), repo);
assert.deepEqual(runs(plan(['update', '--claude'], withClaude([inPlace]))), []);

// Cursor config in place: install skips, uninstall removes only ours.
const ourServer = {command: '/opt/node', args: [`${repo}/src/mcp.ts`]};
const configured = withCursor({
  mcpState: 'ours',
  mcpServer: ourServer,
  links: links(repo, 'ours'),
});
assert.deepEqual(edits(plan(['--cursor'], configured)), []);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], configured)), [
  'mcp-remove',
  `unlink ${home}/skills/qa`,
  `unlink ${home}/agents/change-judge.md`,
]);
// A Node upgrade left a dead command: install and update rewrite it.
const staleNode = withCursor({
  mcpState: 'stale-node',
  mcpServer: {command: '/gone/node', args: [`${repo}/src/mcp.ts`]},
  links: links(repo, 'ours'),
});
assert.deepEqual(edits(plan(['--cursor'], staleNode)), [
  `mcp /usr/bin/node ${repo}/src/mcp.ts`,
]);
assert.deepEqual(edits(plan(['update', '--cursor'], staleNode)), [
  `mcp /usr/bin/node ${repo}/src/mcp.ts`,
]);
// The checkout moved: dangling entries are replaced, then removed on uninstall.
const moved = withCursor({
  mcpState: 'dangling',
  mcpServer: {command: '/opt/node', args: ['/old/qaFramework/src/mcp.ts']},
  links: links(repo, 'dangling'),
});
assert.deepEqual(edits(plan(['--cursor'], moved)), [
  `mcp /usr/bin/node ${repo}/src/mcp.ts`,
  `unlink ${home}/skills/qa`,
  `link ${home}/skills/qa ${repo}/.cursor/skills/qa`,
  `unlink ${home}/agents/change-judge.md`,
  `link ${home}/agents/change-judge.md ${repo}/.cursor/agents/change-judge.md`,
]);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], moved)), [
  'mcp-remove',
  `unlink ${home}/skills/qa`,
  `unlink ${home}/agents/change-judge.md`,
]);
// Installed from another live checkout: install stops naming its --source.
const otherRoot = withCursor({
  mcpState: 'other-root',
  mcpServer: {command: '/opt/node', args: ['/old/qaFramework/src/mcp.ts']},
  mcpOtherRoot: '/old/qaFramework',
  links: links(repo, 'other-root'),
});
assert.equal(stops(plan(['--cursor'], otherRoot)), 1);
assert.match(
  texts(plan(['--cursor'], otherRoot)),
  /--source \/old\/qaFramework/,
);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], otherRoot)), []);
assert.match(
  texts(plan(['uninstall', '--cursor'], otherRoot)),
  /--source \/old\/qaFramework/,
);
// Doctor warns once about the other install instead of failing on its links.
const doctorLines: string[] = [];
const log = console.log;
console.log = (line: string) => doctorLines.push(line);
const otherRootOk = doctor(parseArgs(['doctor', '--cursor']), {
  ...otherRoot,
  cursor: {...otherRoot.cursor, cli: undefined},
});
console.log = log;
assert.ok(otherRootOk, doctorLines.join('\n'));
assert.equal(doctorLines.filter(line => line.includes('--source')).length, 1);
// The Cursor upgrade replaces only links managed by this installation.
const oldSkills = [
  'generating-test-cases',
  'analysing-system-repo',
  'validating-agent-changes',
];
// Exercise detection, migration, MCP handshake and cleanup in an isolated HOME.
if (process.platform !== 'win32') {
  for (const failure of ['init', 'exit', 'worker', 'module', 'reference']) {
    const home = mkdtempSync(join(tmpdir(), 'qa-mcp-failure-'));
    try {
      const source = join(home, 'source');
      for (const path of [
        '.cursor',
        '.claude-plugin',
        '.cursor-plugin',
        'src',
        'fixtures',
        'package.json',
      ])
        cpSync(path, join(source, path), {recursive: true});
      const skills = join(home, '.cursor', 'skills');
      mkdirSync(skills, {recursive: true});
      for (const skill of oldSkills)
        symlinkSync(
          join(source, '.cursor', 'skills', skill),
          join(skills, skill),
        );
      // The server can list tools and a guide even after an initialization
      // error, or it can fail as it exits. Neither permits link cleanup.
      const replies = [
        {
          id: 1,
          ...(failure === 'init'
            ? {error: {code: -32603, message: 'init failed'}}
            : {
                result: {
                  protocolVersion: '2025-06-18',
                  capabilities: {tools: {}},
                  serverInfo: {name: 'qa-framework', version: 'test'},
                },
              }),
        },
        {
          id: 2,
          result: {
            tools: [
              'bva',
              'ep',
              'pairwise',
              'qa_check',
              'qa_workflow',
              'qa_plan',
            ].map(name => ({name})),
          },
        },
        {id: 3, result: {content: [{type: 'text', text: 'qa_check'}]}},
      ]
        .map(response => JSON.stringify({jsonrpc: '2.0', ...response}))
        .join('\n');
      const server = join(source, 'src', 'mcp.ts');
      if (failure === 'module') rmSync(join(source, 'src', 'plan.ts'));
      else if (failure === 'reference')
        rmSync(join(source, '.cursor/skills/qa/references/plan.md'));
      else if (failure === 'worker')
        writeFileSync(
          join(source, 'src', 'plan.ts'),
          'throw new Error("worker fault");',
        );
      else
        writeFileSync(
          server,
          `process.stdin.resume();console.log(${JSON.stringify(replies)});process.exitCode=${failure === 'exit' ? 1 : 0}`,
        );
      const file = join(home, '.cursor', 'mcp.json');
      const original = JSON.stringify({
        mcpServers: {
          'qa-framework': {command: process.execPath, args: [server]},
        },
      });
      writeFileSync(file, original);
      const result = spawnSync(
        process.execPath,
        [entry, 'update', '--cursor', '--source', source, '--yes'],
        {
          env: {HOME: home, USERPROFILE: home, PATH: home},
          encoding: 'utf8',
          timeout: 20000,
        },
      );
      assert.equal(result.status, 1, result.stdout + result.stderr);
      const log = result.stdout + result.stderr;
      if (failure === 'init') assert.match(log, /MCP error on request 1/);
      else if (failure === 'exit')
        assert.match(log, /MCP server exited with 1/);
      else if (failure === 'worker')
        assert.match(log, /qa_check response.*qa_plan response/);
      else {
        assert.match(log, /Incomplete QA installation/);
        assert.ok(!readdirSync(skills).includes('qa'));
      }
      assert.equal(readFileSync(file, 'utf8'), original);
      for (const skill of oldSkills)
        assert.equal(
          readlinkSync(join(skills, skill)),
          join(source, '.cursor', 'skills', skill),
        );
    } finally {
      rmSync(home, {recursive: true, force: true});
    }
  }
  for (const kind of ['foreign-link', 'directory', 'incomplete', 'clean']) {
    const tempHome = mkdtempSync(join(tmpdir(), 'qa-migration-'));
    try {
      let installer = entry;
      if (kind === 'incomplete') {
        const copy = join(tempHome, 'incomplete');
        for (const name of [
          'installer',
          '.claude-plugin',
          '.cursor-plugin',
          'package.json',
          'src',
          'fixtures',
          '.cursor',
        ]) {
          cpSync(name, join(copy, name), {recursive: true});
        }
        writeFileSync(
          join(copy, '.cursor/skills/qa/SKILL.md'),
          'Incomplete entry',
        );
        installer = join(copy, 'installer', 'qa-framework.mjs');
      }
      const cursor = join(tempHome, '.cursor');
      const skills = join(cursor, 'skills');
      mkdirSync(skills, {recursive: true});
      const config = join(cursor, 'mcp.json');
      // An absent MCP entry distinguishes a preflight refusal from a late
      // failure after an incomplete installer has already edited the file.
      const original =
        kind === 'incomplete'
          ? '{"mcpServers":{}}'
          : JSON.stringify({
              mcpServers: {
                'qa-framework': {
                  command: process.execPath,
                  args: [resolve('src/mcp.ts')],
                },
              },
            });
      writeFileSync(config, original);
      const old = oldSkills.map(name => join(skills, name));
      for (const [i, path] of old.entries())
        symlinkSync(resolve('.cursor/skills', oldSkills[i]), path);
      const qa = join(skills, 'qa');
      const foreign = join(tempHome, 'other', '.cursor', 'skills', 'qa');
      if (kind === 'foreign-link') symlinkSync(foreign, qa);
      if (kind === 'directory') {
        mkdirSync(qa);
        writeFileSync(join(qa, 'note'), 'preserve');
      }
      const setup = (command: string, status: number) => {
        const proc = spawnSync(
          process.execPath,
          [
            installer,
            command,
            '--source',
            repo,
            '--cursor',
            '--cursor-mode',
            'config',
            '--yes',
          ],
          {
            env: {HOME: tempHome, USERPROFILE: tempHome, PATH: tempHome},
            encoding: 'utf8',
            timeout: 20000,
          },
        );
        assert.equal(proc.status, status, proc.stdout + proc.stderr);
      };
      if (kind === 'clean') {
        setup('update', 0);
        assert.equal(readFileSync(join(qa, 'SKILL.md'), 'utf8'), native);
        assert.ok(oldSkills.every(name => !readdirSync(skills).includes(name)));
        setup('install', 0);
      } else {
        for (const command of ['install', 'update']) {
          setup(command, 1);
          assert.equal(readFileSync(config, 'utf8'), original);
          if (kind === 'incomplete')
            assert.ok(!readdirSync(skills).includes('qa'));
          for (const [i, path] of old.entries())
            assert.equal(
              readlinkSync(path),
              resolve('.cursor/skills', oldSkills[i]),
            );
        }
      }
      setup('uninstall', 0);
      if (kind === 'foreign-link') assert.equal(readlinkSync(qa), foreign);
      if (kind === 'directory')
        assert.equal(readFileSync(join(qa, 'note'), 'utf8'), 'preserve');
      if (kind === 'clean') assert.ok(!readdirSync(skills).includes('qa'));
    } finally {
      rmSync(tempHome, {recursive: true, force: true});
    }
  }
}

const upgrading = withCursor({
  mcpState: 'ours',
  mcpServer: ourServer,
  links: [links(repo)[0], links(repo, 'ours')[1]],
  extraLinks: oldSkills.map(name => ({
    path: `${home}/skills/${name}`,
    target: `${repo}/.cursor/skills/${name}`,
    state: 'ours',
    otherRoot: undefined,
  })),
});
assert.deepEqual(edits(plan(['update', '--cursor'], upgrading)), [
  `link ${home}/skills/qa ${repo}/.cursor/skills/qa`,
  ...oldSkills.map(name => `unlink ${home}/skills/${name}`),
]);
assert.ok(
  stops(
    plan(['install', '--cursor'], withCursor({links: links(repo, 'foreign')})),
  ) > 0,
);
// Update adds links for new skills and drops links for removed ones.
const grown = withCursor({
  mcpState: 'ours',
  mcpServer: ourServer,
  links: [
    ...links(repo, 'ours'),
    {
      ...links(repo)[0]!,
      path: `${home}/skills/new`,
      target: `${repo}/.cursor/skills/new`,
    },
  ],
  extraLinks: [
    {
      path: `${home}/skills/renamed`,
      target: `${home}/skills/renamed`,
      state: 'dangling',
      otherRoot: undefined,
    },
  ],
});
assert.deepEqual(edits(plan(['update', '--cursor'], grown)), [
  `link ${home}/skills/new ${repo}/.cursor/skills/new`,
  `unlink ${home}/skills/renamed`,
]);
assert.ok(
  edits(plan(['uninstall', '--cursor'], grown)).includes(
    `unlink ${home}/skills/renamed`,
  ),
);
// A foreign clone no longer blocks updating ours.
const foreignPlugin = {
  ...absent(pluginDir),
  state: 'clone' as const,
  origin: '/elsewhere/qaFramework',
};
const oursCopy = {
  ...absent(copyDir),
  state: 'clone' as const,
  origin: 'https://github.com/siarhei-zavadski/qaFramework.git',
};
const mixed = {
  ...github,
  cursor: {...cursorEnv(copyDir), plugin: foreignPlugin, copy: oursCopy},
};
assert.equal(stops(plan(['update', '--cursor'], mixed)), 0);
assert.deepEqual(runs(plan(['update', '--cursor'], mixed)), [
  `git -C ${copyDir} pull --ff-only --quiet`,
]);
const wrongCopy = {
  ...github,
  cursor: {
    ...cursorEnv(copyDir),
    copy: {...foreignPlugin, path: copyDir},
    links: links(copyDir, 'ours'),
  },
};
assert.equal(stops(plan(['update', '--cursor'], wrongCopy)), 1);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], wrongCopy)), []);
const otherServer = withCursor({
  mcpState: 'foreign',
  mcpServer: {command: 'node', args: ['/x/mcp.ts']},
});
assert.equal(stops(plan(['--cursor'], otherServer)), 1);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], otherServer)), []);
assert.equal(stops(plan(['--cursor'], withCursor({mcpComments: true}))), 1);
assert.equal(
  stops(plan(['--cursor'], withCursor({mcpState: 'invalid', mcpError: 'x'}))),
  1,
);
// An unreadable mcp.json doesn't block removing the links.
assert.deepEqual(
  edits(
    plan(
      ['uninstall', '--cursor'],
      withCursor({mcpState: 'invalid', links: links(repo, 'ours')}),
    ),
  ),
  [`unlink ${home}/skills/qa`, `unlink ${home}/agents/change-judge.md`],
);
assert.equal(
  stops(plan(['--cursor'], withCursor({links: links(repo, 'foreign')}))),
  1,
);
assert.deepEqual(kinds(plan(['uninstall', '--cursor'], fakeEnv())), ['skip']);
// A plugin clone: unpublished work is refused, clean is removed.
const clone = {...absent(pluginDir), state: 'clone' as const, origin: repo};
assert.equal(
  stops(
    plan(
      ['uninstall', '--cursor'],
      withCursor({plugin: {...clone, dirty: true}}),
    ),
  ),
  1,
);
assert.deepEqual(
  edits(plan(['uninstall', '--cursor'], withCursor({plugin: clone}))),
  ['remove'],
);
assert.deepEqual(
  parseJsonc('{"a": "x,}//", // note\n "b": [1, 2,], /* c */}'),
  {value: {a: 'x,}//', b: [1, 2]}, comments: true, error: undefined},
);
assert.deepEqual(parseJsonc('﻿{"a": 1,\n}').value, {a: 1});
assert.deepEqual(parseJsonc('  \n').value, {});
assert.match(String(parseJsonc('{"a": 1}}').error), /position 8/);
await assert.rejects(
  choose(parseArgs([]), fakeEnv()),
  /pass --claude, --cursor/,
);
assert.equal(parseResult('').ok, false);
assert.equal(parseResult('warning\nnot json').ok, false);
assert.deepEqual(
  parseResult('x\n{"command":"install","outcome":"ok","message":"Installed"}'),
  {ok: true, message: 'Installed'},
);
assert.equal(
  parseResult('{"command":"install","outcome":"failed","message":"m"}').ok,
  false,
);
assert.throws(() => parseArgs(['--scope', 'team']), /--scope must be one of/);
assert.throws(() => parseArgs(['--nope']), /unknown argument --nope/);
// --source: owner/repo is always GitHub, paths need /, ./ or ~, and
// option-like values are refused.
assert.deepEqual(resolveSource(repo, 'checkout', 'src/x', {}), {
  source: 'src/x',
  cloneUrl: 'https://github.com/src/x.git',
});
assert.equal(
  resolveSource(repo, 'checkout', 'github:a/b', {}).cloneUrl,
  'https://github.com/a/b.git',
);
assert.equal(
  resolveSource(repo, 'checkout', './src', {}).source,
  `${repo}/src`,
);
assert.throws(
  () => resolveSource(repo, 'checkout', './missing', {}),
  /no such/,
);
assert.throws(
  () => resolveSource(repo, 'checkout', '--upload-pack=x', {}),
  /unsafe/,
);
assert.throws(
  () => resolveSource(repo, 'checkout', 'ext::sh', {}),
  /use a path/,
);
assert.match(
  texts(plan(['--cursor'], fakeEnv())),
  /whatever it has checked out is live/,
);

interface ProseUnit {
  start: number;
  text: string;
  paragraph: boolean;
}

/**
 * Returns `<line>: <rule>` for each STE rule in `.cursor/rules/writing-ste.mdc`
 * that the markdown breaks and a regex can see: semicolons, `and/or`,
 * contractions, sentences over 25 words and paragraphs over 6 sentences.
 * ponytail: the sentence split is a heuristic, and approved words, verb forms
 * and the 20-word procedure limit are not checked. Use a dedicated STE checker
 * if the docs need them.
 */
function steProblems(markdown: string): string[] {
  const lines = markdown.split('\n');
  let inFront = lines[0] === '---';
  let inFence = false;
  let inDescription = false;
  const prose = lines.map((line, index) => {
    if (inFront) {
      if (index > 0 && line === '---') inFront = false;
      else if (index > 0) {
        if (/^\S/.test(line)) inDescription = line.startsWith('description:');
        if (inDescription) return line.replace(/^description:\s*>?-?/, '');
      }
      return '';
    }
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return '';
    }
    return inFence || /^\s*\|?\s*:?-{3,}/.test(line) ? '' : line;
  });
  const units: ProseUnit[] = [];
  let current: ProseUnit | undefined;
  prose.forEach((line, index) => {
    const blank = line.trim() === '' || line.startsWith('#');
    const item = /^\s*(?:[-*]|\d+\.)\s/.test(line);
    const tableRow = line.trim().startsWith('|');
    if (blank || item || tableRow) current = undefined;
    if (tableRow) {
      for (const cell of line.replace(/`[^`]*`/g, 'CODE').split('|')) {
        units.push({start: index, text: cell, paragraph: false});
      }
    } else if (!blank) {
      if (current) current.text += ' ' + line;
      else {
        current = {start: index, text: line, paragraph: !item};
        units.push(current);
      }
    }
  });
  const problems: string[] = [];
  for (const unit of units) {
    const line = unit.start + 1;
    const text = unit.text
      .replace(/`[^`]*`/g, 'CODE')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    if (text.includes(';')) problems.push(`${line}: semicolon`);
    if (/\band\/or\b/i.test(text)) problems.push(`${line}: and/or`);
    if (
      /\w(?:n't|'re|'ve|'ll|'m|'d)\b|\b(?:it|that|there|what|here|let)'s\b/i.test(
        text,
      )
    ) {
      problems.push(`${line}: contraction`);
    }
    const sentences = text
      .split(/(?<=[.!?])\s+(?=[A-Z0-9"*])/)
      .filter(sentence => /\w/.test(sentence));
    for (const sentence of sentences) {
      const words = sentence
        .split(/\s+/)
        .filter(word => /[A-Za-z0-9]/.test(word)).length;
      if (words > 25) problems.push(`${line}: sentence of ${words} words`);
    }
    if (unit.paragraph && sentences.length > 6) {
      problems.push(`${line}: paragraph of ${sentences.length} sentences`);
    }
  }
  return problems;
}

assert.deepEqual(steProblems("Don't use and/or; use one.\n"), [
  '1: semicolon',
  '1: and/or',
  '1: contraction',
]);
// exclude: no positive row holds an excluded combination and its tuples are not
// required, a rule whose first row is excluded gets another row, a table
// without a catch-all needs no rule for an excluded combination, and an
// excluded negative base row is refused.
function excludeSpec(exclude: unknown, rules?: unknown) {
  return parseSpec({
    fields: [
      {name: 'state', type: 'enum', invalid: [], values: ['open', 'closed']},
      {name: 'amount', type: 'enum', values: ['under', 'over']},
      {name: 'event', type: 'enum', invalid: [], values: ['fill', 'cancel']},
    ],
    exclude,
    ...(rules ? {rules} : {}),
  });
}
const closedOver = excludeSpec(
  [{state: 'closed', amount: 'over'}],
  [
    {when: {amount: 'over'}, expected: 'rejected'},
    {when: {}, expected: 'ok'},
  ],
);
const closedOverCases = generateCases(valuesOf(closedOver), closedOver);
const closedOverRows = closedOverCases.filter(c => c.valid).map(c => c.input);
assert.ok(
  closedOverRows.every(r => !(r.state === 'closed' && r.amount === 'over')),
);
const closedOverReport = report(
  validDomains(valuesOf(closedOver)),
  closedOverRows,
  2,
  row => row.state === 'closed' && row.amount === 'over',
);
assert.equal(closedOverReport.excludedTuples, 1);
assert.deepEqual(closedOverReport.uncovered, []);
assert.deepEqual(uncoveredRules(closedOver, closedOverRows), []);
const openOver = excludeSpec(
  [{state: 'open', amount: 'over'}],
  [
    {when: {amount: 'over'}, expected: 'rejected'},
    {when: {}, expected: 'ok'},
  ],
);
assert.ok(
  rowsForRules(openOver, validDomains(valuesOf(openOver)), []).every(
    r => r.amount !== 'over' || r.state === 'closed',
  ),
);
const threeWay = excludeSpec([{state: 'open', amount: 'over', event: 'fill'}]);
const threeWayRows = generateCases(valuesOf(threeWay), threeWay)
  .filter(c => c.valid)
  .map(c => c.input);
assert.ok(
  threeWayRows.every(
    r => !(r.state === 'open' && r.amount === 'over' && r.event === 'fill'),
  ),
);
assert.deepEqual(
  report(validDomains(valuesOf(threeWay)), threeWayRows, 2).uncovered,
  [],
);
excludeSpec(
  [{state: 'closed', amount: 'over'}],
  [
    {when: {state: 'open'}, expected: 'ok'},
    {when: {state: 'closed', amount: 'under'}, expected: 'late'},
  ],
);
assert.throws(
  () =>
    excludeSpec(undefined, [
      {when: {state: 'open'}, expected: 'ok'},
      {when: {state: 'closed', amount: 'under'}, expected: 'late'},
    ]),
  /no rule matches state=closed, amount=over/,
);
assert.throws(
  () => excludeSpec([{state: 'closed'}]),
  /exclude 1: name 2 or more fields/,
);
assert.throws(
  () => excludeSpec([{state: 'shut', amount: 'over'}]),
  /exclude 1: state=shut is not a valid partition/,
);
const baseExcluded = excludeSpec([{state: 'open', amount: 'under'}]);
assert.throws(
  () => generateCases(valuesOf(baseExcluded), baseExcluded),
  /negative base row .* is excluded/,
);
assert.throws(() => excludeSpec(['closed']), /exclude 1: must be an object/);
const ruleExcluded = excludeSpec(
  [{state: 'closed', amount: 'over'}],
  [
    {when: {state: 'closed', amount: 'over'}, expected: 'late'},
    {when: {}, expected: 'ok'},
  ],
);
assert.throws(
  () => rowsForRules(ruleExcluded, validDomains(valuesOf(ruleExcluded)), []),
  /rule 1 \(late\) can never match: earlier rules or excludes cover it/,
);

// A tuple that no row outside the excludes can hold is excluded too: two
// excludes together, an exclude on a field with one partition, or an exclude
// over more fields than the strength. Generation then covers the rest, and
// --verify warns on an excluded row and gives it no credit.
const excludeDir = mkdtempSync(join(tmpdir(), 'qaf-exclude-'));
function excludeRun(
  fields: Record<string, string[]>,
  exclude: unknown,
  ...args: string[]
) {
  const file = join(excludeDir, 'spec.json');
  writeFileSync(
    file,
    JSON.stringify({
      fields: Object.entries(fields).map(([name, values]) => ({
        name,
        type: 'enum',
        invalid: [],
        values,
      })),
      exclude,
    }),
  );
  return cli('pairwise', '--spec', file, '--debug', ...args);
}
const fourFields = {
  A: ['a0', 'a1'],
  B: ['b0', 'b1'],
  C: ['c0', 'c1'],
  D: ['d0', 'd1'],
};
const onePartition = {A: ['a0', 'a1'], B: ['b0'], C: ['c0', 'c1']};
const impossible: [Record<string, string[]>, unknown, number][] = [
  [
    fourFields,
    [
      {A: 'a0', B: 'b0', C: ['c0', 'c1']},
      {A: 'a0', B: 'b1', C: 'c0'},
    ],
    2,
  ],
  [
    fourFields,
    [
      {A: 'a0', C: 'c0'},
      {B: 'b0', C: 'c1'},
    ],
    3,
  ],
  [onePartition, [{A: 'a0', B: 'b0'}], 3],
];
for (const [fields, exclude, excludedTuples] of impossible) {
  const result = excludeRun(fields, exclude);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /uncovered: none/);
  assert.match(
    result.stderr,
    new RegExp(`excluded tuples: ${excludedTuples}\n`),
  );
}
const excludedSuite = join(excludeDir, 'suite.json');
writeFileSync(
  excludedSuite,
  JSON.stringify([
    {A: 'a0', B: 'b0', C: 'c0'},
    {A: 'a1', B: 'b0', C: 'c1'},
  ]),
);
const excludedVerify = excludeRun(
  onePartition,
  [{A: 'a0', B: 'b0'}],
  '--verify',
  excludedSuite,
);
assert.equal(excludedVerify.status, 1);
assert.match(
  excludedVerify.stderr,
  /warning: \{"A":"a0","B":"b0","C":"c0"\} is excluded/,
);
assert.match(excludedVerify.stderr, /B="b0" & C="c0"/);
rmSync(excludeDir, {recursive: true});

// The adapter examples in fixtures/ run with --adapter, change no spec value,
// and their expected outcomes match the requirement in each adapter's header.
const fixtureDir = mkdtempSync(join(tmpdir(), 'qaf-fixtures-'));
function fixtureCases(name: string) {
  const out = join(fixtureDir, `${name}.json`);
  const result = cli(
    'pairwise',
    '--spec',
    `fixtures/${name}.spec.json`,
    '--adapter',
    `fixtures/${name}.adapter.mjs`,
    '--out',
    out,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /toInput changes/);
  return JSON.parse(
    readFileSync(out.replace(/\.json$/, '.system.json'), 'utf8'),
  ).cases;
}
for (const {id, valid, expected, input} of fixtureCases('usage-limit')) {
  const {quota, used} = input;
  const badQuota = !(Number.isInteger(quota) && quota >= 1 && quota <= 1000);
  const badUsed = !(Number.isInteger(used) && used >= 0 && used <= quota);
  if (valid) {
    assert.ok(!badQuota && !badUsed, id);
    const accepted = used / quota <= 0.8;
    assert.equal(expected, accepted ? 'accepted' : 'rejected:over-limit', id);
  } else {
    assert.ok(badQuota !== badUsed || (badQuota && used === 0), id);
  }
}
function breaker(events: string[]) {
  let state = 'CLOSED';
  let fails = 0;
  for (const event of events) {
    if (!['fail', 'success', 'reset'].includes(event)) {
      return 'error:unknown-event';
    }
    if (event === 'reset') {
      if (state !== 'OPEN') return 'error:transition';
      state = 'HALF_OPEN';
    } else if (state === 'OPEN') return 'error:open';
    else if (event === 'success') [state, fails] = ['CLOSED', 0];
    else if (state === 'HALF_OPEN' || ++fails === 3) state = 'OPEN';
  }
  return state === 'CLOSED' ? `CLOSED/${fails}` : state;
}
for (const {id, expected, input} of fixtureCases('circuit-breaker')) {
  assert.equal(expected, breaker(input.events), id);
}
rmSync(fixtureDir, {recursive: true});

const steFiles = [
  'README.md',
  'AGENTS.md',
  'evals/qa.md',
  ...readdirSync('.cursor/skills')
    .filter(skill => !skill.startsWith('.'))
    .map(skill => `.cursor/skills/${skill}/SKILL.md`),
  ...refFiles.map(file => `${qaRoot}/references/${file}`),
  ...agentFiles,
  ...readdirSync('.cursor/rules')
    .filter(file => file.endsWith('.mdc'))
    .map(file => `.cursor/rules/${file}`),
];
assert.deepEqual(
  steFiles.flatMap(file =>
    steProblems(readFileSync(file, 'utf8')).map(
      problem => `${file}:${problem}`,
    ),
  ),
  [],
);

console.log(
  `all checks passed (exercise: ${generated.length} cases, ` +
    `lower bound ${exercise.lowerBound}; price-calculation: ${priceCases.length} cases)`,
);
