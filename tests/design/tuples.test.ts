/** @fileoverview Covering arrays and single faults. */

import assert from 'node:assert/strict';
import {coveringRows, generateCases, report} from '../../src/pairwise.ts';
import {load, valuesOf} from '../helpers.ts';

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

// A forbidden pair cannot cover either singleton, even in a partial row.
const binary = {a: [0, 1], b: [0, 1]};
const blockedRows = [
  {a: 0, b: 0},
  {a: 1, b: 1},
];
const blockedReport = report(
  binary,
  blockedRows,
  1,
  row => row.a === 1 && row.b === 1,
);
assert.deepEqual(blockedReport.newTuplesPerCase, [2, 0]);
assert.deepEqual(blockedReport.uncovered, ['a=1', 'b=1']);
assert.equal(blockedReport.totalTuples, 4);
assert.equal(blockedReport.excludedTuples, 0);
const partialReport = report(
  {...binary, c: [0]},
  [...blockedRows, {a: 1, c: 0}],
  1,
  row => row.a === 1 && row.b === 1,
);
assert.deepEqual(partialReport.newTuplesPerCase, [2, 0, 2]);
assert.deepEqual(partialReport.uncovered, ['b=1']);

// Names containing tuple separators must not turn two pairs into one witness.
const separators = {x: [0], 'x=0 & y': [0], 'y=0 & z': [0], z: [0]};
const pairs = report(separators, [], 2);
assert.equal(new Set(pairs.uncovered).size, 6);
assert.ok(pairs.uncovered.includes('"y=0 & z"=0 & x=0'));
assert.ok(pairs.uncovered.includes('"x=0 & y"=0 & z=0'));
const firstPair = '"x=0 & y"=0 & x=0';
const bounded = report(separators, [], 2, undefined, firstPair.length + 1);
assert.deepEqual(bounded.uncovered, [firstPair]);
assert.equal(bounded.uncoveredCount, 6);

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
const signedReport = report(zeros, signedRows, 1, skipPositiveZero);
assert.equal(signedReport.totalTuples, 1);
assert.equal(signedReport.excludedTuples, 0);
assert.deepEqual(report(repeated, repeatedRows, 2).uncovered, []);

// Duplicate occurrences count once, including when all copies are excluded.
const duplicates = {x: [1, 1], y: [0, 1]};
assert.equal(report(duplicates, [], 2).excludedTuples, 0);
assert.equal(report(duplicates, [], 2, row => row.y === 0).excludedTuples, 1);
assert.equal(report(duplicates, [], 2, () => true).excludedTuples, 2);

// Keep a prefix of whole lines and count all missing tuples across groups.
const firstLine = 'a="1" & z=false';
for (const budget of [0, firstLine.length, firstLine.length + 1]) {
  const limited = report(mixedDomains, partialRows, 2, undefined, budget);
  assert.equal(limited.uncoveredCount, 3);
  const expected = budget > firstLine.length ? [firstLine] : [];
  assert.deepEqual(limited.uncovered, expected);
}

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

const emptyField = {a: [1], b: []};
assert.throws(() => coveringRows(emptyField, 1), /b: no valid values/);
assert.throws(() => report(emptyField, [], 2), /b: no valid values/);
assert.deepEqual(
  report({a: [1]}, [{a: 1}, {a: 1}, {}], 1).newTuplesPerCase,
  [1, 0, 0],
);
