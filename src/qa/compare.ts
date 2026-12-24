/** @fileoverview Compare observations against a generated suite. */

import {createHash} from 'node:crypto';
import {VERSION} from '../version.ts';
import {parseSpec} from '../model/spec.ts';
import {isRecord, isValue, type Value} from '../model/values.ts';
import {paramsFromSpec} from '../design/inputs.ts';
import {generateSuite, maskWarnings} from '../design/generate.ts';
import {outcomeOf} from '../design/rules.ts';
import {applyEvidence, measure, type Finding} from './coverage.ts';

/** Increment when samples or outcomes change without a release version bump. */
export const GENERATOR_REVISION = 2;

/** Generate checks and compare only the observations supplied by the caller. */
export function check(
  input: unknown,
  limit?: number,
  confirmed?: ReadonlySet<string>,
) {
  if (!isRecord(input) || !Object.hasOwn(input, 'spec')) {
    throw new Error('check: provide an inline spec object');
  }
  for (const key of Object.keys(input)) {
    if (!['spec', 'actual', 'suiteId', 'revision'].includes(key)) {
      throw new Error(`check: unknown argument ${key}`);
    }
  }
  const {actual = {}} = input;
  if (!isRecord(actual)) {
    throw new Error('actual: expected an object keyed by case ID');
  }
  const spec = parseSpec(input.spec);
  if (
    input.revision !== undefined &&
    (typeof input.revision !== 'string' || !input.revision.trim())
  )
    throw new Error('revision: expected a non-empty string');
  const suiteId = createHash('sha256')
    .update(
      JSON.stringify([VERSION, GENERATOR_REVISION, input.revision, input.spec]),
    )
    .digest('hex');
  if (input.suiteId !== undefined && input.suiteId !== suiteId)
    throw new Error(
      'suiteId: spec, revision or generator changed. Generate again before comparing observations.',
    );
  const {
    cases,
    domains,
    base: suiteBase,
  } = generateSuite(paramsFromSpec(spec), spec);
  if (confirmed) applyEvidence(cases, confirmed);
  const observations = new Map<string, Value>();
  for (const [id, value] of Object.entries(actual)) {
    if (!isValue(value)) {
      throw new Error(`actual.${id}: expected a JSON scalar`);
    }
    observations.set(id, value);
  }

  const observedCount = observations.size;
  const rows = cases.filter(test => test.valid).map(test => test.input);
  const coverage = measure(spec, domains, rows, limit);
  const negative = cases.length - rows.length;
  const findings: Finding[] = [];
  let mismatches = 0;
  let inconclusive = 0;
  for (const test of cases) {
    if (!observations.size) break;
    const {id, expected, claimIds, confidence} = test;
    const observed = observations.get(id);
    if (observed === undefined) continue;
    observations.delete(id);
    if (confidence && confidence !== 'confirmed') {
      inconclusive++;
      findings.push({
        severity: 'gap',
        message:
          'Observation retained. The source does not confirm the expected result.',
        id,
        confidence,
        actual: observed,
        claimIds,
      });
      continue;
    }
    if (observed === expected) continue;
    mismatches++;
    findings.push({
      severity: 'error',
      message: 'Observed result differs from the expected result.',
      id,
      expected,
      actual: observed,
      ...(claimIds && {claimIds}),
    });
  }
  if (observations.size)
    throw new Error(`actual: unknown case ${observations.keys().next().value}`);
  if (coverage.uncoveredCount || coverage.uncoveredRules.length) {
    findings.push({
      severity: 'gap',
      message: 'The generated cases do not cover the full spec.',
    });
  }
  if (!rows.length) {
    findings.push({
      severity: 'warning',
      message: 'No positive case is possible. Review the exclusions.',
    });
  }
  const negativeBase = negative
    ? {input: suiteBase, ...outcomeOf(spec, suiteBase)}
    : undefined;
  if (negativeBase && confirmed) applyEvidence([negativeBase], confirmed);
  for (const message of maskWarnings(spec, rows, negativeBase?.input)) {
    findings.push({severity: 'warning', message});
  }
  const unobserved = cases.length - observedCount;
  if (unobserved) {
    findings.push({
      severity: 'gap',
      message: `No observations for ${unobserved} of ${cases.length} cases.`,
    });
  }
  return {
    suiteId,
    ...(input.revision !== undefined && {revision: input.revision}),
    ...(observedCount && {
      binding: input.suiteId === undefined ? 'unbound' : 'matched',
    }),
    summary: {
      positive: rows.length,
      negative,
      observed: observedCount,
      matched: observedCount - mismatches - inconclusive,
      ...(inconclusive && {inconclusive}),
      mismatches,
      unobserved,
    },
    findings,
    coverage,
    ...(negativeBase && {negativeBase}),
    cases,
  };
}
