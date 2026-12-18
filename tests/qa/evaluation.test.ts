/** @fileoverview Blind requests and scoring. */

import assert from 'node:assert/strict';
import {prompts as promptsForEval, score} from '../../src/evaluate.ts';
import {readJson} from '../../src/spec.ts';
import {record} from '../plugin.ts';

// The blind request feed has no keys. Score annotated trials, including errors.
const questions = promptsForEval();
assert.equal(questions.length, 17);
assert.ok(questions.every(t => Object.keys(t).join(',') === 'id,request'));
const rubric = readJson('evals/rubric.json');
assert.ok(Array.isArray(rubric));
const annotated = rubric.map(rule => ({
  ...record(rule),
  calls: [],
  reads: ['requirements'],
  contextChars: 120,
  violations: [],
}));
const trial = {model: 'synthetic', version: 'a', results: annotated};
const seeded = {
  ...trial,
  version: 'b',
  results: annotated.map((answer, i) =>
    i === 1
      ? {
          ...answer,
          verdict: 'pass',
          claims: [],
          findings: ['invented'],
          techniques: [],
          calls: ['unrelated'],
          reads: ['requirements', 'requirements'],
          contextChars: null,
        }
      : answer,
  ),
};
const [exactScore, badScore] = score([trial, seeded]);
const invented = score([
  {...trial, results: [{...annotated[0], claims: ['invented-rule']}]},
])[0];
assert.equal(invented.totals.unsupportedClaims, 1);
assert.equal(invented.totals.correct, 0);
assert.ok(exactScore.passed && !badScore.passed);
assert.equal(badScore.totals.falseApprovals, 1);
assert.equal(badScore.totals.missedFindings, 2);
assert.equal(badScore.totals.falsePositives, 1);
assert.equal(badScore.totals.missingClaims, 2);
assert.equal(badScore.totals.missedTechniques, 1);
assert.equal(badScore.totals.unnecessaryCalls, 1);
assert.equal(badScore.totals.repeatedReads, 1);
assert.equal(badScore.totals.contextChars, null);
assert.equal(exactScore.totals.contextChars, 120 * questions.length);
assert.equal(score([{...trial, results: annotated.slice(1)}])[0].passed, false);
assert.throws(
  () => score([{...trial, results: [...annotated, annotated[0]]}]),
  /duplicate ID/,
);
assert.throws(() => score([{...trial, results: [{id: 'bad'}]}]), /unknown ID/);
