/** @fileoverview Routing is advisory and never drops checks for budget. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workflowGuide} from '../../src/guide.ts';
import {expand, manifest, route} from '../../src/routing.ts';

test('manifest distinguishes native assets and rejects invalid graphs', () => {
  const files = manifest(true).files;
  assert.equal(files.length, 17);
  assert.deepEqual(
    files.filter(f => !f.section).map(f => f.name),
    ['entry', 'designer'],
  );
  const known = new Set(['a', 'b']);
  assert.throws(() => expand(['a'], {a: ['b'], b: ['a']}, known), /Cycle/);
  assert.throws(() => expand(['a'], {a: ['x']}, known), /Unknown/);
  assert.throws(() => expand(['a'], {a: ['b', 'b']}, known), /Duplicate/);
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
  assert.deepEqual(route({...input, task: 'unknown'}).final, [
    'review',
    'judge',
  ]);
});

test('change inspection needs judge without speculative test generation', () => {
  const result = route({
    task: 'change',
    phase: 'inspection',
    evidence: 'local',
  });
  assert.deepEqual(result.final, ['judge']);
  for (const name of ['plan', 'repo', 'design', 'change'])
    assert.ok(result.required.includes(name));
  assert.ok(!result.required.includes('checks'));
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
