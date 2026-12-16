/**
 * @fileoverview Portable QA entry points. The host model reads the guide
 * and builds a spec. Checks accept only the spec, mapped cases or observations.
 */

import {readFileSync} from 'node:fs';
import {analyzeBoundaries} from './bva.ts';
import {analyzePartitions} from './ep.ts';
import {workflowGuide} from './guide.ts';
import {
  baseRow,
  excludedBy,
  generateCases,
  isRow,
  maskWarnings,
  merge,
  report,
  validDomains,
} from './pairwise.ts';
import {isExcluded, matchRule, outcomeOf, uncoveredRules} from './rules.ts';
import {
  isRecord,
  isValue,
  parseSpec,
  partitionOf,
  run,
  write,
  type Spec,
  type Value,
} from './spec.ts';

type Row = Record<string, Value>;

interface Finding {
  severity: 'error' | 'warning' | 'gap';
  message: string;
  id?: string;
  expected?: Value;
  actual?: Value;
  declared?: Value;
  claimIds?: string[];
}

function measure(spec: Spec, domains: Record<string, Value[]>, rows: Row[]) {
  const coverage = report(
    domains,
    rows,
    spec.strength,
    excludedBy(spec, domains),
  );
  return {
    strength: coverage.strength,
    totalTuples: coverage.totalTuples,
    excludedTuples: coverage.excludedTuples,
    uncovered: coverage.uncovered,
    lowerBound: coverage.lowerBound,
    totalRules: spec.rules.length,
    uncoveredRules: uncoveredRules(spec, rows).map(
      rule => spec.rules.indexOf(rule) + 1,
    ),
  };
}

/** Audit only mapped tracker cases. Never generate replacements or infer a run. */
export function audit(request: Record<string, unknown>) {
  for (const key of Object.keys(request)) {
    if (key !== 'spec' && key !== 'verify') {
      throw new Error(`verify: cannot combine with ${key}`);
    }
  }
  const spec = parseSpec(request.spec);
  if (!Array.isArray(request.verify))
    throw new Error('verify: expected an array of cases');
  const domains = validDomains(
    merge([analyzePartitions(spec), analyzeBoundaries(spec)]),
  );
  const samples = new Map(
    Object.entries(domains).map(([name, values]) => [name, new Set(values)]),
  );
  const ids = new Set<string>();
  const rows: Row[] = [];
  const trace: Array<{id: string; claimIds: string[]}> = [];
  const findings: Finding[] = [];
  let compared = 0;
  let conflicts = 0;
  for (const [index, item] of request.verify.entries()) {
    const path = `verify[${index}]`;
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      !item.id.trim() ||
      !isRow(item.input)
    ) {
      throw new Error(`${path}: provide a case ID and scalar input fields`);
    }
    const {id, input, expected: declared} = item;
    if (ids.has(id)) throw new Error(`${path}: duplicate case ID ${id}`);
    ids.add(id);
    if (declared !== undefined && !isValue(declared))
      throw new Error(`${path}.expected: expected a JSON scalar`);
    for (const key of Object.keys(item)) {
      if (!['id', 'input', 'expected'].includes(key))
        throw new Error(`${path}: unknown key ${key}`);
    }
    const unknown = Object.keys(input).find(name => !samples.has(name));
    if (unknown !== undefined)
      throw new Error(`${path}.input: unknown field ${unknown}`);
    const invalid = spec.fields.find(
      field =>
        !Object.hasOwn(input, field.name) ||
        !partitionOf(field, input[field.name])?.valid,
    );
    if (invalid || isExcluded(spec, input)) {
      const reason = invalid
        ? `missing or invalid ${invalid.name}`
        : 'excluded combination';
      findings.push({
        severity: 'gap',
        id,
        message: `Skipped case with ${reason}. Review separately.`,
      });
      continue;
    }
    rows.push(input);
    const other = Object.keys(input).filter(
      name => !samples.get(name)?.has(input[name]),
    );
    if (other.length) {
      findings.push({
        severity: 'warning',
        id,
        message: `No exact tuple sample for ${other.join(', ')}. Rule coverage still applies.`,
      });
    }
    const rule = matchRule(spec, input);
    if (rule?.claimIds) trace.push({id, claimIds: rule.claimIds});
    if (declared === undefined || !rule) {
      findings.push({
        severity: 'gap',
        id,
        message:
          declared === undefined
            ? 'No scalar assertion supplied for this case.'
            : 'No matching rule to check the assertion.',
      });
      continue;
    }
    compared++;
    const {expected} = outcomeOf(spec, input);
    if (expected !== declared) {
      conflicts++;
      findings.push({
        severity: 'error',
        id,
        message: 'Case assertion differs from the spec.',
        expected,
        declared,
        ...(rule.claimIds && {claimIds: rule.claimIds}),
      });
    }
  }
  const coverage = measure(spec, domains, rows);
  if (coverage.uncovered.length || coverage.uncoveredRules.length) {
    findings.push({
      severity: 'gap',
      message: 'The supplied cases do not cover the full spec.',
    });
  }
  return {
    summary: {
      supplied: ids.size,
      included: rows.length,
      skipped: ids.size - rows.length,
      compared,
      conflicts,
    },
    trace,
    findings,
    coverage,
  };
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
  const coverage = measure(spec, domains, rows);
  const negative = cases.length - rows.length;
  const findings: Finding[] = [];
  let mismatches = 0;
  for (const {id, expected, claimIds} of cases) {
    const observed = observations.get(id);
    if (observed === undefined || observed === expected) continue;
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
  if (coverage.uncovered.length || coverage.uncoveredRules.length) {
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
    coverage,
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

function runRequest(limit?: number) {
  const input: unknown = JSON.parse(readFileSync(0, 'utf8'));
  const result =
    isRecord(input) && Object.hasOwn(input, 'verify')
      ? audit(input)
      : check(input);
  if (limit === undefined) return write(undefined, result);
  const text =
    'cases' in result ? inlineResult(result, limit) : JSON.stringify(result);
  if (text.length > limit)
    throw new Error(
      'report exceeds the response limit. Use a smaller spec or the CLI.',
    );
  process.stdout.write(text);
}

if (import.meta.main) {
  run(() => {
    const [command, mode, extra] = process.argv.slice(2);
    if (command === 'guide' && extra === undefined) {
      process.stdout.write(workflowGuide(mode ?? 'design') + '\n');
    } else if (command === 'mcp-check' && Number.isSafeInteger(Number(mode))) {
      runRequest(Number(mode));
    } else if (command === 'check' && mode === undefined) {
      runRequest();
    } else {
      throw new Error(
        'use guide [auto|design|repo|change] or check with JSON on stdin',
      );
    }
  });
}
