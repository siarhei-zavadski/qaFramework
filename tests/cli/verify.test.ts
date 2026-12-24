/** @fileoverview Distinguish complete, partial and invalid suite rows. */
import assert from 'node:assert/strict';
import {existsSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {analyzeBoundaries} from '../../src/bva.ts';
import {analyzePartitions} from '../../src/ep.ts';
import {loadSpec, parseSpec} from '../../src/spec.ts';
import {cli, tempDir} from '../helpers.ts';

const dir = tempDir('qaf-verify-');
function verify(spec: object, rows: object) {
  const model = join(dir, 'spec.json');
  const suite = join(dir, 'suite.json');
  writeFileSync(model, JSON.stringify(spec));
  writeFileSync(suite, JSON.stringify(rows));
  return cli('pairwise', '--spec', model, '--verify', suite);
}

test('an empty cell in --values counts toward coverage', () => {
  const suite = join(dir, 'empty-cell.json');
  writeFileSync(suite, JSON.stringify([{x: 'a'}, {x: 'b'}]));
  const result = cli(
    'pairwise',
    '--name',
    'x',
    '--values=a,,b',
    '--verify',
    suite,
  );
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /1-tuples covered: 2\/3/);
});

test('CLI lists preserve empty cells and nonnumeric strings in either flag', () => {
  const field = {name: 'x', type: 'enum'};
  for (const cells of [
    ['', 'a'],
    ['a', ''],
    ['NaN', '', 'Infinity', '-Infinity'],
  ]) {
    const list = cells.join(',');
    assert.deepEqual(
      loadSpec({name: 'x', values: list, invalid: ''}),
      parseSpec({fields: [{...field, values: cells, invalid: []}]}),
    );
    assert.deepEqual(
      loadSpec({name: 'x', values: 'b', invalid: list}),
      parseSpec({fields: [{...field, values: ['b'], invalid: cells}]}),
    );
  }
  assert.throws(() => loadSpec({name: 'x', values: ''}), /non-empty array/);
});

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

test('verification ignores structured extras and validates declared cells', () => {
  const row = {...valid, claimIds: ['C1'], expected: {code: 200}};
  for (const suite of [[row], {cases: [{input: row, valid: true}]}]) {
    const result = verify(model, suite);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /tuples covered: 3\/3/);
    assert.match(result.stderr, /rules covered: 1\/1/);
  }
  const bad = verify(model, [valid, {...row, plan: ['free']}]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /expected an array of rows/);
});

test('verification rejects --out even for a complete suite', () => {
  const suite = join(dir, 'complete.json');
  const out = join(dir, 'report.json');
  writeFileSync(suite, '[{"x":"a"}]');
  const result = cli(
    'pairwise',
    '--name',
    'x',
    '--values',
    'a',
    '--verify',
    suite,
    '--out',
    out,
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--verify does not take --out/);
  assert.equal(existsSync(out), false);
});

test('each technique flag requires its own samples before merging', () => {
  const path = join(dir, 'qty.json');
  const ep = join(dir, 'partitions.json');
  const bva = join(dir, 'edges.json');
  const suite = join(dir, 'middle.json');
  const spec = {
    fields: [{name: 'x', type: 'number', min: 0, max: 10, invalid: []}],
  };
  writeFileSync(path, JSON.stringify(spec));
  const parsed = parseSpec(spec);
  const samples = analyzePartitions(parsed);
  const middle = samples.fields.x.find(item => item.valid);
  assert.ok(middle);
  middle.value = 4;
  writeFileSync(ep, JSON.stringify(samples));
  writeFileSync(bva, JSON.stringify(analyzeBoundaries(parsed)));
  writeFileSync(suite, '[{"x":4}]');
  const args = ['--spec', path, '--verify', suite];
  for (const flags of [
    ['--ep', ep, '--bva', ep],
    ['--ep', bva, '--bva', bva],
    ['--ep', bva, '--bva', ep],
    ['--bva', ep],
    ['--ep', bva],
  ]) {
    const bad = cli('pairwise', ...args, ...flags);
    assert.equal(bad.status, 1, bad.stderr);
    assert.match(bad.stderr, /has technique .*expected/);
    assert.doesNotMatch(bad.stderr, /tuples covered/);
  }
  const both = cli('pairwise', ...args, '--ep', ep, '--bva', bva);
  assert.equal(both.status, 1);
  assert.match(both.stderr, /tuples covered: 1\/3/);
  const only = cli('pairwise', ...args, '--ep', ep);
  assert.equal(only.status, 0, only.stderr);
  assert.match(only.stderr, /tuples covered: 1\/1/);
  writeFileSync(suite, '[{"x":0},{"x":10}]');
  const edges = cli('pairwise', ...args, '--bva', bva);
  assert.equal(edges.status, 0, edges.stderr);
  assert.match(edges.stderr, /tuples covered: 2\/2/);
  writeFileSync(ep, JSON.stringify({fields: samples.fields}));
  const missing = cli('pairwise', '--ep', ep, '--bva', bva);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /not a bva\/ep output file/);
});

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

test('malformed validity and field names cannot earn coverage', () => {
  const tagged = verify(model, {cases: [{input: valid, valid: 'false'}]});
  assert.equal(tagged.status, 1);
  assert.match(tagged.stderr, /expected an array/);
  const ep = join(dir, 'reserved.json');
  const samples = analyzePartitions(parseSpec(model));
  const fields = {...samples.fields, ['__proto__']: samples.fields.plan};
  writeFileSync(ep, JSON.stringify({...samples, fields}));
  const result = cli('pairwise', '--ep', ep);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /reserved field name/);
});

test('empty BVA needs a companion file with fields', () => {
  const spec = parseSpec(model);
  const bva = join(dir, 'bva.json');
  const ep = join(dir, 'ep.json');
  const suite = join(dir, 'suite.json');
  writeFileSync(bva, JSON.stringify(analyzeBoundaries(spec)));
  writeFileSync(ep, JSON.stringify(analyzePartitions(spec)));
  writeFileSync(suite, '[{}]');
  const empty = cli('pairwise', '--bva', bva, '--verify', suite);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /no fields/);
  assert.doesNotMatch(empty.stderr, /tuples covered/);
  writeFileSync(suite, JSON.stringify([valid]));
  const both = cli('pairwise', '--bva', bva, '--ep', ep, '--verify', suite);
  assert.equal(both.status, 0, both.stderr);
  assert.match(both.stderr, /tuples covered: 3\/3/);
});

test('a declared dash is a literal even in a file-only audit', () => {
  const ep = join(dir, 'ep.json');
  const suite = join(dir, 'suite.json');
  const rows = Object.keys(valid).map(name => ({...valid, [name]: '-'}));
  for (const kind of ['invalid', 'wildcard', 'valid']) {
    const fields = model.fields.map(field => ({
      ...field,
      invalid: kind === 'invalid' ? ['-'] : [],
      values: kind === 'valid' ? ['-'] : field.values,
    }));
    const inputs =
      kind === 'valid' ? [{plan: '-', country: '-', currency: '-'}] : rows;
    writeFileSync(suite, JSON.stringify(inputs));
    writeFileSync(ep, JSON.stringify(analyzePartitions(parseSpec({fields}))));
    const files = cli('pairwise', '--ep', ep, '--verify', suite);
    const spec = verify({fields}, inputs);
    assert.equal(files.stderr, spec.stderr);
    assert.equal(files.status, kind === 'invalid' ? 1 : 0, files.stderr);
    assert.match(
      files.stderr,
      kind === 'invalid' ? /covered: 0\/3/ : /covered: 3\/3/,
    );
    if (kind === 'wildcard') assert.match(files.stderr, /partial cases: 3/);
    if (kind === 'valid') assert.match(files.stderr, /positive cases: 1/);
  }
});

test('adding the spec keeps a declared invalid dash in an edited EP', () => {
  const fields = ['a', 'b', 'c'].map(name => ({
    name,
    type: 'string',
    minLength: 2,
    maxLength: 2,
    invalid: [],
  }));
  const samples = analyzePartitions(parseSpec({fields}));
  for (const items of Object.values(samples.fields)) {
    const below = items.find(item => item.partition === 'below');
    assert.ok(below);
    below.value = '-';
  }
  const ep = join(dir, 'edited.json');
  const spec = join(dir, 'model.json');
  const suite = join(dir, 'rows.json');
  const rows = fields.map(({name}) => ({
    a: 'xx',
    b: 'xx',
    c: 'xx',
    [name]: '-',
  }));
  writeFileSync(ep, JSON.stringify(samples));
  writeFileSync(spec, JSON.stringify({fields}));
  writeFileSync(suite, JSON.stringify(rows));
  const args = ['--ep', ep, '--verify', suite];
  for (const flags of [args, [...args, '--spec', spec]]) {
    const result = cli('pairwise', ...flags);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /covered: 0\/3/);
  }
});

test('verify evaluates formulas on complete non-sample inputs', () => {
  const spec = {
    fields: [{name: 'x', type: 'number', min: 1, max: 5}],
    rules: [{expected: '=1/(x-2)'}],
  };
  const rows = [1, 3, 5].map(x => ({x}));
  const good = verify(spec, [...rows, {x: 4}, {x: '-'}, {x: 0}]);
  assert.equal(good.status, 0, good.stderr);
  const invalid = verify({...spec, rules: [{expected: '=1/x'}]}, [
    ...rows,
    {x: 0},
  ]);
  assert.equal(invalid.status, 0, invalid.stderr);
  const bad = verify(spec, [...rows, {x: 2}]);
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stderr, /not a finite number/);
});

test('only feasible complete rows evaluate the first matching formula', () => {
  const spec = {
    fields: [
      {
        name: 'x',
        type: 'number',
        partitions: [{label: 'range', min: 1, max: 5}],
      },
      {name: 'kind', type: 'enum', values: ['skip', 'calculate', 'blocked']},
    ],
    exclude: [{x: 'range', kind: 'blocked'}],
    rules: [
      {when: {kind: 'skip'}, expected: 'skipped'},
      {when: {x: 'range'}, expected: '=1/(x-2)'},
    ],
  };
  const rows = [
    {x: 2, kind: 'blocked'},
    {x: 2, kind: '-'},
    {x: 2, kind: 'skip'},
    {x: 4, kind: 'calculate'},
  ];
  const result = verify(spec, rows);
  assert.match(result.stderr, /is excluded/);
  assert.match(result.stderr, /positive cases: 2/);
  assert.match(result.stderr, /partial cases: 1/);
  assert.match(result.stderr, /rules covered: 2\/2/);
  const bad = verify(spec, [...rows, {x: 2, kind: 'calculate'}]);
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stderr, /not a finite number/);
});
