/** @fileoverview Claims, evidence and independent review. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {plan as assess} from '../../src/plan.ts';
import {boundedPlan} from '../../src/mcp/report.ts';
import {workflowGuide} from '../../src/guide.ts';
import {
  openPlan,
  primary,
  countCheck,
  countClaim,
  inventory,
  results,
  observedPlan,
  challenge,
  reviewed,
} from '../plan-request.ts';
import {entry} from '../plugin.ts';

// Reconcile inventory and dependencies without silently reusing results.
assert.equal(primary.checks[0].tool, 'inspect');
assert.equal(openPlan.verdict, 'unverified');
assert.equal(observedPlan.entries[0].checks[0].declared, 2);
assert.equal(
  assess({
    ...inventory,
    results,
    claims: [
      {...countClaim, checks: [{...countCheck, input: 'different event'}]},
    ],
  }).entries[0].checks[0].execution,
  'stale',
);
assert.equal(assess(reviewed).verdict, 'pass');
const large = Number.MAX_SAFE_INTEGER + 1;
for (const field of ['expected', 'assertion']) {
  const checks = [{...countCheck, [field]: large}];
  assert.throws(
    () => assess({...inventory, claims: [{...countClaim, checks}]}),
    /large integers as strings/,
  );
}
assert.throws(
  () => assess({...reviewed, results: [{...results[0], actual: -large}]}),
  /result.actual: supply large integers as strings/,
);
const expected = '9007199254740992';
const checks = [{...countCheck, expected, assertion: expected}];
const ids = {...inventory, claims: [{...countClaim, checks}]};
const key = assess(ids).entries[0].checks[0].key;
const different = {...results[0], key, actual: '9007199254740993'};
assert.equal(
  assess({...ids, results: [different]}).entries[0].checks[0].execution,
  'mismatch',
);
assert.equal(
  assess({...reviewed, revision: 'r2'}).entries[0].checks[0].execution,
  'stale',
);
assert.equal(
  assess({...reviewed, challenges: [{...challenge, mode: 'self-review'}]})
    .verdict,
  'unverified',
);
assert.equal(
  assess({...reviewed, challenges: [{...challenge, outcome: 'gap'}]}).verdict,
  'revise',
);
assert.equal(
  assess({...reviewed, results: [{...results[0], actual: 1}]}).verdict,
  'revise',
);
assert.equal(
  assess({
    ...reviewed,
    results: [{...results[0], evidence: 'replacement trace'}],
  }).verdict,
  'unverified',
);
assert.equal(
  assess({...reviewed, claims: [{...countClaim, confidence: 'unknown'}]})
    .verdict,
  'unverified',
);
assert.equal(
  assess({
    ...reviewed,
    claims: [{...countClaim, checks: [{...countCheck, assertion: 1}]}],
  }).verdict,
  'revise',
);
const viewer = {
  id: 'reader',
  provides: ['distinct-count'],
  authorized: true,
  readOnly: true,
};
const denied = {...viewer, id: 'no', authorized: false};
const inspect = {...viewer, id: 'inspect'};
const replay = {...reviewed, previous: assess(reviewed).snapshot};
const [{id: priorId, fingerprint, selections}] = replay.previous;
assert.equal(
  assess({...reviewed, previous: [{id: priorId, fingerprint}]}).verdict,
  'pass',
);
for (const invalid of [
  [...selections, ...selections],
  [{...selections[0], generation: -1}],
  [{...selections[0], generation: 1.5}],
]) {
  const previous = [{id: priorId, fingerprint, selections: invalid}];
  assert.throws(
    () => assess({...reviewed, previous}),
    /duplicate ID|generation/,
  );
}
assert.deepEqual(
  assess({...replay, capabilities: [inspect, viewer]}).focus,
  [],
);
for (const capabilities of [
  [{...inspect, readOnly: false}],
  [{...inspect, authorized: false}],
  [viewer],
]) {
  const updated = assess({...replay, capabilities});
  assert.equal(updated.entries[0].checks[0].execution, 'stale');
  assert.equal(updated.summary.withCurrentResults, 0);
  assert.equal(updated.entries[0].review, null);
  assert.equal(updated.verdict, 'unverified');
  assert.deepEqual(updated.focus, ['C1']);
  // The tool can change while its check or its entire claim is omitted.
  for (const id of ['C1', 'other']) {
    for (const previous of [replay.previous, updated.snapshot]) {
      const omitted = assess({
        ...inventory,
        capabilities,
        claims: [{...countClaim, id, checks: []}],
        previous,
      });
      const reintroduced = assess({...reviewed, previous: omitted.snapshot});
      assert.equal(reintroduced.entries[0].checks[0].execution, 'stale');
      assert.equal(reintroduced.entries[0].review, null);
      assert.equal(reintroduced.verdict, 'unverified');
    }
  }
  const restored = assess({...reviewed, previous: updated.snapshot});
  const restoredCheck = restored.entries[0].checks[0];
  assert.equal(restoredCheck.execution, 'stale');
  assert.equal(restored.verdict, 'unverified');
  assert.equal(restored.entries[0].review, null);
  const repeated = {
    ...inventory,
    previous: restored.snapshot,
    results: [{...results[0], key: restoredCheck.key, evidence: 'new run'}],
  };
  const observed = assess(repeated);
  assert.equal(observed.entries[0].checks[0].execution, 'matched');
  assert.equal(
    assess({
      ...repeated,
      previous: observed.snapshot,
      challenges: [{...challenge, key: observed.entries[0].reviewKey}],
    }).verdict,
    'pass',
  );
}
assert.equal(
  assess({
    ...inventory,
    capabilities: [denied, {...viewer, id: 'writer', readOnly: false}, viewer],
  }).entries[0].checks[0].tool,
  'reader',
);
assert.ok(
  assess({...inventory, capabilities: [denied]}).entries[0].gaps.includes(
    'C1-count: need distinct-count',
  ),
);
const downstream = {
  ...countClaim,
  id: 'C2',
  checks: [{...countCheck, id: 'C2-count'}],
  dependsOn: ['C1'],
};
const unmapped = {...countClaim, id: 'C3', risk: 'low', checks: []};
const linked = {...reviewed, claims: [unmapped, downstream, countClaim]};
const prior = assess(linked);
assert.equal(prior.entries[0].id, 'C2');
assert.equal(prior.summary.withChecks, 2);
assert.equal(prior.summary.withCurrentResults, 1);
assert.equal(prior.summary.verified, 1);
assert.deepEqual(assess({...linked, previous: prior.snapshot}).focus, [
  'C2',
  'C3',
]);
const modified = assess({
  ...linked,
  previous: prior.snapshot,
  claims: [{...countClaim, source: 'amended'}, downstream, unmapped],
});
assert.deepEqual(
  modified.entries
    .filter(c => c.changed)
    .map(c => c.id)
    .sort(),
  ['C1', 'C2'],
);
assert.notEqual(
  prior.entries[0].checks[0].key,
  modified.entries.find(c => c.id === 'C2')?.checks[0].key,
);
const removedPlan = assess({...reviewed, previous: prior.snapshot});
assert.equal(removedPlan.verdict, 'unverified');
assert.equal(JSON.parse(boundedPlan(removedPlan, 512)).omittedRemoved, 2);
assert.deepEqual(removedPlan.removed.sort(), ['C2', 'C3']);
assert.equal(
  assess({...reviewed, previous: removedPlan.snapshot}).verdict,
  'unverified',
);
for (const claims of [
  [],
  [countClaim, countClaim],
  [downstream],
  [{...countClaim, dependsOn: ['C1']}],
  [countClaim, {...countClaim, id: 'C2'}],
]) {
  assert.throws(
    () => assess({...inventory, claims}),
    /cycle|dependency|duplicate|at least/,
  );
}
assert.throws(
  () => assess({...inventory, results: [{...results[0], id: 'missing'}]}),
  /unknown check/,
);
for (const [args, expected] of [
  [['guide'], workflowGuide()],
  [['guide', 'section', 'fields'], workflowGuide('auto', 'fields')],
] as const) {
  const output = spawnSync(process.execPath, [entry, ...args], {
    encoding: 'utf8',
  });
  assert.equal(output.stdout.trim(), expected);
}
assert.ok(workflowGuide().length <= 3303);
const planCli = spawnSync(process.execPath, [entry, 'plan'], {
  input: JSON.stringify(reviewed),
  encoding: 'utf8',
});
assert.equal(planCli.status, 0, planCli.stderr);
assert.deepEqual(JSON.parse(planCli.stdout), assess(reviewed));

const prerequisite = {...countClaim, risk: 'low'};
for (const claims of [
  [downstream, prerequisite],
  [prerequisite, downstream],
]) {
  assert.deepEqual(assess({...inventory, claims}).focus, ['C1', 'C2']);
}
assert.deepEqual(
  assess({...inventory, claims: [prerequisite, {...downstream, dependsOn: []}]})
    .focus,
  ['C2', 'C1'],
);

// Propagate urgency across two edges, keeping an independent low risk last.
const middle = {
  ...countClaim,
  id: 'M',
  risk: 'low',
  dependsOn: ['C1'],
  checks: [],
};
assert.deepEqual(
  assess({
    ...inventory,
    claims: [unmapped, prerequisite, middle, {...downstream, dependsOn: ['M']}],
  }).focus,
  ['C1', 'M', 'C2', 'C3'],
);

function reviewedChain(claims: (typeof countClaim)[]) {
  const observations: typeof results = [];
  const challenges: (typeof challenge)[] = [];
  const request = {...inventory, claims, results: observations, challenges};
  for (const {id} of claims) {
    const check = assess(request).entries.find(c => c.id === id)?.checks[0];
    assert.ok(check);
    observations.push({...results[0], id: check.id, key: check.key});
    const observed = assess(request).entries.find(c => c.id === id);
    assert.ok(observed);
    challenges.push({...challenge, id, key: observed.reviewKey});
  }
  return request;
}

// Restoring C2 reuses its unchanged fingerprint, but C3 still needs C1 first.
const pair = [prerequisite, {...downstream, risk: 'low'}];
const original = assess(reviewedChain(pair));
const amended = assess({
  ...inventory,
  claims: [{...prerequisite, source: 'amended'}],
  previous: original.snapshot,
});
const urgent = {
  ...countClaim,
  id: 'C3',
  dependsOn: ['C2'],
  checks: [{...countCheck, id: 'C3-count'}],
};
const restored = assess({
  ...reviewedChain([...pair, urgent]),
  previous: amended.snapshot,
});
assert.equal(restored.verdict, 'pass');
assert.deepEqual(restored.focus, ['C1', 'C3']);
