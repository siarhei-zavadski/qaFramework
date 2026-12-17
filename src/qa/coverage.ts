/** @fileoverview Measure coverage for the supplied set of rows. */

import type {Spec, Rule} from '../model/spec.ts';
import type {Value, Confidence, Row, Domains} from '../model/values.ts';
import {excludedBy} from '../design/generate.ts';
import {uncoveredRules} from '../design/rules.ts';
import {report} from '../design/tuples.ts';

export interface Finding {
  severity: 'error' | 'warning' | 'gap';
  message: string;
  id?: string;
  expected?: Value;
  actual?: Value;
  declared?: Value;
  claimIds?: string[];
  confidence?: Confidence;
}

/** Count uncovered tuples and rules for the rows that the caller selected. */
export function measure(
  spec: Spec,
  domains: Domains,
  rows: Row[],
  limit?: number,
) {
  const coverage = report(
    domains,
    rows,
    spec.strength,
    excludedBy(spec, domains),
    limit,
  );
  return {
    strength: coverage.strength,
    totalTuples: coverage.totalTuples,
    excludedTuples: coverage.excludedTuples,
    uncovered: coverage.uncovered,
    uncoveredCount: coverage.uncoveredCount ?? coverage.uncovered.length,
    lowerBound: coverage.lowerBound,
    totalRules: spec.rules.length,
    uncoveredRules: uncoveredRules(spec, rows).map(
      rule => spec.rules.indexOf(rule) + 1,
    ),
  };
}

/** Restrict rules and cases to the claims supported by this snapshot. */
export function applyEvidence(
  rules: Pick<Rule, 'claimIds' | 'confidence'>[],
  confirmed: ReadonlySet<string>,
) {
  for (const rule of rules) {
    if (rule.confidence && rule.confidence !== 'confirmed') continue;
    if (!rule.claimIds?.length || rule.claimIds.some(id => !confirmed.has(id)))
      rule.confidence = 'unknown';
  }
}
