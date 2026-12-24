/** @fileoverview Excluded combinations in generation and verification. */

import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {
  excludedBy,
  generateCases,
  report,
  validDomains,
} from '../../src/pairwise.ts';
import {rowsForRules, uncoveredRules} from '../../src/rules.ts';
import {parseSpec} from '../../src/spec.ts';
import {valuesOf, cli, tempDir} from '../helpers.ts';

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
const excludeDir = tempDir('qaf-exclude-');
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

const allAmounts = excludeSpec([{state: 'closed', amount: ['under', 'over']}]);
for (const reverse of [false, true]) {
  const blocked = excludedBy(allAmounts, validDomains(valuesOf(allAmounts)));
  assert.ok(blocked);
  const partial = {state: 'closed'};
  const unknown = {...partial, amount: '?'};
  if (reverse) assert.equal(blocked(partial), true);
  assert.equal(blocked(unknown), false);
  assert.equal(blocked(partial), true);
}
