/** @fileoverview Audit mapped cases without adding generated ones. */

import {parseSpec, type Rule} from '../model/spec.ts';
import {isRecord, isValue, isRow, type Row} from '../model/values.ts';
import {paramsFromSpec, validDomains} from '../design/inputs.ts';
import {validateAuditModel} from '../design/generate.ts';
import {
  indexPartitions,
  isExcludedWithLookup,
  matchRuleWithLookup,
  ruleOutcome,
} from '../design/rules.ts';
import {applyEvidence, measure, type Finding} from './coverage.ts';

/** Audit only mapped tracker cases. Never generate replacements or infer a run. */
export function audit(
  request: Record<string, unknown>,
  limit?: number,
  confirmed?: ReadonlySet<string>,
) {
  for (const key of Object.keys(request)) {
    if (key !== 'spec' && key !== 'verify') {
      throw new Error(`verify: cannot combine with ${key}`);
    }
  }
  const spec = parseSpec(request.spec);
  if (confirmed) applyEvidence(spec.rules, confirmed);
  if (!Array.isArray(request.verify))
    throw new Error('verify: expected an array of cases');
  const params = paramsFromSpec(spec);
  const domains = validDomains(params);
  validateAuditModel(spec, domains, params);
  const resolve = indexPartitions(spec);
  const hit = new Set<Rule>();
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
        !resolve(field, input[field.name])?.valid,
    );
    if (invalid || isExcludedWithLookup(spec, input, resolve)) {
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
    const rule = matchRuleWithLookup(spec, input, resolve);
    if (rule) hit.add(rule);
    if (rule?.claimIds) trace.push({id, claimIds: rule.claimIds});
    // A non-sample input can expose a formula error even without an assertion.
    const {expected} = ruleOutcome(rule, input);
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
  const coverage = measure(spec, domains, rows, limit, hit);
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
