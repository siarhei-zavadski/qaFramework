/** @fileoverview Preserve source, audit and execution gaps across review steps. */

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isRecord, type Confidence} from '../../src/model/values.ts';
import {plan} from '../../src/plan.ts';
import {handoff} from '../../src/qa/handoff.ts';
import {Reviews} from '../../src/qa/review.ts';

const source = {id: 'S', available: true, version: 'v1', reference: 'Policy'};
const sources = {revision: 'r2', existing: false, sources: [source]};
const requirement = {
  id: 'R1',
  source: 'S',
  statement: 'Plans A and B have basic access',
  confidence: 'confirmed',
};
const claim = {
  id: 'C',
  requirement: 'R1',
  statement: requirement.statement,
  dependsOn: [],
};
const spec = {
  fields: [{name: 'plan', type: 'enum', values: ['A', 'B'], invalid: []}],
  rules: [{expected: 'basic', claimIds: ['C']}],
};
const verify = [
  {id: 'testA', input: {plan: 'A'}, expected: 'basic'},
  {id: 'testB', input: {plan: 'B'}, expected: 'premium'},
];

function calculate(request: Record<string, unknown>) {
  return 'spec' in request ? handoff(request).output : plan(request);
}

function session(run = calculate) {
  const reviews = new Reviews();
  let reply = reviews.submit({step: 'start'}, run);
  return function send(step: string, data: object) {
    assert.ok('token' in reply);
    assert.equal(reply.next, step);
    reply = reviews.submit({step, token: reply.token, data}, run);
    return reply;
  };
}

function strategy(
  send: ReturnType<typeof session>,
  ids = ['C'],
  check: object = {},
) {
  function byClaim(value: (id: string) => unknown) {
    return {byClaim: Object.fromEntries(ids.map(id => [id, value(id)]))};
  }
  send('strategy', {approach: 'Compare each entitlement with the policy'});
  send(
    'risks',
    byClaim(() => ({risk: 'medium', failure: 'Unexpected access'})),
  );
  send(
    'techniques',
    byClaim(() => 'Partition by plan'),
  );
  send(
    'plan',
    byClaim(id => [
      {id: 'check-' + id, input: 'A or B', need: 'access', ...check},
    ]),
  );
}

function prepare(existing = false, confidence: Confidence = 'confirmed') {
  const send = session();
  send('sources', {...sources, existing});
  send('requirements', {items: [{...requirement, confidence}]});
  send('claims', {items: [claim]});
  strategy(send);
  return send;
}

function finish(send: ReturnType<typeof session>, remaining: string[] = []) {
  send('gaps', {remaining});
  const reply = send('report', {review: 'Compared the available evidence'});
  assert.ok('summary' in reply && reply.summary);
  assert.equal(reply.status, 'complete');
  return reply;
}

function inspect(send: ReturnType<typeof session>) {
  send('generate', {direct: 'Inspect both access paths'});
  const byClaim = {C: 'Both branches select basic access'};
  send('handoff', {byClaim});
  send('analysis', {byClaim, review: 'Compared the source branches'});
}

test('reject duplicate source IDs even for different versions', () => {
  const send = session();
  const duplicate = {...source, version: 'v2'};
  assert.throws(
    () => send('sources', {...sources, sources: [source, duplicate]}),
    /Duplicate id/,
  );
});

test('a known but unavailable source cannot support a requirement', () => {
  const send = session();
  send('sources', {...sources, sources: [{...source, available: false}]});
  assert.throws(
    () => send('requirements', {items: [requirement]}),
    /available source/,
  );
});

test('claims reject extra fields and inherit confidence from requirements', () => {
  const send = session();
  send('sources', sources);
  send('requirements', {items: [requirement]});
  assert.throws(
    () => send('claims', {items: [{...claim, confidence: 'conflicting'}]}),
    /Unexpected field: confidence/,
  );
  assert.throws(
    () => send('claims', {items: [{...claim, sourceIds: ['S']}]}),
    /Unexpected field: sourceIds/,
  );
  send('claims', {items: [claim]});
  strategy(send);
  inspect(send);
  assert.equal(finish(send).summary.sources.readyClaims, 1);
});

test('direct evidence leaves an assumed claim unconfirmed', () => {
  const send = prepare(false, 'assumed');
  inspect(send);
  assert.deepEqual(finish(send).remaining, ['Unconfirmed: C']);
});

test('medium risk accepts both unresolved reasons from the reviewer', () => {
  const send = prepare();
  inspect(send);
  const gaps = ['Missing integration run', 'Missing exception rule'];
  assert.deepEqual(finish(send, [...gaps]).remaining, gaps);
});

test('an audit cannot replace the supplied assertion with the source expectation', () => {
  const send = session();
  send('sources', {...sources, existing: true});
  send('requirements', {items: [requirement]});
  send('claims', {items: [claim]});
  strategy(send, ['C'], {id: 'testA', expected: 'basic', assertion: 'premium'});
  assert.throws(() => send('audit', {spec, verify}), /testA.*plan assertion/);
  const original = {...verify[0], expected: 'premium'};
  send('audit', {spec, verify: [original, {...verify[1], expected: 'basic'}]});
  const generated = send('generate', {});
  assert.ok('result' in generated && isRecord(generated.result));
  const {suiteId, snapshotId} = generated.result;
  send('handoff', {
    suiteId,
    snapshotId,
    actual: {'TC-001': 'premium'},
    observationSource: 'First attempt',
  });
  send('analysis', {byClaim: {C: 'Conflict in testA'}, review: 'Inspect A'});
  send('gaps', {retry: 'Audit the revised test'});
  strategy(send, ['C'], {id: 'testA', assertion: null});
  assert.throws(() => send('audit', {spec, verify}), /testA.*plan assertion/);
  send('audit', {spec, verify: [{...original, expected: null}]});
  send('generate', {});
  send('handoff', {notRun: 'No target access'});
  send('analysis', {byClaim: {C: 'Unexpected null'}, review: 'Inspect A'});
  const {summary, remaining} = finish(send);
  assert.equal(summary.originalAudit?.conflicts, 1);
  assert.equal(summary.latestAudit?.conflicts, 1);
  assert.equal(summary.priorMismatchAttempts, 1);
  assert.ok(remaining.includes('Review conflicting assertions in the plan'));
  assert.ok(remaining.includes('Review mismatches from earlier attempts'));
});

test('a direct audit cannot erase a known plan conflict', () => {
  const send = session();
  send('sources', {...sources, existing: true});
  send('requirements', {items: [requirement]});
  send('claims', {items: [claim]});
  strategy(send, ['C'], {id: 'testA', expected: 'basic', assertion: 'premium'});
  send('audit', {direct: 'Reviewed the source paths'});
  inspect(send);
  assert.deepEqual(finish(send).remaining, [
    'Review conflicting assertions in the plan',
  ]);
});

test('a missing assertion stays unresolved and unrelated IDs are independent', () => {
  const send = session();
  send('sources', {...sources, existing: true});
  send('requirements', {items: [requirement]});
  send('claims', {items: [claim]});
  strategy(send, ['C'], {id: 'testA', input: 'plan=A', assertion: false});
  const result = send('audit', {
    spec,
    verify: [
      {id: 'other', input: {plan: 'A'}, expected: 'basic'},
      {id: 'testA', input: {plan: 'A'}},
    ],
  });
  assert.ok('result' in result && isRecord(result.result));
  assert.partialDeepStrictEqual(result.result.assertions, {
    correct: 1,
    unresolved: 1,
  });
});

test('a direct retry keeps the original second-case conflict and drops the old model', () => {
  const send = prepare(true);
  send('audit', {spec, verify});
  send('generate', {});
  send('handoff', {notRun: 'No target access'});
  send('analysis', {byClaim: {C: 'Conflict in testB'}, review: 'Inspect B'});
  send('gaps', {retry: 'Inspect the access paths directly'});
  strategy(send);
  send('audit', {direct: 'Compared both original tests to the policy'});
  inspect(send);
  const {summary, remaining} = finish(send);
  assert.equal(summary.originalAudit?.supplied, 2);
  assert.equal(summary.originalAudit?.conflicts, 1);
  assert.deepEqual(remaining, ['Review gaps in the supplied tests']);
  assert.deepEqual(summary.latestAudit, {mode: 'direct'});
  assert.deepEqual(summary.generation, {mode: 'direct'});
  assert.deepEqual(summary.execution, {status: 'direct'});
});

test('one bound match does not close the gap for a second case', () => {
  const send = prepare();
  const generated = send('generate', {spec});
  assert.ok('result' in generated && isRecord(generated.result));
  const {suiteId, snapshotId} = generated.result;
  send('handoff', {
    suiteId,
    snapshotId,
    actual: {'TC-001': 'basic'},
    observationSource: 'First case only',
  });
  send('analysis', {byClaim: {C: 'One case missing'}, review: 'Partial run'});
  const {summary, remaining} = finish(send);
  assert.equal(summary.execution?.binding, 'matched');
  assert.equal(summary.execution?.matched, 1);
  assert.equal(summary.execution?.decisive, 1);
  assert.equal(summary.execution?.unobserved, 1);
  assert.deepEqual(remaining, ['Missing or inconclusive observations']);
});

for (const confidence of ['confirmed', 'conflicting']) {
  test(
    'resolve a later ' + confidence + ' prerequisite before its consumer',
    () => {
      const send = session();
      send('sources', sources);
      const other = {
        id: 'R2',
        source: 'S',
        confidence,
        statement: 'Plan B is active',
      };
      send('requirements', {items: [other, requirement]});
      const claims = send('claims', {
        items: [
          {...claim, statement: 'B has basic access', dependsOn: ['B']},
          {...claim, id: 'A', statement: 'A has basic access'},
          {...claim, id: 'B', requirement: 'R2', statement: other.statement},
        ],
      });
      assert.ok('result' in claims && Array.isArray(claims.result));
      assert.ok(claims.result.includes('B'));
      assert.ok(claims.result.indexOf('B') < claims.result.indexOf('C'));
      strategy(send, ['A', 'B', 'C']);
      send('generate', {direct: 'Inspect the access conditions'});
      const byClaim = {A: 'Basic', B: 'See activation policy', C: 'Requires B'};
      send('handoff', {byClaim});
      send('analysis', {byClaim, review: 'Checked access and activation'});
      const {summary, remaining} = finish(send);
      const ready = confidence === 'confirmed';
      assert.deepEqual(summary.sources, {
        requirements: 2,
        readyRequirements: ready ? 2 : 0,
        claims: 3,
        readyClaims: ready ? 3 : 1,
        unavailableSources: 0,
      });
      assert.deepEqual(
        remaining,
        ready ? [] : ['Unconfirmed: B', 'Unconfirmed: C'],
      );
    },
  );
}

function reviewWithMiddleAudit(
  middle: object[],
  middleSpec: object = spec,
  middleCheck: object = {},
) {
  const send = prepare(true);
  const clean = [verify[0], {...verify[1], expected: 'basic'}];
  for (const [index, cases] of [clean, middle, clean].entries()) {
    if (index) {
      send('gaps', {retry: 'Recheck the supplied assertion'});
      strategy(send, ['C'], index === 1 ? middleCheck : {});
    }
    send('audit', {spec: index === 1 ? middleSpec : spec, verify: cases});
    const generated = send('generate', {});
    assert.ok('result' in generated && isRecord(generated.result));
    const {suiteId, snapshotId} = generated.result;
    send('handoff', {
      suiteId,
      snapshotId,
      actual: {'TC-001': 'basic', 'TC-002': 'basic'},
      observationSource: 'Both cases',
    });
    send('analysis', {byClaim: {C: 'Checked both cases'}, review: 'Compare B'});
  }
  const {summary, remaining} = finish(send);
  assert.equal(summary.originalAudit?.conflicts, 0);
  assert.equal(summary.originalAudit?.unresolved, 0);
  assert.equal(summary.latestAudit, undefined);
  assert.equal(summary.execution?.matched, 2);
  return remaining;
}

test('a later match cannot hide a conflict on the middle attempt', () => {
  assert.deepEqual(reviewWithMiddleAudit(verify), [
    'Review conflicts from earlier audits',
  ]);
});

test('a clean retry preserves unresolved assertions from the middle audit', () => {
  const missing = {id: 'testA', input: {plan: 'A'}};
  const unresolved = 'Review unresolved assertions from earlier audits';
  assert.deepEqual(
    reviewWithMiddleAudit([missing, {...verify[1], expected: 'basic'}]),
    [unresolved],
  );
  assert.deepEqual(reviewWithMiddleAudit([missing, verify[1]]), [
    'Review conflicts from earlier audits',
    unresolved,
  ]);
});

test('a later audit cannot hide skipped cases, missing mappings or rules', () => {
  const clean = [verify[0], {...verify[1], expected: 'basic'}];
  const skipped = {id: 'testC', input: {plan: 'C'}, expected: 'basic'};
  const unmapped = 'Review unmapped cases or claims from earlier audits';
  assert.deepEqual(reviewWithMiddleAudit([...clean, skipped]), [
    'Review skipped cases from earlier audits',
    unmapped,
  ]);
  const first = {...spec.rules[0], when: {plan: 'A'}};
  const incomplete = {...spec, rules: [first, {expected: 'basic'}]};
  assert.deepEqual(reviewWithMiddleAudit(clean, incomplete), [
    'Review unresolved assertions from earlier audits',
    unmapped,
    'Review missing or inconclusive observations from earlier attempts',
  ]);
  const split = {...spec, rules: [first, ...spec.rules]};
  assert.ok(
    reviewWithMiddleAudit([clean[0]], split).includes(
      'Review rules without correct assertions from earlier audits',
    ),
  );
});

test('a declared assertion omitted from the middle audit stays visible', () => {
  const clean = [verify[0], {...verify[1], expected: 'basic'}];
  const check = {id: 'testC', assertion: null};
  assert.deepEqual(reviewWithMiddleAudit(clean, spec, check), [
    'Review plan assertions omitted from an audit',
  ]);
  assert.deepEqual(reviewWithMiddleAudit(clean, spec, {id: 'testC'}), []);
});

function retryObservations(
  actual: Record<string, string>,
  bound: boolean,
  finalPlans: string[],
) {
  const send = prepare();
  for (const [index, values] of [['A'], ['A', 'B'], finalPlans].entries()) {
    if (index) {
      send('gaps', {retry: 'Inspect the other access path'});
      strategy(send);
    }
    const fields = [{...spec.fields[0], values}];
    const generated = send('generate', {spec: {...spec, fields}});
    assert.ok('result' in generated && isRecord(generated.result));
    const {suiteId, snapshotId} = generated.result;
    const complete = Object.fromEntries(
      values.map((_, i) => ['TC-00' + (i + 1), 'basic']),
    );
    send('handoff', {
      ...(index !== 1 || bound ? {suiteId, snapshotId} : {}),
      actual: index === 1 ? actual : complete,
      observationSource: 'Access checks',
    });
    send('analysis', {byClaim: {C: 'Compared results'}, review: 'Check B'});
  }
  return finish(send);
}

test('a narrower retry cannot resolve an unbound mismatch or unobserved case', () => {
  const partial = {'TC-001': 'basic'};
  const mismatch = {...partial, 'TC-002': 'premium'};
  const unbound = retryObservations(mismatch, false, ['A']);
  assert.equal(unbound.summary.priorMismatchAttempts, 0);
  assert.equal(unbound.summary.execution?.decisive, 1);
  assert.deepEqual(unbound.remaining, [
    'Review unbound mismatches from earlier attempts',
  ]);
  const bound = retryObservations(mismatch, true, ['A']);
  assert.equal(bound.summary.priorMismatchAttempts, 1);
  assert.deepEqual(bound.remaining, [
    'Review mismatches from earlier attempts',
  ]);
  for (const plans of [['A'], ['A', 'C']]) {
    const missing = retryObservations(partial, true, plans);
    assert.equal(missing.summary.execution?.unobserved, 0);
    assert.deepEqual(missing.remaining, [
      'Review missing or inconclusive observations from earlier attempts',
    ]);
  }
  assert.deepEqual(retryObservations(partial, true, ['A', 'B']).remaining, []);
  assert.deepEqual(
    retryObservations(mismatch, false, ['A', 'B']).remaining,
    [],
  );
});

test('two audits with equal totals and different inputs stay distinct', () => {
  const send = prepare(true);
  for (const prefix of ['old-', 'new-']) {
    if (prefix === 'new-') {
      send('gaps', {retry: 'Audit the other cases'});
      strategy(send);
    }
    send('audit', {
      spec,
      verify: verify.map(row => ({...row, id: prefix + row.id})),
    });
    send('generate', {});
    send('handoff', {notRun: 'No target access'});
    send('analysis', {byClaim: {C: 'Conflicting case'}, review: 'Inspect B'});
  }
  const {summary} = finish(send);
  assert.equal(summary.originalAudit?.conflicts, 1);
  assert.equal(summary.latestAudit?.conflicts, 1);
});

test('preserve the chosen technique and case-sensitive observation reference', () => {
  const calls: string[] = [];
  const send = session(request => {
    const result = calculate(request);
    if ('entries' in result) {
      calls.push('plan');
      const check = result.entries[0].checks[0];
      assert.equal(check.technique, 'Partition by plan');
    }
    if ('actual' in request) {
      calls.push('handoff');
      const {observations} = handoff(request).full;
      assert.equal(observations[0].source, 'Run-A/Result.JSON');
    }
    return result;
  });
  send('sources', sources);
  send('requirements', {items: [requirement]});
  send('claims', {items: [claim]});
  strategy(send);
  const generated = send('generate', {spec});
  assert.ok('result' in generated && isRecord(generated.result));
  const {suiteId, snapshotId} = generated.result;
  send('handoff', {
    suiteId,
    snapshotId,
    actual: {'TC-001': 'basic'},
    observationSource: 'Run-A/Result.JSON',
  });
  assert.deepEqual(calls, ['plan', 'handoff']);
});

test('a retry cannot supply a missing claim for the original cases', () => {
  for (const missing of [true, false]) {
    const send = session();
    const ids = ['C', 'D'];
    send('sources', {...sources, existing: true});
    send('requirements', {items: [requirement]});
    send('claims', {
      items: ids.map(id => ({
        ...claim,
        id,
        statement: id === 'C' ? 'Read access' : 'Write access',
      })),
    });
    for (const retry of [false, true]) {
      if (retry) send('gaps', {retry: 'Check the revised mapping'});
      strategy(send, ids);
      const claimIds = missing && !retry ? ['C'] : ids;
      send('audit', {
        spec: {...spec, rules: [{expected: 'basic', claimIds}]},
        verify: verify.map(row => ({...row, expected: 'basic'})),
      });
      const generated = send('generate', {});
      assert.ok('result' in generated && isRecord(generated.result));
      const {suiteId, snapshotId} = generated.result;
      send('handoff', {
        suiteId,
        snapshotId,
        actual: {'TC-001': 'basic', 'TC-002': 'basic'},
        observationSource: 'Both cases',
      });
      send('analysis', {
        byClaim: {C: 'Read checked', D: 'Write checked'},
        review: 'Reviewed mappings',
      });
    }
    const {remaining, summary} = finish(send);
    assert.deepEqual(
      remaining,
      missing ? ['Review gaps in the supplied tests'] : [],
    );
    assert.equal(summary.originalAudit?.mappedClaims, missing ? 1 : 2);
    if (missing) assert.equal(summary.latestAudit?.mappedClaims, 2);
  }
});

test('review reports separate excluded counts in original and generated coverage', () => {
  const send = prepare(true);
  const fields = ['plan', 'market'].map(name => ({
    name,
    type: 'enum',
    values: ['A', 'B'],
  }));
  send('audit', {
    spec: {...spec, fields, exclude: [{plan: 'A', market: 'B'}]},
    verify: [{id: 'one', input: {plan: 'A', market: 'A'}, expected: 'basic'}],
  });
  send('generate', {});
  send('handoff', {notRun: 'Coverage comparison'});
  send('analysis', {
    byClaim: {C: 'Compared access coverage'},
    review: 'One excluded pair',
  });
  const {summary} = finish(send);
  for (const counts of [summary.originalAudit, summary.generation]) {
    assert.equal(counts?.totalTuples, 3);
    assert.equal(counts?.excludedTuples, 1);
  }
});
