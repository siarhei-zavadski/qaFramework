/** @fileoverview Audit existing cases and compare supplied observations. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {audit, check} from '../../src/workflow.ts';
import {parseSpec} from '../../src/spec.ts';
import {guideExample} from '../guide.ts';
import {
  inlineSpec,
  inlineRequest,
  mappedRequest,
  longAudit,
} from '../requests.ts';
import {entry} from '../plugin.ts';

// Observations are keyed by ID. The representative must precede the edges.
const ordered = check({
  spec: {fields: [{name: 'quantity', type: 'number', min: 1, max: 5}]},
});
assert.deepEqual(
  ordered.cases
    .filter(test => test.valid)
    .map(test => [test.id, test.input.quantity]),
  [
    ['TC-001', 3],
    ['TC-002', 1],
    ['TC-003', 5],
  ],
);
assert.deepEqual(ordered.negativeBase?.input, {quantity: 3});

// Portable hosts can use a prompt or a tool without a workspace. The same
// request works from stdin. Only supplied observations count as comparisons.
const designed = check({spec: inlineSpec});
assert.deepEqual(designed.negativeBase, {
  input: {plan: 'free'},
  expected: 'basic',
});
assert.equal(designed.summary.observed, 0);
assert.equal(designed.summary.unobserved, 3);
assert.deepEqual(designed.coverage.uncovered, []);
assert.deepEqual(designed.coverage.uncoveredRules, []);
assert.deepEqual(
  designed.cases.map(test => test.expected),
  ['basic', 'premium', 'invalid'],
);
const checked = check(inlineRequest);
assert.deepEqual(checked.summary, {
  positive: 2,
  negative: 1,
  observed: 2,
  matched: 1,
  mismatches: 1,
  unobserved: 1,
});
assert.equal(checked.findings[0].severity, 'error');
assert.equal(checked.findings[0].id, 'TC-001');
assert.equal(checked.findings[0].expected, 'basic');
assert.equal(checked.findings[0].actual, null);
assert.equal(checked.findings[1].severity, 'gap');
assert.throws(
  () => check({spec: inlineSpec, actual: {unknown: true}}),
  /unknown case/,
);
assert.throws(
  () => check({spec: inlineSpec, adapter: 'x.mjs'}),
  /unknown argument/,
);
assert.throws(
  () => check({spec: inlineSpec, actual: {'TC-001': []}}),
  /JSON scalar/,
);
// Sparse observations still follow suite order, and all IDs must resolve.
const reversed = check({
  spec: inlineSpec,
  actual: {'TC-002': null, 'TC-001': false},
});
assert.deepEqual(
  reversed.findings.filter(f => f.severity === 'error').map(f => f.id),
  ['TC-001', 'TC-002'],
);
assert.throws(
  () => check({spec: inlineSpec, actual: {'TC-001': null, unknown: true}}),
  /unknown case unknown/,
);
const inlineCli = spawnSync(process.execPath, [entry, 'check'], {
  input: JSON.stringify(inlineRequest),
  encoding: 'utf8',
});
assert.equal(inlineCli.status, 0, inlineCli.stderr);
assert.deepEqual(JSON.parse(inlineCli.stdout), checked);
// Execute the examples that a model sees, including distinct sources for
// assertions and observations. A generated suite cannot fill an audit gap.
const threshold = guideExample('requirements');
const thresholdCases = check({spec: threshold}).cases;
for (const quantity of [9, 10, 11]) {
  const test = thresholdCases.find(test => test.input.quantity === quantity);
  assert.ok(test);
  assert.equal(test.expected, quantity > 10 ? 'reject' : 'accept');
  assert.deepEqual(test.claimIds, quantity > 10 ? ['R2'] : ['R1']);
  const mismatch = check({spec: threshold, actual: {[test.id]: 'other'}})
    .findings[0];
  assert.deepEqual(mismatch.claimIds, test.claimIds);
}
assert.ok(thresholdCases.some(test => !test.valid && !test.claimIds));
const existing = audit({
  spec: threshold,
  verify: [{id: 'C8', input: {quantity: 8}, expected: 'accept'}],
});
assert.deepEqual(existing.trace, [{id: 'C8', claimIds: ['R1']}]);
assert.deepEqual(existing.coverage.uncoveredRules, [2]);
assert.ok(existing.coverage.uncovered.includes('quantity=11'));
assert.ok(
  existing.findings.some(f => f.severity === 'warning' && f.id === 'C8'),
);
const mapped = audit(mappedRequest);
assert.deepEqual(mapped.summary, {
  supplied: 1,
  included: 1,
  skipped: 0,
  compared: 1,
  conflicts: 1,
});
assert.deepEqual(mapped.trace, [{id: 'C17', claimIds: ['R2']}]);
assert.deepEqual(mapped.coverage.uncoveredRules, [1]);
assert.equal(mapped.findings[0].declared, 'premium');
assert.equal(mapped.findings[0].expected, 'basic');
assert.equal(mapped.findings[0].id, 'C17');
assert.ok(!('actual' in mapped.findings[0]) && !('cases' in mapped));
assert.throws(() => audit({...mappedRequest, actual: {}}), /cannot combine/);
const caseRow = {id: 'C20', input: {plan: 'free'}};
for (const verify of [
  null,
  'suite.json',
  [{}],
  [caseRow, caseRow],
  [{...caseRow, input: {plan: []}}],
  [{...caseRow, actual: 'wrong'}],
  [{...caseRow, expected: {}}],
  [{...caseRow, input: {typo: true}}],
]) {
  assert.throws(() => audit({spec: inlineSpec, verify}), /verify/);
}
const incomplete = audit({
  spec: inlineSpec,
  verify: [caseRow, {id: 'C21', input: {}}, {id: 'C22', input: {plan: '?'}}],
});
assert.deepEqual(incomplete.summary, {
  supplied: 3,
  included: 1,
  skipped: 2,
  compared: 0,
  conflicts: 0,
});
assert.deepEqual(incomplete.coverage.uncoveredRules, [1]);
assert.deepEqual(
  audit({spec: inlineSpec, verify: []}).coverage.uncoveredRules,
  [1, 2],
);
const combinations = {
  fields: [
    {name: 'branch', type: 'enum', values: ['main', 'feature']},
    {name: 'kind', type: 'enum', values: ['push', 'review']},
  ],
  exclude: [{branch: 'main', kind: 'review'}],
  rules: [
    {
      when: {branch: 'main', kind: 'push'},
      expected: 'publish',
      claimIds: ['R1', 'R2'],
    },
    {expected: 'skip', claimIds: ['R3']},
  ],
};
const forbidden = audit({
  spec: combinations,
  verify: [{id: 'P1', input: {branch: 'main', kind: 'review'}}],
});
assert.equal(forbidden.summary.skipped, 1);
assert.deepEqual(forbidden.coverage.uncoveredRules, [1, 2]);
assert.deepEqual(
  check({spec: combinations}).cases.find(test => test.expected === 'publish')
    ?.claimIds,
  ['R1', 'R2'],
);
for (const claimIds of [
  null,
  [],
  [''],
  ['  '],
  [' R1'],
  [3],
  ['R1', 'R1'],
  'R1',
]) {
  assert.throws(
    () => parseSpec({...inlineSpec, rules: [{expected: 'basic', claimIds}]}),
    /claimIds/,
  );
}
const formulaAudit = audit({
  spec: {
    fields: [{name: 'quantity', type: 'number', min: 1, max: 10}],
    rules: [{expected: '=quantity * 2', claimIds: ['R1']}],
  },
  verify: [{id: 'C2', input: {quantity: 2}, expected: '4'}],
});
assert.equal(
  formulaAudit.findings.find(f => f.severity === 'error')?.expected,
  4,
);
const auditCli = spawnSync(process.execPath, [entry, 'check'], {
  input: JSON.stringify(mappedRequest),
  encoding: 'utf8',
});
assert.equal(auditCli.status, 0, auditCli.stderr);
assert.deepEqual(JSON.parse(auditCli.stdout), mapped);

// The same invalid models must be caught before a case is blamed.
const shadowedAudit = {...inlineSpec, rules: [...inlineSpec.rules].reverse()};
const emptyDomain = {
  fields: [
    {name: 'a', type: 'enum', values: ['x'], invalid: []},
    {name: 'b', type: 'enum', values: ['y'], invalid: []},
  ],
  exclude: [{a: 'x', b: 'y'}],
};
for (const operation of [check, audit]) {
  const request = operation === audit ? {verify: []} : {};
  assert.throws(
    () => operation({spec: shadowedAudit, ...request}),
    /rule 2.*can never match/,
  );
  const empty = operation({spec: emptyDomain, ...request});
  assert.equal(empty.coverage.totalTuples, 0);
  assert.ok(
    empty.findings.some(
      f => f.severity === 'warning' && f.message.includes('No positive case'),
    ),
  );
}
// Only the audited interior input exposes this fault. It has no assertion.
const interiorFault = {
  fields: [{name: 'x', type: 'number', min: 0, max: 10}],
  rules: [{expected: '=1/(x-3)'}],
};
assert.doesNotThrow(() => check({spec: interiorFault}));
assert.throws(
  () => audit({spec: interiorFault, verify: [{id: 'three', input: {x: 3}}]}),
  /not a finite number/,
);
// Strength one covers (0,0) and (1,1). The first declared EPs give
// the distinct negative base (1,0) where this formula is undefined.
const baseFault = {
  strength: 1,
  fields: [
    {
      name: 'x',
      type: 'number',
      partitions: [
        {label: 'high', min: 1, max: 1},
        {label: 'low', min: 0, max: 0},
      ],
    },
    {name: 'y', type: 'enum', values: [0, 1]},
  ],
  rules: [{expected: '=1/(1-x+y)'}],
};
const baseSuite = [0, 1].map(n => ({
  id: 'B' + n,
  input: {x: n, y: n},
  expected: 1,
}));
assert.throws(() => check({spec: baseFault}), /not a finite number/);
assert.throws(
  () => audit({spec: baseFault, verify: baseSuite}),
  /not a finite number/,
);
const withoutFaults = {
  ...baseFault,
  fields: baseFault.fields.map(field => ({
    ...field,
    invalid: [],
    autoInvalid: false,
  })),
};
assert.equal(
  audit({spec: withoutFaults, verify: baseSuite}).coverage.uncoveredCount,
  0,
);
// A valid null EP declared ahead of a sorted numeric range must survive.
const nullableBase = {
  fields: [
    {
      name: 'x',
      type: 'number',
      partitions: [
        {label: 'none', values: [null]},
        {label: 'one', min: 1, max: 1},
      ],
      invalid: [],
      autoInvalid: false,
    },
    {name: 'y', type: 'enum', values: ['a'], invalid: ['b']},
  ],
  exclude: [{x: 'one', y: 'a'}],
};
const nullSuite = check({spec: nullableBase});
assert.deepEqual(nullSuite.negativeBase?.input, {x: null, y: 'a'});
assert.deepEqual(nullSuite.cases.find(t => !t.valid)?.input, {x: null, y: 'b'});
assert.equal(
  audit({spec: nullableBase, verify: [{id: 'C1', input: {x: null, y: 'a'}}]})
    .summary.included,
  1,
);
const badCalculation = {
  fields: [{name: 'x', type: 'number', min: 0, max: 1}],
  rules: [{expected: '=1/x'}],
};
assert.throws(() => check({spec: badCalculation}), /not a finite number/);
assert.throws(
  () =>
    audit({
      spec: badCalculation,
      verify: [{id: 'one', input: {x: 1}, expected: 1}],
    }),
  /not a finite number/,
);
for (const verify of [
  [],
  [{id: 'C17', input: {plan: 'free'}, expected: 'basic'}],
]) {
  const partial = audit({spec: inlineSpec, verify});
  assert.equal(partial.coverage.uncoveredCount, 2 - verify.length);
  assert.equal(partial.coverage.uncoveredRules.length, 2 - verify.length);
  assert.ok(
    !partial.findings.some(f => f.message.includes('No positive case')),
  );
}
const weakSuite = [
  {id: 'C17', input: {plan: 'free'}, expected: 'premium'},
  {id: 'C18', input: {plan: 'pro'}},
];
const weak = audit({spec: inlineSpec, verify: weakSuite});
assert.deepEqual(weak.coverage.uncoveredRules, []);
assert.deepEqual(weak.assertions, {
  correct: 0,
  unresolved: 1,
  rulesWithCorrectAssertions: 0,
  rulesWithoutCorrectAssertions: [1, 2],
});
assert.equal(weak.summary.conflicts, 1);
assert.deepEqual(
  audit({spec: inlineSpec, verify: [{...weakSuite[0], expected: 'basic'}]})
    .assertions.rulesWithoutCorrectAssertions,
  [1],
);
const zero = thresholdCases.find(c => c.input.quantity === 0);
const eleven = thresholdCases.find(c => c.input.quantity === 11);
assert.ok(zero && eleven);
const quantityComparison = check({
  revision: 'source-v1',
  suiteId: check({spec: threshold, revision: 'source-v1'}).suiteId,
  spec: threshold,
  actual: {[zero.id]: 'accept', [eleven.id]: 'accept'},
});
assert.equal(quantityComparison.binding, 'matched');
assert.equal(quantityComparison.summary.inconclusive, 1);
assert.equal(quantityComparison.summary.mismatches, 1);
assert.equal(
  quantityComparison.findings.find(f => f.id === zero.id)?.severity,
  'gap',
);
assert.equal(
  quantityComparison.findings.find(f => f.id === eleven.id)?.severity,
  'error',
);
const automatic = check({
  spec: {fields: [{name: 'quantity', type: 'number', min: 1, max: 10}]},
});
assert.ok(
  automatic.cases.some(
    c => c.input.quantity === 0 && c.confidence === 'unknown',
  ),
);
for (const confidence of ['assumed', 'conflicting', 'unknown']) {
  const spec = {
    fields: [{...inlineSpec.fields[0], invalidConfidence: confidence}],
    rules: [{expected: 'basic', confidence}],
  };
  const uncertain = check({
    spec,
    actual: {'TC-001': 'basic', 'TC-003': 'valid'},
  });
  assert.equal(uncertain.summary.matched, 0);
  assert.equal(uncertain.summary.mismatches, 0);
  assert.equal(uncertain.summary.inconclusive, 2);
  assert.equal(audit({spec, verify: weakSuite}).assertions.unresolved, 2);
}
assert.throws(
  () =>
    check({spec: {...inlineSpec, rules: [{expected: 'x', confidence: 'yes'}]}}),
  /confidence/,
);
assert.throws(
  () =>
    check({
      spec: {fields: [{...inlineSpec.fields[0], invalidConfidence: 'yes'}]},
    }),
  /invalidConfidence/,
);
const pinned = {...inlineRequest, revision: 'r1'};
const suiteId = check(pinned).suiteId;
assert.equal(check({...pinned, suiteId}).binding, 'matched');
assert.equal(checked.binding, 'unbound');
assert.throws(() => check({...pinned, suiteId, revision: 'r2'}), /suiteId/);
assert.throws(() => check({...pinned, suiteId, spec: threshold}), /suiteId/);
const fullAudit = audit(longAudit);
assert.ok(JSON.stringify(fullAudit).length > 100000);
