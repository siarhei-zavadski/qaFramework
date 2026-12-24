/** @fileoverview Command flags and reference suites. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {join, sep} from 'node:path';
import {test} from 'node:test';
import {analyzeBoundaries} from '../../src/bva.ts';
import {analyzePartitions} from '../../src/ep.ts';
import {report, validDomains, type Case} from '../../src/pairwise.ts';
import {loadSpec, parseSpec} from '../../src/spec.ts';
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

test('a spec file excludes all single-field options', () => {
  for (const key of [
    'name',
    'type',
    'min',
    'max',
    'step',
    'values',
    'invalid',
  ]) {
    assert.throws(
      () => loadSpec({spec: exerciseSpec, [key]: ''}),
      /--spec does not take/,
    );
  }
  for (const command of ['ep', 'bva', 'pairwise']) {
    const result = cli(
      command,
      '--spec',
      exerciseSpec,
      '--name',
      'n',
      '--values',
      'a,b',
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--spec does not take --name/);
  }
});

for (const alias of ['same file', 'hard link', 'symbolic link']) {
  test(`technique outputs preserve a spec reached via the ${alias}`, t => {
    const dir = tempDir('qaf-alias-');
    const spec = join(dir, 'spec.json');
    const out = alias === 'same file' ? spec : join(dir, 'out.json');
    const bytes = readFileSync(exerciseSpec);
    writeFileSync(spec, bytes);
    if (alias === 'hard link') linkSync(spec, out);
    if (alias === 'symbolic link') {
      try {
        symlinkSync(spec, out);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EPERM')
          return t.skip('Cannot create a symlink');
        throw error;
      }
    }
    const names = readdirSync(dir).sort();
    for (const command of ['ep', 'bva', 'pairwise']) {
      const result = cli(command, '--spec', spec, '--out', out);
      assert.equal(result.status, 1, command);
      assert.match(result.stderr, /replace an input file|regular output file/);
      assert.deepEqual(readFileSync(spec), bytes);
      assert.deepEqual(readFileSync(out), bytes);
      assert.deepEqual(readdirSync(dir).sort(), names);
    }
  });
}

test('both outputs protect the resolved adapter before it runs', () => {
  const dir = tempDir('qaf-adapter-source-');
  const adapter = join(dir, 'adapter.mjs');
  const source = 'throw new Error("adapter ran");';
  writeFileSync(adapter, source);
  const alias = [dir, 'missing', '..', 'adapter.mjs'].join(sep);
  for (const name of ['primary', 'companion']) {
    const out = join(dir, name + '.json');
    const target = name === 'primary' ? out : join(dir, name + '.system.json');
    linkSync(adapter, target);
    const names = readdirSync(dir).sort();
    const result = cli(
      'pairwise',
      '--spec',
      exerciseSpec,
      '--adapter',
      alias,
      '--out',
      out,
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /replace an input file/);
    assert.equal(readFileSync(adapter, 'utf8'), source);
    assert.equal(readFileSync(target, 'utf8'), source);
    assert.deepEqual(readdirSync(dir).sort(), names);
  }
});

test('an unrelated primary cannot claim or remove another suite’s companion', () => {
  const dir = tempDir('qaf-ownership-');
  const adapter = join(dir, 'adapter.mjs');
  const out = join(dir, 'batch.json');
  const companion = join(dir, 'batch.system.json');
  writeFileSync(adapter, 'export const toInput = row => ({wrapped: row});');
  const first = cli(
    'pairwise',
    '--spec',
    exerciseSpec,
    '--adapter',
    adapter,
    '--out',
    out,
  );
  assert.equal(first.status, 0, first.stderr);
  const suite = readFileSync(out);
  const adapted = readFileSync(companion);
  const orphan = join(dir, 'other.system.json');
  writeFileSync(orphan, 'unrelated');
  const names = readdirSync(dir).sort();
  for (const other of ['batch', 'batch.system.json', 'other.json']) {
    const result = cli(
      'pairwise',
      '--name',
      'n',
      '--values',
      'new',
      '--out',
      join(dir, other),
    );
    assert.equal(result.status, 1, other);
    assert.deepEqual(readFileSync(out), suite);
    assert.deepEqual(readFileSync(companion), adapted);
    assert.equal(readFileSync(orphan, 'utf8'), 'unrelated');
    assert.deepEqual(readdirSync(dir).sort(), names);
  }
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

test('both output names must identify distinct files', () => {
  const dir = tempDir('qaf-same-output-');
  const out = join(dir, 'batch.json');
  const system = join(dir, 'batch.system.json');
  writeFileSync(out, 'previous');
  linkSync(out, system);
  const result = cli('pairwise', '--spec', exerciseSpec, '--out', out);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /distinct output files/);
  assert.equal(readFileSync(out, 'utf8'), 'previous');
  assert.equal(readFileSync(system, 'utf8'), 'previous');
});

test('neither output can replace an input, even during stale file cleanup', () => {
  for (const name of ['batch.json', 'batch.system.json']) {
    const dir = tempDir('qaf-overlap-');
    const spec = join(dir, name);
    const original = readFileSync(exerciseSpec, 'utf8');
    writeFileSync(spec, original);
    const result = cli(
      'pairwise',
      '--spec',
      spec,
      '--out',
      join(dir, 'batch.json'),
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /replace an input file/);
    assert.deepEqual(readdirSync(dir), [name]);
    assert.equal(readFileSync(spec, 'utf8'), original);
  }
});

test('a failed write or rename preserves the pair with or without an adapter', () => {
  const dir = tempDir('qaf-rollback-');
  const out = join(dir, 'batch.json');
  const system = join(dir, 'batch.system.json');
  const adapter = join(dir, 'adapter.mjs');
  const fault = join(dir, 'fault.cjs');
  writeFileSync(adapter, 'export const toInput = row => ({wrapped: row});');
  writeFileSync(out, 'old suite');
  // Inject a short write or a final rename failure only in the child process.
  writeFileSync(
    fault,
    `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    fs.writeFileSync = (path, data, ...args) => {
      if (process.env.FAIL_WRITE && String(data).includes('"wrapped"')) {
        write(path, '{');
        throw new Error('injected write failure');
      }
      return write(path, data, ...args);
    };
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (process.env.FAIL_RESTORE && from.endsWith('previous'))
        throw new Error('injected restore failure');
      if (to === ${JSON.stringify(out)}) {
        const sibling = ${JSON.stringify(system)};
        if (process.argv.includes('--adapter')) {
          require('node:assert').match(fs.readFileSync(sibling, 'utf8'), /"wrapped"/);
        } else {
          require('node:assert').ok(!fs.existsSync(sibling));
        }
        throw new Error('injected rename failure');
      }
      return rename(from, to);
    };
    require('node:module').syncBuiltinESMExports();
  `,
  );
  for (const [useAdapter, hadSystem, failWrite, failRestore] of [
    [true, false, false],
    [true, true, true],
    [true, true, false],
    [false, true, false],
    [true, true, false, true],
  ]) {
    if (hadSystem) writeFileSync(system, 'old adapter');
    const before = readdirSync(dir).sort();
    const result = spawnSync(
      process.execPath,
      [
        '--require',
        fault,
        'src/pairwise.ts',
        '--spec',
        exerciseSpec,
        '--out',
        out,
        ...(useAdapter ? ['--adapter', adapter] : []),
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          FAIL_WRITE: failWrite ? '1' : '',
          FAIL_RESTORE: failRestore ? '1' : '',
        },
      },
    );
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      failWrite ? /injected write failure/ : /injected rename failure/,
    );
    assert.equal(readFileSync(out, 'utf8'), 'old suite');
    if (failRestore) {
      assert.match(result.stderr, /injected restore failure/);
      const backup = /Backup retained at (.*previous)/.exec(result.stderr);
      assert.ok(backup);
      assert.equal(readFileSync(backup[1], 'utf8'), 'old adapter');
      continue;
    }
    if (hadSystem) assert.equal(readFileSync(system, 'utf8'), 'old adapter');
    assert.deepEqual(readdirSync(dir).sort(), before);
  }
});

test('empty paths or rounded strength never trigger a replacement', () => {
  const dir = tempDir('qaf-empty-flags-');
  const out = join(dir, 'out.json');
  const sibling = join(dir, 'out.system.json');
  writeFileSync(sibling, 'old adapter');
  for (const flag of [
    '--verify=',
    '--adapter=',
    '--spec=',
    '--out=',
    '--strength=2.0000000000000001',
  ]) {
    const args = ['--name', 'f', '--values', 'a,b', flag];
    if (flag !== '--out=') args.push('--out', out);
    const result = cli('pairwise', ...args);
    assert.equal(result.status, 1, flag);
    if (flag.endsWith('=')) assert.match(result.stderr, /needs a file/);
    assert.equal(existsSync(out), false);
    assert.equal(readFileSync(sibling, 'utf8'), 'old adapter');
  }
});
