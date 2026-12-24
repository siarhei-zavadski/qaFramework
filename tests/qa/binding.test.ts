/** @fileoverview Replay 0.7.2 reports after formula and decision table fixes. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {check} from '../../src/qa/compare.ts';
import {handoff} from '../../src/qa/handoff.ts';

const request = {
  revision: 'r1',
  sources: [{id: 'S', available: true, version: 'v1'}],
  claims: [
    {
      id: 'C',
      sourceIds: ['S'],
      statement: 'Check the amount',
      confidence: 'confirmed',
    },
  ],
  spec: {
    fields: [{name: 'amount', type: 'number', min: 1, max: 5}],
    rules: [{expected: '=floor(10.01 - 10 - 0.01, 0.01)', claimIds: ['C']}],
  },
};

test('reject observations for the same case ID with an earlier expected result', () => {
  // The earlier generator expected -0.01 for TC-001.
  const suiteId =
    'c0fabd8646ac76497765ef454b87452d0438f3ffb95ae1eb0ecf31c0f4a783af';
  const snapshotId =
    'e5864b0e004527437f4903c93b488197ef1f31df4e1b58c9d38b97c7daedc6f4';
  const {spec, revision} = request;
  const actual = {'TC-001': 0};
  assert.equal(check({spec, revision}).cases[0].expected, 0);
  assert.throws(() => check({spec, revision, actual, suiteId}), /suiteId/);
  assert.throws(
    () => handoff({...request, actual, snapshotId}),
    /Snapshot mismatch/,
  );
});

test('reject an earlier audit snapshot when formula evaluation changes', () => {
  const audit = {
    ...request,
    verify: [{id: 'A', input: {amount: 3}, expected: 0}],
  };
  const snapshotId =
    '703fbbce9ce5422cdc08ddc31d93e6b859d531c6ae490d44d0faf01d33cbcece';
  const {full} = handoff(audit);
  assert.equal(full.counts.errors, 0);
  assert.throws(() => handoff({...audit, snapshotId}), /Snapshot mismatch/);
  assert.equal(
    handoff({...audit, snapshotId: full.snapshotId}).full.snapshotId,
    full.snapshotId,
  );
});

test('reject observations from before the decision table fallback fix', () => {
  const spec = {
    fields: [...'ABCD'].map(name => ({
      name,
      type: 'enum',
      values: ['x', 'y', 'z'],
      invalid: [],
    })),
    exclude: [{A: 'x', D: 'x'}],
    rules: [
      {when: {A: 'x'}, expected: 'first'},
      {when: {A: 'y', B: 'x', C: 'z'}, expected: 'second'},
      {expected: 'rest'},
    ],
  };
  const table = {spec, revision: 'r1'};
  // f009de8 (0.7.2, generator revision 2) omitted xxzy and used TC-015 for zxzx.
  const suiteId =
    'c2acfaf5b6f7b400aee05752627d09972c04e95028ab5927f721e02fe388de72';
  const snapshotId =
    '97ac57c6491648c301ec9819ac204ce9514fcc1f8e05ba4bb8a4acb15f95803b';
  const actual = {'TC-015': 'rest'};
  assert.throws(() => check({...table, actual, suiteId}), /suiteId/);
  assert.throws(
    () => handoff({...table, actual, snapshotId}),
    /Snapshot mismatch/,
  );

  const fresh = check(table);
  const moved = fresh.cases.find(
    ({input}) => input.A === 'x' && input.B === 'x' && input.C === 'z',
  );
  assert.ok(moved);
  const replay = handoff({
    ...table,
    actual: {[moved.id]: 'first'},
    suiteId: fresh.suiteId,
    snapshotId: handoff(table).full.snapshotId,
  });
  assert.equal(replay.full.binding, 'matched');
  assert.equal(replay.full.counts.errors, 0);
});
