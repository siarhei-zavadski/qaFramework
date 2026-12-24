/** @fileoverview Bound inline QA reports before they reach the worker output buffer. */

import type {audit} from '../qa/audit.ts';
import type {check} from '../qa/compare.ts';
import type {plan} from '../qa/plan.ts';

type Result = ReturnType<typeof check> | ReturnType<typeof audit>;

/** Keep exact counts even when individual values exceed the MCP budget. */
export function boundedResult(result: Result, limit: number): string {
  const {coverage, findings, summary} = result;
  const truncated = coverage.uncoveredCount > coverage.uncovered.length;
  const samples = 'cases' in result ? result.cases : result.trace;
  // Do not stringify the whole suite: one value can exceed a megabyte.
  let size = 0;
  for (const part of [
    findings,
    samples,
    coverage.uncovered,
    coverage.uncoveredRules,
  ]) {
    if (size > limit) break;
    for (const value of part) {
      size += JSON.stringify(value).length + 1;
      if (size > limit) break;
    }
  }
  if (!truncated && size <= limit) {
    const text = JSON.stringify(result);
    if (text.length <= limit) return text;
  }
  const short = {
    summary,
    truncated: true,
    note: 'Partial details. Use check on the CLI with the same request for the full report.',
    ...('cases' in result
      ? {
          suiteId: result.suiteId,
          binding: result.binding,
          omittedCases: result.cases.length,
          ...(result.negativeBase && {omittedNegativeBase: true}),
        }
      : {
          omittedTrace: result.trace.length,
          assertions: {
            correct: result.assertions.correct,
            unresolved: result.assertions.unresolved,
            rulesWithCorrectAssertions:
              result.assertions.rulesWithCorrectAssertions,
            rulesWithoutCorrectAssertionsCount:
              result.assertions.rulesWithoutCorrectAssertions.length,
          },
        }),
    coverage: {
      ...coverage,
      uncovered: coverage.uncovered
        .slice(0, 5)
        .filter(line => line.length <= 256),
      uncoveredRules: coverage.uncoveredRules.slice(0, 10),
      uncoveredRulesCount: coverage.uncoveredRules.length,
    },
    findingCounts: {
      error: findings.filter(f => f.severity === 'error').length,
      warning: findings.filter(f => f.severity === 'warning').length,
      gap: findings.filter(f => f.severity === 'gap').length,
    },
    findings: findings.slice(0, 10).map(f => ({
      severity: f.severity,
      omittedId: f.id ? true : undefined,
      message: f.message.slice(0, 300),
    })),
  };
  let remaining = limit - JSON.stringify(short).length;
  // Keep as many whole IDs as fit, preserving finding order. A short ID
  // can take less space than the omission marker.
  const markerSize = JSON.stringify({omittedId: true}).length;
  const candidates = short.findings.flatMap((item, index) => {
    const {id} = findings[index];
    if (!id || id.length > limit) return [];
    const cost = JSON.stringify({id}).length - markerSize;
    return [{index, cost, detail: {...item, omittedId: undefined, id}}];
  });
  candidates.sort((a, b) => a.cost - b.cost);
  for (const {index, cost, detail} of candidates) {
    if (cost > 0 && cost > remaining) break;
    short.findings[index] = detail;
    remaining -= cost;
  }
  if (remaining < 0) throw new Error('limit: too small for the report summary');
  return JSON.stringify(short);
}

/** Preserve the verdict and counts for plans over the response limit. */
export function boundedPlan(
  result: ReturnType<typeof plan>,
  limit: number,
): string {
  const serialized = JSON.stringify(result);
  if (serialized.length <= limit) return serialized;
  return JSON.stringify({
    summary: result.summary,
    verdict: result.verdict,
    truncated: true,
    omittedEntries: result.entries.length,
    omittedRemoved: result.removed.length,
    note: 'Use CLI plan with the same request for the complete ledger.',
  });
}
