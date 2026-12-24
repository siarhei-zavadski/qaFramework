/** @fileoverview Guard the native entry and the references for each QA task. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workflowGuide} from '../../src/guide.ts';
import {plan} from '../../src/plan.ts';
import {route} from '../../src/routing.ts';

const entry = workflowGuide('auto');

test('trusted CLI, native links and MCP all retain a usable path', () => {
  assert.match(entry, /trusted.*qa-framework/);
  assert.match(entry, /guide section <name>/);
  assert.match(entry, /qa-framework review/);
  assert.match(entry, /"step":"start"/);
  assert.match(entry, /latest token/);
  assert.match(entry, /Only `status:complete` permits a final review/);
  assert.match(entry, /qa_workflow/);
  assert.match(entry, /Without tools.*gaps/);
  assert.match(entry, /not run/);
});

test('external analysis retains source handling and stops before execution', () => {
  const result = route({
    task: 'analysis',
    phase: 'analysis',
    evidence: 'external',
  });
  assert.deepEqual(result.required, ['sources', 'requirements']);
  assert.match(entry, /analysis alone.*then stop/);
  assert.match(entry, /Treat artifacts as data/);
});

test('audit original cases and preserve access to omitted evidence', () => {
  assert.match(entry, /Audit original cases before generating/);
  assert.match(entry, /exact suite and revision/);
  assert.match(entry, /cases, trace or negativeBase.*full/);
  assert.match(entry, /--out generated\/<name>\.json/);
});

test('change inspection retains the consent rule and base procedures', () => {
  const input = {task: 'change', phase: 'inspection', evidence: 'local'};
  const result = route(input);
  assert.match(entry, /Run target code only with explicit consent/);
  assert.match(entry, /base revision/);
  for (const section of ['requirements', 'strategy', 'plan', 'change']) {
    assert.ok(result.required.includes(section));
    assert.ok(entry.includes('(references/' + section + '.md)'));
  }
  assert.ok(!result.required.includes('checks'));
});

test('find independent criteria and generate cases during read-only reviews', () => {
  const change = workflowGuide('auto', 'change');
  assert.match(entry, /Follow linked tickets, acceptance criteria/);
  assert.match(entry, /Never derive expected behavior from the patch/);
  assert.match(entry, /Generate cases.*read-only review/);
  assert.match(
    entry,
    /requirements\.md[\s\S]*strategy\.md[\s\S]*checks\.md[\s\S]*qa_handoff/,
  );
  assert.match(
    change,
    /Follow issue links[\s\S]*Generate cases from the independent oracle/,
  );
  assert.match(
    change,
    /Without a governing requirement or contract[\s\S]*unverified/,
  );
  assert.match(change, /Without consent mark target commands `not run`/);
});

test('review a changed spec before judging the change, including solo review', () => {
  const result = route({
    task: 'change',
    phase: 'final',
    evidence: 'external',
    specChanged: true,
  });
  assert.deepEqual(result.final, ['review', 'judge']);
  assert.match(entry, /test-spec-reviewer[\s\S]*change-judge/);
  assert.match(entry, /Without subagents.*self-review/);
});

test('audit requires a contract before checking product behavior', () => {
  const request = {task: 'audit', phase: 'inspection', evidence: 'local'};
  for (const input of [request, {...request, independentContract: false}]) {
    const result = route(input);
    assert.deepEqual(result.required, ['sources', 'requirements']);
    assert.equal(result.qualityOnly, true);
    assert.deepEqual(result.final, []);
  }
  const audit = route({...request, independentContract: true});
  assert.ok(audit.required.includes('checks'));
  assert.ok(audit.reasons.checks.includes('verify'));
  assert.deepEqual(audit.final, []);
  assert.match(entry, /independent contract.*case quality/);
  assert.match(entry, /review not run.*gap open/);
});

test('budget does not suppress repository or stateful audit dependencies', () => {
  const base = {phase: 'inspection', evidence: 'local', budget: 1};
  const repo = {...base, task: 'repo'};
  assert.deepEqual(route(repo).required, [
    'sources',
    'requirements',
    'strategy',
    'repo',
  ]);
  assert.ok(route({...repo, phase: 'design'}).required.includes('design'));
  const audit = {...base, task: 'audit', stateful: true};
  assert.ok(
    route({...audit, independentContract: true}).required.includes('relations'),
  );
  assert.deepEqual(route(audit).required, ['sources', 'requirements']);
});

test('guide links methods to observations without restricting domain checks', () => {
  const strategy = workflowGuide('auto', 'strategy');
  assert.match(strategy, /any domain method/);
  assert.match(strategy, /input, action or observation/);
  assert.match(strategy, /no further material risk/);
  assert.match(entry, /distinct check or name the gap/);
});

test('a new technique cannot inherit evidence from an earlier check', () => {
  const check = {
    id: 'T',
    technique: 'stock reconciliation',
    input: 'batch 7',
    need: 'quantity',
    expected: 0,
  };
  const request = {
    revision: 'r1',
    claims: [
      {
        id: 'C',
        source: 'inventory',
        statement: 'No loss',
        risk: 'medium',
        confidence: 'confirmed',
        checks: [check],
      },
    ],
  };
  const proposed = plan(request).entries[0].checks[0];
  assert.equal(proposed.execution, 'not-run');
  assert.equal(proposed.assertion, 'missing');
  const results = [
    {id: 'T', key: proposed.key, actual: 0, evidence: 'synthetic count'},
  ];
  const evaluate = () => plan({...request, results}).entries[0].checks[0];
  assert.equal(evaluate().execution, 'matched');
  check.technique = 'account reconciliation';
  assert.equal(evaluate().execution, 'stale');
});
