/**
 * @fileoverview Portable QA entry points. The host model reads the guide
 * and builds a spec. Only the supplied spec and observations enter the check.
 */

import {readFileSync} from 'node:fs';
import {analyzeBoundaries} from './bva.ts';
import {analyzePartitions} from './ep.ts';
import {workflowGuide} from './guide.ts';
import {
  baseRow,
  excludedBy,
  generateCases,
  maskWarnings,
  merge,
  report,
  validDomains,
} from './pairwise.ts';
import {outcomeOf, uncoveredRules} from './rules.ts';
import {isRecord, isValue, parseSpec, run, write, type Value} from './spec.ts';

interface Finding {
  severity: 'error' | 'warning' | 'gap';
  message: string;
  id?: string;
  expected?: Value;
  actual?: Value;
}

/** Generate checks and compare only the observations supplied by the caller. */
export function check(input: unknown) {
  if (!isRecord(input) || !Object.hasOwn(input, 'spec')) {
    throw new Error('check: provide an inline spec object');
  }
  for (const key of Object.keys(input)) {
    if (key !== 'spec' && key !== 'actual') {
      throw new Error(`check: unknown argument ${key}`);
    }
  }
  const {actual = {}} = input;
  if (!isRecord(actual)) {
    throw new Error('actual: expected an object keyed by case ID');
  }
  const spec = parseSpec(input.spec);
  const params = merge([analyzePartitions(spec), analyzeBoundaries(spec)]);
  const cases = generateCases(params, spec);
  const observations = new Map<string, Value>();
  const ids = new Set(cases.map(test => test.id));
  for (const [id, value] of Object.entries(actual)) {
    if (!ids.has(id)) throw new Error(`actual: unknown case ${id}`);
    if (!isValue(value)) {
      throw new Error(`actual.${id}: expected a JSON scalar`);
    }
    observations.set(id, value);
  }

  const domains = validDomains(params);
  const rows = cases.filter(test => test.valid).map(test => test.input);
  const coverage = report(
    domains,
    rows,
    spec.strength,
    excludedBy(spec, domains),
  );
  const missed = uncoveredRules(spec, rows);
  const negative = cases.length - rows.length;
  const findings: Finding[] = [];
  let mismatches = 0;
  for (const {id, expected} of cases) {
    const observed = observations.get(id);
    if (observed === undefined || observed === expected) continue;
    mismatches++;
    findings.push({
      severity: 'error',
      message: 'Observed result differs from the expected result.',
      id,
      expected,
      actual: observed,
    });
  }
  if (coverage.uncovered.length || missed.length) {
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
  const base = negative ? baseRow(domains, spec) : undefined;
  for (const message of maskWarnings(spec, rows, base)) {
    findings.push({severity: 'warning', message});
  }
  const unobserved = cases.length - observations.size;
  if (unobserved) {
    findings.push({
      severity: 'gap',
      message: `No observations for ${unobserved} of ${cases.length} cases.`,
    });
  }
  return {
    summary: {
      positive: rows.length,
      negative,
      observed: observations.size,
      matched: observations.size - mismatches,
      mismatches,
      unobserved,
    },
    findings,
    coverage: {
      strength: coverage.strength,
      totalTuples: coverage.totalTuples,
      excludedTuples: coverage.excludedTuples,
      uncovered: coverage.uncovered,
      lowerBound: coverage.lowerBound,
      totalRules: spec.rules.length,
      uncoveredRules: missed.map(rule => spec.rules.indexOf(rule) + 1),
    },
    ...(base && {negativeBase: {input: base, ...outcomeOf(spec, base)}}),
    cases,
  };
}

/** Limit the response before the child writes to the MCP process buffer. */
function inlineResult(result: ReturnType<typeof check>, limit: number): string {
  const {cases, negativeBase, ...review} = result;
  let length = JSON.stringify({...review, negativeBase, cases: []}).length;
  for (const [index, test] of cases.entries()) {
    length += JSON.stringify(test).length + (index ? 1 : 0);
    if (length > limit) break;
  }
  if (length <= limit) return JSON.stringify(result);
  const summary = JSON.stringify({
    ...review,
    omittedCases: cases.length,
    ...(negativeBase && {omittedNegativeBase: true}),
    note: 'The cases exceed the response limit. Use a smaller spec or the CLI.',
  });
  if (summary.length > limit) {
    throw new Error(
      'report exceeds the response limit. Use a smaller spec or the CLI.',
    );
  }
  return summary;
}

if (import.meta.main) {
  run(() => {
    const [command, mode, extra] = process.argv.slice(2);
    if (command === 'guide' && extra === undefined) {
      process.stdout.write(workflowGuide(mode) + '\n');
    } else if (command === 'mcp-check' && Number.isSafeInteger(Number(mode))) {
      const input: unknown = JSON.parse(readFileSync(0, 'utf8'));
      process.stdout.write(inlineResult(check(input), Number(mode)));
    } else if (command === 'check' && mode === undefined) {
      const input: unknown = JSON.parse(readFileSync(0, 'utf8'));
      write(undefined, check(input));
    } else {
      throw new Error(
        'use guide [design|repo|change] or check with JSON on stdin',
      );
    }
  });
}
