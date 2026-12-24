/** @fileoverview Measure coverage for the supplied set of rows. */

import {
  boundIndex,
  gridPoint,
  type Spec,
  type Rule,
  type Field,
} from '../model/spec.ts';
import type {Value, Confidence, Row, Domains} from '../model/values.ts';
import {excludedBy} from '../design/generate.ts';
import {matchedRules} from '../design/rules.ts';
import {report, type Excluded} from '../design/tuples.ts';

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

/** Check the edge and its neighbours independently of the generated samples. */
function boundaryPoints(field: Field, excluded?: Excluded) {
  const {name, step, partitions} = field;
  const points = new Set<number>();
  const outside = new Set<number>();
  let skipped = 0;
  for (const {valid, min, max} of partitions) {
    // Exclusions depend on partition labels. Use an actual domain sample.
    const sample = min ?? max;
    if (!valid || sample === undefined || excluded?.({[name]: sample}))
      continue;
    for (const edge of new Set([min, max])) {
      if (edge === undefined) continue;
      const unit = boundIndex(field, edge);
      if (!Number.isSafeInteger(Number(unit))) {
        skipped++;
        continue;
      }
      let incomplete = false;
      for (const index of [unit - 1n, unit, unit + 1n]) {
        const value = gridPoint(index, step);
        if (!Number.isSafeInteger(Number(index)) || value === undefined) {
          incomplete = true;
          continue;
        }
        if (
          (min !== undefined && value < min) ||
          (max !== undefined && value > max)
        )
          outside.add(value);
        else points.add(value);
      }
      if (incomplete) skipped++;
    }
  }
  // An adjacent range contributes its own edge. A valid set has no edges.
  if (outside.size) {
    for (const {valid, values} of partitions) {
      if (!valid || !values || excluded?.({[name]: values[0]})) continue;
      for (const value of values)
        if (typeof value === 'number' && outside.has(value)) points.add(value);
    }
  }
  return {points, skipped};
}

/** One hit per feasible field/value, regardless of assertions or execution. */
function boundaryNeighbours(spec: Spec, rows: Row[], excluded?: Excluded) {
  const missing: Array<{field: string; value: number}> = [];
  let total = 0;
  let covered = 0;
  let skipped = 0;
  for (const field of spec.fields) {
    if (field.type !== 'number') continue;
    const targets = boundaryPoints(field, excluded);
    skipped += targets.skipped;
    const points = targets.points;
    total += points.size;
    for (const row of rows) {
      if (!points.size) break;
      const value = row[field.name];
      if (typeof value === 'number' && points.delete(value)) covered++;
    }
    if (field.name.length > 128) continue;
    for (const value of points) {
      if (missing.length === 5) break;
      missing.push({field: field.name, value});
    }
  }
  return {
    total,
    covered,
    missing,
    omitted: total - covered - missing.length,
    skipped,
  };
}

/** Count uncovered tuples and rules for the rows that the caller selected. */
export function measure(
  spec: Spec,
  domains: Domains,
  rows: Row[],
  limit?: number,
  hit: ReadonlySet<Rule> = matchedRules(spec, rows),
) {
  const excluded = excludedBy(spec, domains);
  const coverage = report(domains, rows, spec.strength, excluded, limit);
  return {
    boundaryNeighbours: boundaryNeighbours(spec, rows, excluded),
    strength: coverage.strength,
    totalTuples: coverage.totalTuples,
    excludedTuples: coverage.excludedTuples,
    uncovered: coverage.uncovered,
    uncoveredCount: coverage.uncoveredCount ?? coverage.uncovered.length,
    lowerBound: coverage.lowerBound,
    totalRules: spec.rules.length,
    uncoveredRules: spec.rules.flatMap((rule, index) =>
      hit.has(rule) ? [] : [index + 1],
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
