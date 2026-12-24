/**
 * @fileoverview Combinatorial (t-wise) test generation from BVA and EP values:
 * positive cases cover every t-tuple of valid values and every rule, negative
 * cases carry exactly one invalid value each.
 */

import {partitionOf, type Spec} from '../model/spec.ts';
import type {Confidence, Domains, Row} from '../model/values.ts';
import {validDomains, type Params} from './inputs.ts';
import {
  indexPartitions,
  isExcluded,
  isExcludedWithLookup,
  matchRuleWithLookup,
  outcomeOf,
  rowsForRulesWithLookup,
  ruleOutcome,
  samplesWithLookup,
  validateRules,
} from './rules.ts';
import {coveringRows, type Excluded} from './tuples.ts';

/** One generated test case. */
export interface Case {
  id: string;
  valid: boolean;
  /**
   * Rule outcome for valid cases ('valid' without rules, a number for `=`
   * rules), else 'invalid'.
   */
  expected: string | number;
  /** The formula a numeric `expected` was computed from. */
  formula?: string;
  /** Source claims of the matching decision rule, if supplied. */
  claimIds?: string[];
  confidence?: Confidence;
  input: Row;
  /** The single invalid value of a negative case. */
  fault?: string;
}

/**
 * The exclude test of a spec: true when every completion of the row, over the
 * fields that excludes name, matches an exclude. A partition sample stands for
 * its partition, because an exclude names labels. Nothing is excluded without
 * excludes.
 */
export function excludedBy(
  spec: Spec | undefined,
  domains: Domains,
): Excluded | undefined {
  if (!spec?.exclude.length) return undefined;
  return excludedByWithLookup(spec, domains, indexPartitions(spec));
}

function excludedByWithLookup(
  spec: Spec,
  domains: Domains,
  resolve: typeof partitionOf,
): Excluded {
  const named = [
    ...new Set(spec.exclude.flatMap(when => Object.keys(when))),
  ].filter(name => name in domains);
  const columns = named.map(name => {
    const field = spec.fields.find(f => f.name === name);
    return {
      name,
      field,
      samples: samplesWithLookup(field, domains[name], resolve),
    };
  });
  // ponytail: backtracking over one sample per partition of the named fields,
  // memoized by their labels; exponential in the named field count, fine for
  // a handful of fields. Use a SAT solver if excludes get large.
  const known = new Map<string, boolean>();
  const blocked = (row: Partial<Row>): boolean => {
    const key = JSON.stringify(
      columns.map(({name, field}) => {
        const value = row[name];
        if (value === undefined) return null;
        // A valid input outside the EP/BVA samples still fixes a partition.
        // false denotes an unrecognized value, distinct from an open column.
        return (field && resolve(field, value)?.label) ?? false;
      }),
    );
    const cached = known.get(key);
    if (cached !== undefined) return cached;
    const open = columns.find(({name}) => row[name] === undefined);
    const result =
      isExcludedWithLookup(spec, row, resolve) ||
      (open !== undefined &&
        open.samples.every(value => blocked({...row, [open.name]: value})));
    known.set(key, result);
    return result;
  };
  return blocked;
}

/**
 * The row every negative case starts from: each field's EP value of its first
 * declared valid partition (ranges are sorted, so not values[0]).
 */
export function baseRow(domains: Domains, spec?: Spec): Row {
  const base: Row = {};
  for (const [name, values] of Object.entries(domains)) {
    const field = spec?.fields.find(f => f.name === name);
    // null may be the representative of an explicitly valid partition.
    const first =
      field &&
      values.find(v => partitionOf(field, v)?.label === field.firstValid);
    base[name] = first === undefined ? values[0] : first;
  }
  return base;
}

/**
 * Warnings for a spec whose rules end in a catch-all and hide part of the
 * model: a negative base row that another rule decides (it may mask every
 * negative), and a valid partition that no earlier rule names yet never
 * reaches the catch-all. A table without a catch-all gets none.
 */
export function maskWarnings(spec: Spec, rows: Row[], base?: Row): string[] {
  const last = spec.rules.at(-1);
  if (!last || spec.rules.length < 2 || Object.keys(last.when).length) {
    return [];
  }
  const warnings: string[] = [];
  const resolve = indexPartitions(spec);
  const baseRule = base && matchRuleWithLookup(spec, base, resolve);
  if (baseRule && baseRule !== last) {
    const rule = spec.rules.indexOf(baseRule) + 1;
    warnings.push(
      `warning: negative base row matches rule ${rule} (${baseRule.expected}), not the catch-all`,
    );
  }
  const reaching = rows.filter(
    row => matchRuleWithLookup(spec, row, resolve) === last,
  );
  if (!reaching.length) return warnings;
  for (const field of spec.fields) {
    // Either an explicit condition or a row reaching the catch-all suffices.
    const covered = new Set(
      spec.rules.flatMap(rule => rule.when[field.name] ?? []),
    );
    for (const row of reaching) {
      const partition = resolve(field, row[field.name]);
      if (partition?.valid) covered.add(partition.label);
    }
    for (const {valid, label} of field.partitions) {
      if (valid && !covered.has(label)) {
        warnings.push(
          `warning: ${field.name}=${label} never reaches the catch-all (${last.expected})`,
        );
      }
    }
  }
  return warnings;
}

/** Validate model samples separately. Never add them to the audited suite. */
export function validateAuditModel(
  spec: Spec,
  domains: Domains,
  params: Params,
  strength = spec.strength,
): void {
  if (spec.rules.some(rule => rule.formula)) {
    const resolve = indexPartitions(spec);
    for (const input of positiveRows(domains, strength, spec, resolve))
      ruleOutcome(matchRuleWithLookup(spec, input, resolve), input);
  } else {
    validateRules(spec, domains);
  }
  if (Object.values(params).some(items => items.some(item => !item.valid))) {
    validateNegativeBase(spec, baseRow(domains, spec));
  }
}

function validateNegativeBase(spec: Spec, base: Row): void {
  if (isExcluded(spec, base)) {
    throw new Error(
      `negative base row ${JSON.stringify(base)} is excluded, so declare first a partition that can occur`,
    );
  }
  // With reduced strength, this EP row need not be a positive sample.
  outcomeOf(spec, base);
}

function positiveRows(
  domains: Domains,
  strength: number,
  spec: Spec | undefined,
  resolve: typeof partitionOf,
): Row[] {
  const excluded = spec?.exclude.length
    ? excludedByWithLookup(spec, domains, resolve)
    : undefined;
  const rows = coveringRows(domains, strength, excluded);
  if (spec?.rules.length)
    rows.push(...rowsForRulesWithLookup(spec, domains, rows, resolve));
  return rows;
}

/**
 * Positive cases cover every t-tuple and rule; each negative case has exactly
 * one invalid value so a first rejection can't mask a second fault.
 */
export function generateCases(
  params: Params,
  spec?: Spec,
  strength = spec?.strength ?? 2,
): Case[] {
  return generateSuite(params, spec, strength).cases;
}

/** Keep the exact domains and negative base used for this suite. */
export function generateSuite(
  params: Params,
  spec?: Spec,
  strength = spec?.strength ?? 2,
) {
  const domains = validDomains(params);
  const resolve =
    spec && (spec.rules.length || spec.exclude.length)
      ? indexPartitions(spec)
      : partitionOf;
  const rows = positiveRows(domains, strength, spec, resolve);
  const positive = rows.map(input => ({
    valid: true,
    ...ruleOutcome(spec && matchRuleWithLookup(spec, input, resolve), input),
    input,
  }));
  const base = baseRow(domains, spec);
  const fields = new Map(spec?.fields.map(field => [field.name, field]));
  const negative = Object.entries(params).flatMap(([name, items]) =>
    items
      .filter(i => !i.valid)
      .map(i => ({
        valid: false,
        expected: 'invalid',
        confidence:
          fields.get(name)?.invalidConfidence ??
          (fields.get(name)?.explicitInvalid?.has(i.value)
            ? 'confirmed'
            : 'unknown'),
        input: {...base, [name]: i.value},
        fault: `${name}: ${i.label}`,
      })),
  );
  if (negative.length && spec) validateNegativeBase(spec, base);
  const cases: Case[] = [...positive, ...negative].map((c, i) => ({
    id: `TC-${String(i + 1).padStart(3, '0')}`,
    ...c,
  }));
  return {cases, domains, base};
}
