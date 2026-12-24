/** @fileoverview Replay 0.7.2 reports from before the decimal formula fix. */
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
