/** @fileoverview Distinguish complete, partial and invalid suite rows. */
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {cli, tempDir} from '../helpers.ts';

const dir = tempDir('qaf-verify-');
function verify(spec: object, rows: object) {
  const model = join(dir, 'spec.json');
  const suite = join(dir, 'suite.json');
  writeFileSync(model, JSON.stringify(spec));
  writeFileSync(suite, JSON.stringify(rows));
  return cli('pairwise', '--spec', model, '--verify', suite);
}

const valid = {plan: 'free', country: 'DE', currency: 'EUR'};
const model = {
  fields: Object.entries(valid).map(([name, value]) => ({
    name,
    type: 'enum',
    values: [value],
    invalid: ['?'],
  })),
  rules: [{when: {plan: 'free'}, expected: 'basic'}],
};

test('only the fully valid row covers the three pairs and the rule', () => {
  const invalid = Object.keys(valid).map(name => ({...valid, [name]: '?'}));
  const rows = [valid, ...invalid];
  // Exhaust all nonempty subsets. Each negative alone has one valid pair.
  for (let mask = 1; mask < 16; mask++) {
    const subset = rows.filter((_, i) => mask & (1 << i));
    const result = verify(model, subset);
    const covered = mask & 1;
    assert.equal(result.status, 1 - covered, result.stderr);
    assert.ok(result.stderr.includes(`tuples covered: ${3 * covered}/3`));
    assert.ok(result.stderr.includes(`rules covered: ${covered}/1`));
  }
  const tagged = verify(model, {
    cases: invalid.map(input => ({input, valid: true})),
  });
  assert.match(tagged.stderr, /positive cases: 0/);
});

test('wildcards give only known pairs, while missing fields invalidate a row', () => {
  const result = verify(model, [
    {plan: 'free', country: 'DE'},
    {...valid, country: '-'},
    {...valid, country: '-'},
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /tuples covered: 1\/3/);
  assert.match(result.stderr, /partial cases: 2/);
  assert.match(result.stderr, /new tuples per case: 1 0/);
  assert.match(result.stderr, /rules covered: 0\/1/);
  const dash = verify(
    {
      fields: [{name: 'op', type: 'enum', values: ['-']}],
      rules: [{expected: 'subtract'}],
    },
    [{op: '-'}],
  );
  assert.equal(dash.status, 0, dash.stderr);
  assert.match(dash.stderr, /rules covered: 1\/1/);
});

test('a wildcard row must have at least one legal completion', () => {
  const result = verify(
    {
      fields: ['a', 'b', 'c', 'd'].map(name => ({
        name,
        type: 'enum',
        values: ['0', '1'],
        invalid: [],
      })),
      exclude: [
        {a: '0', b: '0', d: '0'},
        {b: '0', c: '0', d: '1'},
      ],
    },
    [{a: '0', b: '0', c: '0', d: '-'}],
  );
  assert.match(result.stderr, /is excluded/);
  assert.match(result.stderr, /tuples covered: 0\/24/);
});

test('non-sample values keep their partitions for exclusions and first-match rules', () => {
  const result = verify(
    {
      fields: [
        {
          name: 'x',
          type: 'number',
          partitions: [
            {label: 'low', min: 1, max: 10},
            {label: 'high', min: 11, max: 20},
          ],
        },
        {name: 'y', type: 'enum', values: ['a', 'b']},
        {name: 'z', type: 'enum', values: ['c']},
      ],
      exclude: [{x: 'high', y: 'a'}],
      rules: [{when: {x: 'low'}, expected: 'low'}, {expected: 'other'}],
    },
    [
      {x: 13, y: 'a', z: 'c'},
      {x: 3, y: 'a', z: 'c', extra: true},
    ],
  );
  assert.match(result.stderr, /is excluded/);
  assert.match(result.stderr, /positive cases: 1/);
  assert.match(result.stderr, /tuples covered: 1\//);
  assert.match(result.stderr, /rules covered: 1\/2/);
  assert.match(result.stderr, /rule 2 \(other\)/);
});

test('an empty feasible space cannot prove complete coverage', () => {
  const result = verify(
    {
      fields: ['a', 'b'].map(name => ({
        name,
        type: 'enum',
        values: ['x'],
        invalid: [],
      })),
      exclude: [{a: 'x', b: 'x'}],
    },
    [],
  );
  assert.match(result.stderr, /No positive case/);
  assert.equal(result.status, 1);
});
