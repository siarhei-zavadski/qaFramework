/** @fileoverview Routing is advisory and never drops checks for budget. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workflowGuide} from '../../src/guide.ts';
import {expand, manifest, route} from '../../src/routing.ts';

test('manifest distinguishes native assets and rejects invalid graphs', () => {
  const {files, deps} = manifest(true);
  assert.deepEqual(deps?.requirements, ['sources']);
  assert.equal(files.length, 16);
  assert.deepEqual(
    files.filter(f => !f.section).map(f => f.name),
    ['entry', 'designer'],
  );
  const known = new Set(['a', 'b']);
  assert.throws(() => expand(['a'], {a: ['b'], b: ['a']}, known), /Cycle/);
  assert.throws(() => expand(['a'], {a: ['x']}, known), /Unknown/);
  assert.throws(() => expand(['a'], {a: ['b', 'b']}, known), /Duplicate/);
});

test('local analysis counts both mandatory guides at the budget boundary', () => {
  const input = {task: 'analysis', phase: 'analysis', evidence: 'local'};
  const text = [
    workflowGuide(),
    workflowGuide('auto', 'sources'),
    workflowGuide('auto', 'requirements'),
  ].join('\n');
  const expected = Math.ceil([...text].length / 4);
  for (const budget of [expected - 1, expected, expected + 1]) {
    const result = route({...input, budget});
    assert.deepEqual(result.required, ['sources', 'requirements']);
    assert.equal(result.estimatedTokens, expected);
    assert.equal(result.budgetConflict, budget < expected);
  }
});

test('analysis stops before checks, even for external evidence', () => {
  const input = {task: 'analysis', phase: 'analysis', evidence: 'external'};
  assert.deepEqual(route(input).required, ['sources', 'requirements']);
  assert.deepEqual(route(input).final, []);
  for (const extra of [
    {phase: 'design'},
    {budget: -1},
    {stateful: 'false'},
    {typo: true},
  ])
    assert.throws(() => route({...input, ...extra}));
});

test('budgets cannot remove permissions, dependencies or final checks', () => {
  const input = {
    task: 'change',
    phase: 'design',
    evidence: 'external',
    specChanged: true,
    stateful: true,
    inventory: true,
  };
  const small = route({...input, budget: 1});
  assert.equal(small.advisory, true);
  assert.equal(small.budgetConflict, true);
  assert.deepEqual(small.required, route(input).required);
  for (const name of [
    'sources',
    'requirements',
    'strategy',
    'plan',
    'change',
    'repo',
    'design',
    'fields',
    'outcomes',
    'relations',
    'checks',
  ]) {
    assert.ok(small.required.includes(name), name);
    assert.ok(small.reasons[name]);
  }
  assert.deepEqual(small.final, ['review', 'judge']);
  assert.ok(!small.required.includes('brief'));
});

test('load change guidance before the relevant modeling sections', () => {
  const request = {task: 'change', phase: 'inspection', evidence: 'external'};
  const inspection = route(request);
  assert.deepEqual(inspection.required, [
    'sources',
    'requirements',
    'strategy',
    'plan',
    'change',
  ]);
  assert.deepEqual(inspection.final, ['judge']);
  const model = {...request, phase: 'design'};
  const design = route({...model, stateful: false});
  assert.ok(!design.optional.includes('relations'));
  assert.ok(route(model).optional.includes('relations'));
  assert.ok(route({...model, stateful: true}).required.includes('relations'));
  assert.deepEqual(design.required, [
    ...inspection.required,
    'design',
    'fields',
    'outcomes',
    'checks',
  ]);
  assert.deepEqual(design.final, ['review', 'judge']);
  assert.ok(inspection.estimatedTokens < design.estimatedTokens);
  assert.ok(inspection.estimatedTokens < 6000);
});

test('unknown evidence requires discovery before task-specific guides', () => {
  const request = {task: 'unknown', phase: 'inspection', evidence: 'local'};
  assert.deepEqual(route(request).required, [
    'sources',
    'requirements',
    'strategy',
  ]);
  assert.deepEqual(route({...request, specChanged: true}).final, ['review']);
  assert.throws(() => route({...request, task: 'brief'}), /Invalid task/);
});

test('every valid route has a separate entry and loadable public sections', () => {
  for (const task of [
    'analysis',
    'audit',
    'design',
    'repo',
    'change',
    'unknown',
  ]) {
    for (const phase of ['analysis', 'inspection', 'design', 'final']) {
      if (task === 'analysis' && phase !== 'analysis') continue;
      const result = route({task, phase, evidence: 'unknown'});
      assert.equal(result.entry, 'auto');
      assert.ok(result.required.includes('requirements'), task);
      assert.equal(new Set(result.required).size, result.required.length);
      assert.ok(workflowGuide(result.entry));
      for (const name of [
        ...result.required,
        ...result.optional,
        ...result.final,
      ])
        assert.ok(workflowGuide('auto', name));
    }
  }
});
