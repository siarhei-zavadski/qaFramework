/**
 * @fileoverview Portable QA entry points. The host model reads the guide
 * and builds a spec. Checks accept only the spec, mapped cases or observations.
 */

import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {analyzeBoundaries} from './bva.ts';
import {analyzePartitions} from './ep.ts';
import {plan} from './plan.ts';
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
  validateAuditModel,
} from './pairwise.ts';
import {isExcluded, matchRule, outcomeOf, uncoveredRules} from './rules.ts';
import {
  isRecord,
  isValue,
  parseSpec,
  partitionOf,
  run,
  write,
  type Confidence,
  type Rule,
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
  confidence?: Confidence;
}

function measure(
  spec: Spec,
  domains: Record<string, Value[]>,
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

/** Audit only mapped tracker cases. Never generate replacements or infer a run. */
export function audit(request: Record<string, unknown>, limit?: number) {
  for (const key of Object.keys(request)) {
    if (key !== 'spec' && key !== 'verify') {
      throw new Error(`verify: cannot combine with ${key}`);
    }
  }
  const spec = parseSpec(request.spec);
  if (!Array.isArray(request.verify))
    throw new Error('verify: expected an array of cases');
  const params = merge([analyzePartitions(spec), analyzeBoundaries(spec)]);
  const domains = validDomains(params);
  validateAuditModel(spec, domains, params);
  const asserted = new Set<Rule>();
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
    // A non-sample input can expose a formula error even without an assertion.
    const {expected} = outcomeOf(spec, input);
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
    if (rule.confidence && rule.confidence !== 'confirmed') {
      findings.push({
        severity: 'gap',
        id,
        declared,
        confidence: rule.confidence,
        claimIds: rule.claimIds,
        message:
          'Resolve the source of the expected result before judging this assertion.',
      });
      continue;
    }
    compared++;
    if (expected === declared) asserted.add(rule);
    else {
      conflicts++;
      findings.push({
        severity: 'error',
        id,
        message: 'Case and model disagree. Check both against the source.',
        expected,
        declared,
        ...(rule.claimIds && {claimIds: rule.claimIds}),
      });
    }
  }
  const coverage = measure(spec, domains, rows, limit);
  if (!coverage.totalTuples) {
    findings.push({
      severity: 'warning',
      message: 'No positive case is possible. Review the exclusions.',
    });
  }
  if (coverage.uncoveredCount || coverage.uncoveredRules.length) {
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
    assertions: {
      correct: compared - conflicts,
      unresolved: rows.length - compared,
      rulesWithCorrectAssertions: asserted.size,
      rulesWithoutCorrectAssertions: spec.rules.flatMap((rule, index) =>
        asserted.has(rule) ? [] : [index + 1],
      ),
    },
    trace,
    findings,
    coverage,
  };
}

/** Generate checks and compare only the observations supplied by the caller. */
export function check(input: unknown, limit?: number) {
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
    .update(JSON.stringify(['0.5.3', input.revision, input.spec]))
    .digest('hex');
  if (input.suiteId !== undefined && input.suiteId !== suiteId)
    throw new Error(
      'suiteId: spec, revision or generator changed. Generate again before comparing observations.',
    );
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
  const coverage = measure(spec, domains, rows, limit);
  const negative = cases.length - rows.length;
  const findings: Finding[] = [];
  let mismatches = 0;
  let inconclusive = 0;
  for (const {id, expected, claimIds, confidence} of cases) {
    const observed = observations.get(id);
    if (observed === undefined) continue;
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
    suiteId,
    ...(input.revision !== undefined && {revision: input.revision}),
    ...(observations.size && {
      binding: input.suiteId === undefined ? 'unbound' : 'matched',
    }),
    summary: {
      positive: rows.length,
      negative,
      observed: observations.size,
      matched: observations.size - mismatches - inconclusive,
      ...(inconclusive && {inconclusive}),
      mismatches,
      unobserved,
    },
    findings,
    coverage,
    ...(base && {negativeBase: {input: base, ...outcomeOf(spec, base)}}),
    cases,
  };
}

type Result = ReturnType<typeof check> | ReturnType<typeof audit>;

/** Keep exact counts even when individual values exceed the MCP budget. */
function boundedResult(result: Result, limit: number): string {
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
      uncovered: coverage.uncovered.slice(0, 5).map(line => line.slice(0, 256)),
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
      id: f.id?.slice(0, 100),
      message: f.message.slice(0, 300),
    })),
  };
  const text = JSON.stringify(short);
  if (text.length > limit)
    throw new Error('limit: too small for the report summary');
  return text;
}

function runRequest(limit?: number) {
  const input: unknown = JSON.parse(readFileSync(0, 'utf8'));
  const result =
    isRecord(input) && Object.hasOwn(input, 'verify')
      ? audit(input, limit)
      : check(input, limit);
  if (limit === undefined) return write(undefined, result);
  process.stdout.write(boundedResult(result, limit));
}

if (import.meta.main) {
  run(() => {
    const [command, mode, extra, rest] = process.argv.slice(2);
    if (command === 'plan' && mode === undefined) {
      write(undefined, plan(JSON.parse(readFileSync(0, 'utf8'))));
    } else if (command === 'mcp-plan' && Number.isSafeInteger(Number(mode))) {
      const result = plan(JSON.parse(readFileSync(0, 'utf8')));
      const serialized = JSON.stringify(result);
      if (serialized.length <= Number(mode)) process.stdout.write(serialized);
      else
        process.stdout.write(
          JSON.stringify({
            summary: result.summary,
            verdict: result.verdict,
            truncated: true,
            omittedEntries: result.entries.length,
            note: 'Use CLI plan with the same request for the complete ledger.',
          }),
        );
    } else if (
      command === 'guide' &&
      mode === 'section' &&
      extra !== undefined &&
      rest === undefined
    ) {
      process.stdout.write(workflowGuide('auto', extra) + '\n');
    } else if (command === 'guide' && extra === undefined) {
      process.stdout.write(workflowGuide(mode ?? 'design') + '\n');
    } else if (command === 'mcp-check' && Number.isSafeInteger(Number(mode))) {
      runRequest(Number(mode));
    } else if (command === 'check' && mode === undefined) {
      runRequest();
    } else {
      throw new Error(
        'use guide [auto|brief|design|repo|change], guide section <name>, plan or check with JSON on stdin',
      );
    }
  });
}
