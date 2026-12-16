/** @fileoverview Claims, evidence and independent review. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {plan as assess} from '../../src/plan.ts';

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
  [['guide', 'brief'], workflowGuide('brief')],
  [['guide', 'section', 'fields'], workflowGuide('auto', 'fields')],
] as const) {
  const output = spawnSync(process.execPath, [entry, ...args], {
    encoding: 'utf8',
  });
  assert.equal(output.stdout.trim(), expected);
}
assert.ok(
  workflowGuide('brief').length < 2000 && workflowGuide().length <= 3303,
);
const planCli = spawnSync(process.execPath, [entry, 'plan'], {
  input: JSON.stringify(reviewed),
  encoding: 'utf8',
});
assert.equal(planCli.status, 0, planCli.stderr);
assert.deepEqual(JSON.parse(planCli.stdout), assess(reviewed));
