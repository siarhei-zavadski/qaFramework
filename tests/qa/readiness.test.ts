/** @fileoverview Distinguish source support from case links and execution. */

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ordered, readiness} from '../../src/qa/dependencies.ts';
import {boundedHandoff, handoff} from '../../src/qa/handoff.ts';
import {plan} from '../../src/qa/plan.ts';

const claims = [
  {id: 'C', dependsOn: ['A', 'B'], confidence: 'confirmed'},
  {id: 'B', dependsOn: ['D'], confidence: 'confirmed'},
  {id: 'A', dependsOn: [], confidence: 'confirmed'},
  {id: 'D', dependsOn: [], confidence: 'confirmed'},
];

test('ordering keeps input order within each dependency pass', () => {
  const input = [
    {id: 'X', dependsOn: ['E']},
    {id: 'B', dependsOn: ['A']},
    {id: 'A', dependsOn: []},
    {id: 'C', dependsOn: ['A']},
    {id: 'D', dependsOn: []},
    {id: 'E', dependsOn: ['B', 'C']},
    {id: 'F', dependsOn: ['D']},
    {id: 'G', dependsOn: ['E']},
  ];
  const sequence = ordered(new Map(input.map(claim => [claim.id, claim])));
  assert.deepEqual(
    sequence.map(claim => claim.id),
    ['A', 'C', 'D', 'F', 'B', 'E', 'G', 'X'],
  );
});

test('a reversed chain needs only a linear number of dependency reads', () => {
  const length = 4000;
  let reads = 0;
  const chain = Array.from({length}, (_, index) => {
    const dependsOn = index ? [String(index - 1)] : [];
    return {
      id: String(index),
      get dependsOn() {
        reads++;
        return dependsOn;
      },
    };
  });
  const reversed = new Map(chain.toReversed().map(claim => [claim.id, claim]));
  const sequence = ordered(reversed);
  assert.ok(reads <= 3 * length, `${reads} dependency reads`);
  assert.deepEqual(sequence, chain);
});

test('one unsupported prerequisite blocks only its descendants', () => {
  assert.deepEqual(
    readiness(claims, c => c.id !== 'D'),
    new Set(['A']),
  );
  assert.deepEqual(readiness(claims), new Set(['A', 'B', 'C', 'D']));
  assert.throws(() => readiness([...claims, claims[0]]), /duplicate/);
  assert.throws(() => readiness(claims.slice(0, 3)), /unknown dependency/);
  assert.throws(() => readiness([{...claims[0], dependsOn: ['C']}]), /cycle/);
});

test('plan can audit before execution but cannot judge against a disputed premise', () => {
  function request(confidence: string) {
    return {
      revision: 'r1',
      claims: claims.map(claim => ({
        ...claim,
        confidence: claim.id === 'D' ? confidence : claim.confidence,
        source: 'policy v1',
        risk: 'medium',
        statement: 'The result must be on',
        checks: [
          {
            id: 'check-' + claim.id,
            technique: 'partition',
            need: 'output',
            expected: 'on',
            assertion: 'on',
          },
        ],
      })),
    };
  }
  const baseline = plan(request('confirmed'));
  assert.equal(baseline.summary.withCorrectAssertions, 4);
  assert.equal(baseline.summary.verified, 0);
  const disputed = request('conflicting');
  disputed.claims[0].checks[0].assertion = 'off';
  const initial = plan(disputed);
  const result = initial.entries.find(entry => entry.id === 'C');
  assert.ok(result);
  const current = plan({
    ...disputed,
    results: [
      {
        id: 'check-C',
        key: result.checks[0].key,
        actual: 'off',
        evidence: 'run 1',
      },
    ],
  });
  const check = current.entries.find(entry => entry.id === 'C')?.checks[0];
  assert.equal(check?.assertion, 'unresolved');
  assert.equal(check?.execution, 'inconclusive');
  assert.equal(current.summary.withCorrectAssertions, 1);
  assert.equal(current.verdict, 'unverified');
});

test('handoff separates mapped and supported claims before truncation', () => {
  const request = {
    revision: 'r1',
    sources: [
      {id: 'S', available: true, version: 'v1'},
      {id: 'U', available: true, reference: 'x'.repeat(5000)},
    ],
    claims: claims.map(claim => ({
      ...claim,
      sourceIds: claim.id === 'D' ? ['S', 'U'] : ['S'],
      statement: 'Both choices are on',
    })),
    spec: {
      fields: [{name: 'choice', type: 'enum', values: ['a', 'b'], invalid: []}],
      rules: [{expected: 'on', claimIds: ['C', 'A']}],
    },
  };
  const full = handoff(request).full;
  assert.ok('cases' in full.result);
  assert.equal(full.counts.totalTuples, 2);
  assert.equal(full.counts.totalRules, 1);
  assert.equal(full.counts.totalClaims, 4);
  assert.equal(full.counts.mappedClaims, 2);
  assert.equal(full.counts.supportedClaims, 1);
  assert.ok(full.gaps.includes('Missing source version: U'));
  assert.ok(full.gaps.includes('Unsupported claim: C'));
  const compact = JSON.parse(boundedHandoff(request, 1800));
  assert.equal(compact.reason, 'response-limit');
  assert.deepEqual(compact.counts, full.counts);
  const replay = handoff({
    ...request,
    suiteId: full.result.suiteId,
    snapshotId: full.snapshotId,
    actual: {'TC-001': 'on'},
    observationSource: 'run 1',
  }).full;
  assert.ok('cases' in replay.result);
  assert.equal(replay.result.summary.inconclusive, 1);
  assert.equal(replay.result.summary.matched, 0);
  const audit = handoff({
    ...request,
    verify: [{id: 'old', input: {choice: 'a'}, expected: 'on'}],
  }).full;
  assert.ok('assertions' in audit.result);
  assert.equal(audit.result.assertions.unresolved, 1);
  assert.equal(audit.counts.mappedClaims, 2);
  assert.equal(audit.counts.uncovered, 1);
});
