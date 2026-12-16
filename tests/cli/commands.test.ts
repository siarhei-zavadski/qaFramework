/** @fileoverview Command flags and reference suites. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {analyzeBoundaries} from '../../src/bva.ts';
import {report, validDomains, type Case} from '../../src/pairwise.ts';
import {load, valuesOf, cli} from '../helpers.ts';

const cliEnum = cli('ep', '--name', 'n', '--values', '1,007,true');
assert.deepEqual(
  JSON.parse(cliEnum.stdout)
    .fields.n.slice(0, 3)
    .map((i: {value: unknown}) => i.value),
  [1, '007', true],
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
