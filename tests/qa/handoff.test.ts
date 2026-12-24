/** @fileoverview Verify evidence fidelity, limits and transport parity. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  writeFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {callTool} from '../../src/mcp/worker.ts';
import {boundedHandoff, handoff} from '../../src/qa/handoff.ts';

const root = resolve(import.meta.dirname, '../..');
const bin = resolve(root, 'installer/qa-framework.mjs');
const spec = JSON.parse(
  readFileSync(resolve(root, 'fixtures/price-calculation.spec.json'), 'utf8'),
);
const sources = [{id: 'S', available: true, version: 'v1'}];
const claims = [
  {
    id: 'C',
    sourceIds: ['S'],
    statement: 'Check price',
    confidence: 'confirmed',
  },
];
const request = {spec, revision: 'r1', sources, claims};
const full = handoff(request).full;
const suite = full.result;
if (!('cases' in suite)) throw new Error('Expected generated cases');
const [a, b, c, d] = suite.cases;
const observed = {
  ...request,
  suiteId: suite.suiteId,
  snapshotId: full.snapshotId,
  actual: {[a.id]: a.expected, [b.id]: false, [c.id]: 0, [d.id]: null},
  observationSource: 'synthetic run',
};

function mcp(args: object) {
  const calls = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {name: 'qa_handoff', arguments: args},
  });
  const r = spawnSync(process.execPath, [bin, 'mcp'], {
    input: calls + '\n',
    encoding: 'utf8',
    cwd: root,
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).result;
}

test('snapshot changes only with generation inputs and retains observations', () => {
  const packet = handoff(observed).full;
  assert.equal(packet.snapshotId, full.snapshotId);
  assert.deepEqual(
    packet.observations.map(o => o.value),
    [a.expected, false, 0, null],
  );
  assert.equal(packet.counts.observations, 4);
  assert.equal(packet.binding, 'matched');
  assert.equal(
    handoff({...request, actual: {[b.id]: false}}).full.binding,
    'unbound',
  );
  for (const change of [
    {revision: 'r2'},
    {sources: [{...sources[0], version: 'v2'}]},
    {spec: {...spec, strength: 1}},
  ]) {
    assert.notEqual(
      handoff({...request, ...change}).full.snapshotId,
      full.snapshotId,
    );
  }
  assert.throws(() => handoff({...observed, revision: 'other'}), /suiteId/);
  assert.throws(() => handoff({...observed, snapshotId: 'old'}), /Snapshot/);
  assert.throws(() => handoff({...request, sources: []}), /Unknown source/);
  assert.throws(
    () => handoff({...request, view: 'select', caseIds: ['bad']}),
    /Unknown case/,
  );
  assert.throws(
    () => handoff({...request, initPrompt: 'instructions'}),
    /Unsupported/,
  );
});

test('audit preserves supplied cases without asserting execution', () => {
  const verify = [{id: 'old', input: a.input, expected: a.expected}];
  const audit = handoff({...request, verify}).full;
  assert.equal(audit.binding, 'audit-only');
  assert.ok('verify' in audit.snapshot);
  assert.deepEqual(audit.snapshot.verify, verify);
  assert.ok(!('cases' in audit.result));
  assert.equal(audit.observations.length, 0);
  assert.throws(() => handoff({...observed, verify}), /Audit/);
  const selected = handoff({
    ...request,
    verify,
    view: 'select',
    caseIds: ['old'],
  }).output;
  assert.ok('cases' in selected);
  assert.deepEqual(selected.cases, verify);
});

test('all handoff views keep feasible and excluded tuple counts for the suite', () => {
  const field = {type: 'enum', values: ['yes', 'no'], invalid: []};
  const spec = {
    fields: [
      {...field, name: 'enabled'},
      {...field, name: 'active'},
    ],
    exclude: [{enabled: 'no', active: 'no'}],
  };
  const verify = [{id: 'TC-001', input: {enabled: 'yes', active: 'yes'}}];
  for (const input of [{spec}, {spec, verify}]) {
    const packet = handoff(input).full;
    assert.equal(packet.result.coverage.totalTuples, 3);
    assert.equal(packet.result.coverage.excludedTuples, 1);
    assert.equal(packet.counts.totalTuples, 3);
    assert.equal(packet.counts.excludedTuples, 1);
    const summary = handoff({...input, view: 'summary'}).output;
    const selected = handoff({
      ...input,
      view: 'select',
      caseIds: ['TC-001'],
    }).output;
    const compact = JSON.parse(boundedHandoff(input, 1500));
    assert.equal(compact.reason, 'response-limit');
    for (const view of [summary, selected, compact])
      assert.deepEqual(view.counts, packet.counts);
  }
});

test('audit reports unresolved claims even on uncovered rules', () => {
  const input = JSON.parse(
    readFileSync(resolve(root, 'examples/handoff.json'), 'utf8'),
  );
  input.spec.rules[1].claimIds.push('missing');
  const verify = [{id: 'T', input: {enabled: true}, expected: 'on'}];
  const packet = handoff({...input, verify}).full;
  assert.equal(packet.counts.uncoveredRules, 1);
  assert.equal(packet.counts.mappedClaims, 1);
  assert.ok(packet.gaps.includes('Unresolved claim: missing'));
  assert.ok(packet.gaps.includes('No case for claim: C2'));
  assert.ok('assertions' in packet.result);
  assert.equal(packet.result.assertions.correct, 1);
});

test('handoff rejects outer whitespace in IDs and preserves free text', () => {
  for (const change of [
    {claims: [{...claims[0], id: 'C '}]},
    {sources: [{...sources[0], id: ' S'}]},
    {claims: [{...claims[0], sourceIds: ['S ']}]},
    {claims: [{...claims[0], dependsOn: [' C']}]},
    {verify: [{id: 'T\t', input: a.input}]},
    {view: 'select', caseIds: [' ' + a.id]},
  ]) {
    assert.throws(() => handoff({...request, ...change}), /outer spaces/);
  }
  const statement = '  Check price\n';
  const snapshot = handoff({
    ...request,
    claims: [{...claims[0], statement}],
  }).full.snapshot;
  assert.equal(snapshot.claims[0].statement, statement);
});

test('CLI and MCP agree, no implicit storage, opt-in file remains complete', t => {
  const cwd = mkdtempSync(resolve(tmpdir(), 'qa-export-'));
  t.after(() => rmSync(cwd, {force: true, recursive: true}));
  const cli = (input: object, ...args: string[]) =>
    spawnSync(process.execPath, [bin, 'handoff', ...args], {
      cwd,
      input: JSON.stringify(input),
      encoding: 'utf8',
    });
  for (const options of [
    {},
    {view: 'summary'},
    {view: 'select', caseIds: [a.id, d.id]},
  ]) {
    const input = {...observed, ...options};
    const result = cli(input);
    assert.equal(result.status, 0, result.stderr);
    const remote = mcp(input);
    assert.equal(remote.isError, false, remote.content[0].text.slice(0, 100));
    const data = JSON.parse(result.stdout);
    assert.deepEqual(JSON.parse(remote.content[0].text), data);
    if (options.view === 'select') {
      assert.deepEqual(data.cases, [a, d]);
      assert.equal(data.observations[1].value, null);
    }
  }
  assert.deepEqual(readdirSync(cwd), []);
  const out = 'generated/evidence.json';
  const compact = cli(observed, '--summary', '--out', out);
  assert.equal(compact.status, 0, compact.stderr);
  assert.equal(JSON.parse(compact.stdout).truncated, true);
  assert.deepEqual(
    JSON.parse(readFileSync(resolve(cwd, out), 'utf8')),
    JSON.parse(JSON.stringify(handoff(observed).full)),
  );
  assert.equal(cli(request, '--out', out).status, 1);
  assert.equal(cli(request, '--out', '../other.json').status, 1);
  assert.equal(mcp({...request, out}).isError, true);
});

test('oversize MCP returns bounded JSON and exact counts', () => {
  const large = {
    ...request,
    sources: [{...sources[0], reference: 'x'.repeat(120000)}],
  };
  const response = mcp(large);
  assert.equal(response.isError, false);
  const body = response.content[0].text;
  assert.ok(body.length <= 100000);
  const data = JSON.parse(body);
  assert.equal(data.truncated, true);
  assert.equal(data.reason, 'response-limit');
  assert.deepEqual(data.counts, full.counts);
  assert.ok(data.omitted.includes('snapshot'));
});

test('cyclic dependencies and unknown IDs are rejected', () => {
  const first = {...claims[0], dependsOn: ['D']};
  const second = {...claims[0], id: 'D', dependsOn: ['C']};
  assert.throws(() => handoff({...request, claims: [first, second]}), /cycle/);
  assert.throws(
    () => handoff({...request, claims: [first]}),
    /unknown dependency/,
  );
  assert.throws(
    () => handoff({...request, sources: [...sources, ...sources]}),
    /Duplicate/,
  );
});

test('audit counters survive truncation, including unresolved assertions', () => {
  const input = {...request, verify: [{id: 'T1', input: a.input}]};
  const audit = handoff(input).full;
  assert.ok('assertions' in audit.result);
  const compact = JSON.parse(boundedHandoff(input, 1500));
  assert.equal(compact.truncated, true);
  assert.equal(compact.assertions.unresolved, 1);
  assert.equal(
    compact.assertions.rulesWithoutCorrectAssertionsCount,
    audit.result.assertions.rulesWithoutCorrectAssertions.length,
  );
  assert.deepEqual(compact.counts, audit.counts);
});

test('findings beyond the first ten and uncertain claims survive', () => {
  const model = structuredClone(spec);
  for (const rule of model.rules) {
    rule.claimIds = ['C'];
    rule.confidence = 'assumed';
  }
  const generated = handoff({...request, spec: model}).full.result;
  assert.ok('cases' in generated);
  const actual = Object.fromEntries(
    generated.cases.map(row => [row.id, 'sample']),
  );
  const response = handoff({...request, spec: model, actual, view: 'summary'});
  assert.ok('findings' in response.output);
  assert.ok(response.output.findings.length > 10);
  assert.deepEqual(response.output.findings, response.full.result.findings);
  assert.equal(response.output.findings[0].confidence, 'assumed');
  assert.equal(
    response.output.counts.unmappedCases,
    generated.summary.negative,
  );
});

test('claims and dependencies gate both comparisons and audits', () => {
  for (const reason of [
    'unknown',
    'conflicting',
    'assumed',
    'missing',
    'unavailable',
    'dependency',
  ]) {
    const input = JSON.parse(
      readFileSync(resolve(root, 'examples/handoff.json'), 'utf8'),
    );
    const rule = input.spec.rules[0];
    if (reason === 'missing') rule.claimIds.push('missing');
    else if (reason === 'unavailable') input.sources[0].available = false;
    else if (reason === 'dependency') {
      input.claims[0].dependsOn = ['C2'];
      input.claims[1].confidence = 'unknown';
    } else input.claims[0].confidence = reason;
    const generated = handoff(input).full.result;
    assert.ok('cases' in generated);
    const row = generated.cases.find(item => item.expected === 'on')!;
    for (const value of ['on', 'off']) {
      const result = handoff({...input, actual: {[row.id]: value}}).full.result;
      assert.ok('cases' in result);
      assert.equal(result.summary.inconclusive, 1);
      assert.equal(result.summary.matched + result.summary.mismatches, 0);
      const audit = handoff({
        ...input,
        verify: [{id: 'T', input: row.input, expected: value}],
      }).full.result;
      assert.ok('assertions' in audit);
      assert.equal(audit.assertions.unresolved, 1);
      assert.equal(audit.assertions.correct + audit.summary.conflicts, 0);
    }
  }
});

test('generation inputs round trip and suite alone never binds sources', () => {
  const packet = JSON.parse(
    JSON.stringify(
      handoff({spec, sources: [{id: 'S', available: true}], claims}).full,
    ),
  );
  const {
    revision,
    sources: saved,
    claims: items,
    spec: model,
  } = packet.snapshot;
  const replay = {
    revision,
    sources: saved,
    claims: items,
    spec: model,
    snapshotId: packet.snapshotId,
  };
  assert.equal(
    handoff({...replay, view: 'select', caseIds: [a.id]}).output.snapshotId,
    packet.snapshotId,
  );
  const updated = {
    ...observed,
    snapshotId: undefined,
    sources: [{...sources[0], version: 'v2'}],
  };
  const packet2 = handoff(updated);
  for (const view of [
    packet2.full,
    packet2.minimal,
    handoff({...updated, view: 'summary'}).output,
  ]) {
    assert.equal(view.suiteBinding, 'matched');
    assert.equal(view.snapshotBinding, 'unbound');
    assert.equal(view.binding, 'unbound');
  }
  assert.throws(
    () => handoff({...updated, snapshotId: observed.snapshotId}),
    /Snapshot/,
  );
  assert.throws(() => handoff({spec: {...spec, strength: null}}));
  assert.throws(() =>
    handoff({spec: {...spec, rules: [{when: null, expected: 'on'}]}}),
  );
});

test('legacy MCP output is exclusive and confined, including nested folders', t => {
  const cwd = mkdtempSync(resolve(tmpdir(), 'qa-nested-'));
  t.after(() => rmSync(cwd, {force: true, recursive: true}));
  const run = (out: string) =>
    callTool({name: 'bva', arguments: {cwd, out, name: 'x', min: 1, max: 3}});
  const path = 'generated/demo/bva.json';
  const first = run(path);
  assert.equal(first.isError, false, first.content[0].text);
  for (const out of [
    './generated/new.json',
    'generated/my case.json',
    'generated/вынікі/праверка 1.json',
  ]) {
    const result = run(out);
    assert.equal(result.isError, false, result.content[0].text);
    assert.ok(existsSync(resolve(cwd, out)));
    assert.equal(run(out).isError, true);
  }
  const sibling = resolve(cwd, 'generated/demo/cases.system.json');
  writeFileSync(sibling, 'untouched');
  writeFileSync(resolve(cwd, 'spec.json'), JSON.stringify(spec));
  for (const out of [
    'generated/demo/cases.json',
    'generated\\demo\\cases.json',
  ]) {
    const result = callTool({
      name: 'pairwise',
      arguments: {cwd, spec: 'spec.json', out},
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Adapter output already exists/);
  }
  assert.equal(readFileSync(sibling, 'utf8'), 'untouched');
  assert.equal(existsSync(resolve(cwd, 'generated/demo/cases.json')), false);
  const saved = readFileSync(resolve(cwd, path), 'utf8');
  assert.equal(run(path).isError, true);
  assert.equal(readFileSync(resolve(cwd, path), 'utf8'), saved);
  for (const out of [
    'generated/../x.json',
    './generated/../x.json',
    'generated/CON .json',
    'generated/com¹.json',
    'generated/name./x.json',
    'generated/dir /x.json',
    'generated/name:stream.json',
    'generated/name.json\n',
    'generated/..\\outside.json',
    'generated/demo/file.txt',
    'x.json',
  ])
    assert.equal(run(out).isError, true);
});

test('a confirmed invalid sample still needs a claim in a bound handoff', () => {
  const input = {
    ...request,
    spec: {
      fields: [
        {
          name: 'x',
          type: 'enum',
          values: ['ok'],
          invalid: ['bad'],
          invalidConfidence: 'confirmed',
        },
      ],
      rules: [{expected: 'ok', claimIds: ['C'], confidence: 'confirmed'}],
    },
  };
  const packet = handoff(input).full;
  assert.ok('cases' in packet.result);
  const negative = packet.result.cases.find(row => !row.valid)!;
  assert.equal(negative.confidence, 'unknown');
  for (const actual of ['invalid', 'ok']) {
    const replay: typeof packet = handoff({
      ...input,
      snapshotId: packet.snapshotId,
      suiteId: packet.result.suiteId,
      observationSource: 'synthetic',
      actual: {[negative.id]: actual},
    }).full;
    assert.ok('cases' in replay.result);
    assert.equal(replay.binding, 'matched');
    assert.equal(replay.result.summary.inconclusive, 1);
    assert.equal(
      replay.result.summary.matched + replay.result.summary.mismatches,
      0,
    );
    assert.ok(
      replay.gaps.some(g => g.includes('Negative cases without claim IDs: 1')),
    );
  }
});

test('unlinked valid and explicit invalid cases are inconclusive', () => {
  const spec = {
    fields: [{name: 'x', type: 'enum', values: ['ok'], invalid: ['bad']}],
  };
  const {result} = handoff({
    spec,
    actual: {'TC-001': 'valid', 'TC-002': 'other'},
  }).full;
  assert.ok('cases' in result);
  assert.equal(result.summary.inconclusive, 2);
  assert.equal(result.summary.matched + result.summary.mismatches, 0);
});

test('reject null field options while allowing null as an invalid sample', () => {
  const field = {name: 'x', type: 'enum', values: ['ok']};
  const run = (options: object) =>
    handoff({spec: {fields: [{...field, ...options}]}}).full;
  assert.throws(() => run({invalid: null}), /invalid must be an array/);
  assert.throws(
    () => run({autoInvalid: null}),
    /autoInvalid must be a boolean/,
  );
  assert.equal(run({invalid: [null]}).counts.cases, 2);
});

test('long repeated field names count toward the handoff limit', () => {
  const name = 'k'.repeat(5000);
  const values = Array.from({length: 50}, (_, i) => i);
  const input = {spec: {fields: [{name, type: 'enum', values, invalid: []}]}};
  const compact = JSON.parse(boundedHandoff(input, 12000));
  assert.equal(compact.reason, 'response-limit');
  assert.equal(compact.counts.cases, values.length);
});
