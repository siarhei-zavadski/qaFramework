/** @fileoverview Command flags and reference suites. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {analyzeBoundaries} from '../../src/bva.ts';
import {analyzePartitions} from '../../src/ep.ts';
import {report, validDomains, type Case} from '../../src/pairwise.ts';
import {parseSpec} from '../../src/spec.ts';
import {load, valuesOf, cli, tempDir} from '../helpers.ts';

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

test('report the effective strength when the model has fewer fields', () => {
  const result = cli(
    'pairwise',
    '--name',
    'tier',
    '--values',
    'free,pro',
    '--strength',
    '3',
    '--debug',
  );
  assert.equal(result.status, 0, result.stderr);
  const suite = JSON.parse(result.stdout);
  assert.equal(suite.strength, 1);
  assert.equal(suite.technique, '1-wise');
  assert.equal(suite.requestedStrength, 3);
  assert.match(result.stderr, /1-tuples covered: 2\/2/);
});

test('check EP and BVA against the current spec before merging', () => {
  const dir = tempDir('qaf-samples-');
  const spec = join(dir, 'spec.json');
  const ep = join(dir, 'ep.json');
  const bva = join(dir, 'bva.json');
  const out = join(dir, 'cases.json');
  const args = ['--spec', spec, '--ep', ep, '--bva', bva];
  const field = {name: 'qty', type: 'number', invalid: []};
  const old = parseSpec({fields: [{...field, min: 0, max: 10}]});
  writeFileSync(spec, JSON.stringify({fields: [{...field, min: 10, max: 25}]}));
  writeFileSync(ep, JSON.stringify(analyzePartitions(old)));
  writeFileSync(bva, JSON.stringify(analyzeBoundaries(old)));
  const stale = cli('pairwise', ...args, '--out', out);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /qty: 5 .*valid .*below/);
  assert.equal(existsSync(out), false);

  const current = load(spec);
  const samples = analyzePartitions(current);
  const representative = samples.fields.qty.find(item => item.valid);
  assert.ok(representative);
  representative.value = 15;
  writeFileSync(ep, JSON.stringify(samples));
  const edges = analyzeBoundaries(current);
  writeFileSync(bva, JSON.stringify(edges));
  const generated = cli('pairwise', ...args, '--out', out);
  assert.equal(generated.status, 0, generated.stderr);
  assert.match(readFileSync(out, 'utf8'), /"qty": 15/);
  const checked = cli('pairwise', ...args, '--verify', out);
  assert.equal(checked.status, 0, checked.stderr);

  // An earlier EP item with this value would hide a bad BVA label.
  edges.fields.qty.push({...representative, partition: 'below'});
  writeFileSync(bva, JSON.stringify(edges));
  const wrongLabel = cli('pairwise', ...args, '--verify', out);
  assert.equal(wrongLabel.status, 1);
  assert.match(wrongLabel.stderr, /qty: 15 .*below .*valid/);
  edges.fields.qty.pop();
  edges.fields.qty[0].valid = true;
  writeFileSync(bva, JSON.stringify(edges));
  const wrongFlag = cli('pairwise', ...args);
  assert.equal(wrongFlag.status, 1);
  assert.match(wrongFlag.stderr, /qty: 9 .*valid=true.*valid=false/);
});

test('a failed primary write preserves the previous adapter output', () => {
  const dir = tempDir('qaf-output-');
  const out = join(dir, 'batch.json');
  const system = join(dir, 'batch.system.json');
  mkdirSync(out);
  writeFileSync(system, 'previous');
  const result = cli('pairwise', '--spec', exerciseSpec, '--out', out);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /regular output file/);
  assert.equal(readFileSync(system, 'utf8'), 'previous');
});

test('a directory in the adapter position leaves the primary file intact', () => {
  const dir = tempDir('qaf-directory-');
  const out = join(dir, 'batch.json');
  writeFileSync(out, 'previous');
  mkdirSync(join(dir, 'batch.system.json'));
  const result = cli('pairwise', '--spec', exerciseSpec, '--out', out);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /regular output file/);
  assert.equal(readFileSync(out, 'utf8'), 'previous');
});

test('the primary file cannot link to the adapter output', t => {
  const dir = tempDir('qaf-link-');
  const out = join(dir, 'batch.json');
  const system = join(dir, 'batch.system.json');
  writeFileSync(system, 'previous');
  try {
    symlinkSync(system, out);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EPERM')
      return t.skip('Cannot create a symlink');
    throw error;
  }
  const result = cli('pairwise', '--spec', exerciseSpec, '--out', out);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /regular output file/);
  assert.equal(readFileSync(system, 'utf8'), 'previous');
});

test('an empty verify path never switches to generation', () => {
  const out = join(tempDir('qaf-empty-verify-'), 'out.json');
  const result = cli(
    'pairwise',
    '--spec',
    exerciseSpec,
    '--verify=',
    '--out',
    out,
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--verify needs a file/);
  assert.equal(existsSync(out), false);
});
