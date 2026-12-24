/** @fileoverview Preserve check and audit evidence and prevent clobbering. */
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {test} from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const bin = resolve(root, 'installer/qa-framework.mjs');
const spec = JSON.parse(
  readFileSync(resolve(root, 'fixtures/price-calculation.spec.json'), 'utf8'),
);

function run(cwd: string, input: object, ...args: string[]) {
  return spawnSync(process.execPath, [bin, 'check', ...args], {
    cwd,
    input: JSON.stringify(input),
    encoding: 'utf8',
    maxBuffer: 8_000_000,
  });
}

test('summary preserves all findings and the full report on disk', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'qa-report-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const generated = JSON.parse(run(dir, {spec}).stdout);
  const actual = Object.fromEntries(
    generated.cases.map((row: {id: string}) => [row.id, 'wrong']),
  );
  const input = {spec, revision: 'r1', actual};
  const full = run(dir, input);
  const out = 'generated/report.json';
  const compact = run(dir, input, '--summary', '--out', out);
  assert.equal(compact.status, 0, compact.stderr);
  assert.equal(readFileSync(resolve(dir, out), 'utf8'), full.stdout);
  const small = JSON.parse(compact.stdout);
  assert.equal(small.truncated, true);
  assert.equal(small.binding, 'unbound');
  assert.equal(small.revision, 'r1');
  assert.equal(small.out, out);
  assert.equal(small.omittedCases, generated.cases.length);
  assert.ok(small.findings.length > 10);
  assert.deepEqual(small.findings, JSON.parse(full.stdout).findings);
  assert.ok(!('cases' in small));
  const audit = {spec, verify: []};
  const report = JSON.parse(run(dir, audit).stdout);
  const brief = JSON.parse(run(dir, audit, '--summary').stdout);
  assert.equal(brief.truncated, true);
  assert.deepEqual(brief.assertions, report.assertions);
  assert.deepEqual(brief.findings, report.findings);
  assert.equal(brief.omittedUncovered, report.coverage.uncoveredCount);
  assert.ok(report.coverage.uncoveredRules.length > 0);
  assert.equal(
    brief.coverage.uncoveredRulesCount,
    report.coverage.uncoveredRules.length,
  );
  assert.equal(brief.omittedTrace, 0);
});

test('reject directory links', async t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'qa-exclusive-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const out = 'generated/new.json';
  try {
    symlinkSync(tmpdir(), resolve(dir, 'generated'), 'junction');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EPERM')
      return t.skip('Host cannot create directory links');
    throw error;
  }
  const linked = run(dir, {spec}, '--out', out);
  assert.equal(linked.status, 1);
  assert.equal(linked.stdout, '');
  unlinkSync(resolve(dir, 'generated'));
});

test('reject invalid paths, duplicate flags and concurrent overwrites', async t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'qa-race-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const out = 'generated/new.json';
  for (const path of [
    'generated/../bad.json',
    'generated/a/b.json',
    resolve(dir, out),
    'generated/NUL.json',
  ]) {
    const bad = run(dir, {spec}, '--out', path);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, '');
  }
  assert.equal(run(dir, {spec}, '--summary', '--summary').status, 1);
  async function create() {
    const child = spawn(process.execPath, [bin, 'check', '--out', out], {
      cwd: dir,
    });
    const closed = once(child, 'close');
    child.stdin.end(JSON.stringify({spec}));
    return (await closed)[0];
  }
  assert.deepEqual((await Promise.all([create(), create()])).sort(), [0, 1]);
  assert.equal(
    readFileSync(resolve(dir, out), 'utf8'),
    run(dir, {spec}).stdout,
  );
});

test('unconfirmed observations keep confidence and claim IDs', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'qa-claims-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const model = structuredClone(spec);
  for (const rule of model.rules) {
    rule.confidence = 'assumed';
    rule.claimIds = ['C1'];
  }
  const generated = JSON.parse(run(dir, {spec: model}).stdout);
  const id = generated.cases[0].id;
  const report = run(dir, {spec: model, actual: {[id]: 42}}, '--summary');
  assert.equal(report.status, 0, report.stderr);
  const data = JSON.parse(report.stdout);
  assert.equal(data.summary.inconclusive, 1);
  const gap = data.findings.find((finding: {id: string}) => finding.id === id);
  assert.equal(gap.confidence, 'assumed');
  assert.deepEqual(gap.claimIds, ['C1']);
});

test('invalid flags fail while stdin remains open', async () => {
  const child = spawn(process.execPath, [bin, 'check', '--bad'], {
    timeout: 5000,
  });
  const [code] = await once(child, 'close');
  assert.equal(code, 1);
});
