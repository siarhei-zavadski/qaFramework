/**
 * @fileoverview Decision-table rules: the expected outcome of a row, and extra
 * rows so that every rule is exercised at least once.
 */

import {partitionOf, type Rule, type Spec} from '../model/spec.ts';
import type {Value, Row, Domains, Confidence} from '../model/values.ts';
/**
 * Whether the row matches the rule; undefined when no named value rules it
 * out but one is in no valid partition (an off-step number, a `-` cell).
 */
function ruleMatch(
  spec: Spec,
  rule: Pick<Rule, 'when'>,
  row: Partial<Row>,
): boolean | undefined {
  let decided = true;
  for (const [name, labels] of Object.entries(rule.when)) {
    const field = spec.fields.find(f => f.name === name);
    const value = row[name];
    const partition =
      field && value !== undefined ? partitionOf(field, value) : undefined;
    if (!partition?.valid) decided = false;
    else if (!labels.includes(partition.label)) return false;
  }
  return decided || undefined;
}

function matches(
  spec: Spec,
  rule: Pick<Rule, 'when'>,
  row: Partial<Row>,
): boolean {
  return ruleMatch(spec, rule, row) === true;
}

/** Whether the row, or a tuple with the named fields, is an excluded combination. */
export function isExcluded(spec: Spec, row: Partial<Row>): boolean {
  return spec.exclude.some(when => matches(spec, {when}, row));
}

/**
 * The first rule matching the row; undefined when the spec has no rules, or
 * when a value the row's rule depends on is in no valid partition.
 */
export function matchRule(spec: Spec, row: Row): Rule | undefined {
  for (const rule of spec.rules) {
    const match = ruleMatch(spec, rule, row);
    if (match !== false) return match ? rule : undefined;
  }
  return undefined;
}

/** Expected result of a valid row, with the formula when it was computed. */
export interface Outcome {
  expected: string | number;
  formula?: string;
  claimIds?: string[];
  confidence?: Confidence;
}

/** Outcome of the first matching rule; 'valid' when there are no rules. */
export function outcomeOf(spec: Spec | undefined, row: Row): Outcome {
  return ruleOutcome(spec && matchRule(spec, row), row);
}

/** Evaluate an already matched rule without scanning the table again. */
export function ruleOutcome(rule: Rule | undefined, row: Row): Outcome {
  if (!rule) return {expected: 'valid'};
  const trace = {
    ...(rule.claimIds && {claimIds: rule.claimIds}),
    ...(rule.confidence && {confidence: rule.confidence}),
  };
  if (!rule.formula) return {expected: rule.expected, ...trace};
  return {
    expected: rule.formula.evaluate(row),
    formula: rule.formula.text,
    ...trace,
  };
}

/** Rules that no row matches first. */
export function uncoveredRules(spec: Spec, rows: Row[]): Rule[] {
  const hit = matchedRules(spec, rows);
  return spec.rules.filter(rule => !hit.has(rule));
}

/** Only the first matching rule earns coverage for each row. */
export function matchedRules(spec: Spec, rows: Row[]): Set<Rule> {
  const hit = new Set<Rule>();
  for (const row of rows) {
    if (hit.size === spec.rules.length) break;
    const rule = matchRule(spec, row);
    if (rule) hit.add(rule);
  }
  return hit;
}

/**
 * First value in the domain of each partition of a field, limited to
 * `labels` when given.
 */
export function partitionSamples(
  spec: Spec,
  domains: Domains,
  name: string,
  labels?: string[],
): Value[] {
  const field = spec.fields.find(f => f.name === name);
  const byLabel = new Map<string | undefined, Value>();
  for (const value of domains[name]) {
    const label = field && partitionOf(field, value)?.label;
    if (labels && (label === undefined || !labels.includes(label))) continue;
    if (!byLabel.has(label)) byLabel.set(label, value);
  }
  return [...byLabel.values()];
}

/**
 * Returns `row` when no rule before `rule` and no exclude matches it; otherwise a copy whose
 * fields that only earlier rules mention, or that `rule` allows several
 * labels for (except `fixed`), are reassigned so none matches, or undefined
 * when no assignment does.
 */
function escapeEarlierRules(
  spec: Spec,
  domains: Domains,
  rule: Rule,
  row: Row,
  fixed?: string,
): Row | undefined {
  // ponytail: exhaustive search over one sample per partition of the fields
  // earlier rules mention, run per rule and per captured moved row;
  // exponential in that field count, fine for real decision tables (a handful
  // of conditions), use a SAT solver if tables get huge.
  const earlier: Pick<Rule, 'when'>[] = [
    ...spec.rules.slice(0, spec.rules.indexOf(rule)),
    ...spec.exclude.map(when => ({when})),
  ];
  const captured = (target: Row) =>
    earlier.some(earlierRule => matches(spec, earlierRule, target));
  if (!captured(row)) return row;
  const free = [...new Set(earlier.flatMap(r => Object.keys(r.when)))].filter(
    name =>
      name in domains &&
      name !== fixed &&
      (!(name in rule.when) || rule.when[name].length > 1),
  );
  const samples = free.map(name =>
    partitionSamples(spec, domains, name, rule.when[name]),
  );
  const candidate = {...row};
  const search = (depth: number): boolean => {
    if (depth === free.length) return !captured(candidate);
    const name = free[depth];
    for (const value of samples[depth]) {
      candidate[name] = value;
      if (search(depth + 1)) return true;
    }
    return false;
  };
  return search(0) ? candidate : undefined;
}

/**
 * Builds a row that `rule` matches first. Fields in the rule get a value from
 * the required partition; fields that only earlier rules mention are searched
 * so that no earlier rule matches.
 */
function rowForRule(spec: Spec, domains: Domains, rule: Rule): Row {
  const index = spec.rules.indexOf(rule);
  for (const name of Object.keys(rule.when)) {
    if (!(name in domains)) {
      throw new Error(`rule ${index + 1}: ${name} has no generated values`);
    }
  }
  const row: Row = {};
  for (const [name, values] of Object.entries(domains)) {
    const labels = rule.when[name];
    const field = spec.fields.find(f => f.name === name);
    const fit = values.find(v => {
      const label = field && partitionOf(field, v)?.label;
      return !labels || (label !== undefined && labels.includes(label));
    });
    if (fit === undefined) {
      throw new Error(
        `rule ${index + 1}: no generated value for ${name}=${labels.join('|')}`,
      );
    }
    row[name] = fit;
  }
  const firstMatch = escapeEarlierRules(spec, domains, rule, row);
  if (!firstMatch) {
    throw new Error(
      `rule ${index + 1} (${rule.expected}) can never match: earlier rules or excludes cover it`,
    );
  }
  return firstMatch;
}

/**
 * Validate first-match reachability without adding witness rows to an audit.
 * Generation performs the same check as it obtains each rule's witness.
 */
export function validateRules(spec: Spec, domains: Domains): void {
  for (const rule of spec.rules) rowForRule(spec, domains, rule);
}

/**
 * Extra rows so every rule is exercised at its condition boundaries: for each
 * rule, a row it matches, plus that row with one condition field moved to
 * each of its values (BVA edges included) while the other conditions hold.
 * That catches `>` vs `>=` faults inside multi-field rules, which pairwise
 * and one case per rule both miss. A moved row that an earlier rule captures
 * gets the fields outside the rule re-searched, so it still probes this rule.
 * Rows already in `rows` are skipped.
 */
export function rowsForRules(spec: Spec, domains: Domains, rows: Row[]): Row[] {
  if (!spec.rules.length) return [];
  const seen = new Set<string>();
  for (const row of rows) seen.add(JSON.stringify(row));
  const extra: Row[] = [];
  const add = (row: Row) => {
    const key = JSON.stringify(row);
    if (seen.has(key) || isExcluded(spec, row)) return;
    seen.add(key);
    extra.push(row);
  };
  for (const rule of spec.rules) {
    const base = rowForRule(spec, domains, rule);
    add(base);
    for (const name of Object.keys(rule.when)) {
      for (const value of domains[name]) {
        if (value === base[name]) continue;
        const moved = {...base, [name]: value};
        add(escapeEarlierRules(spec, domains, rule, moved, name) ?? moved);
      }
    }
  }
  return extra;
}
