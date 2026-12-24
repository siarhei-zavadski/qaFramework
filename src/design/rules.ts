/**
 * @fileoverview Decision-table rules: the expected outcome of a row, and extra
 * rows so that every rule is exercised at least once.
 */

import {
  partitionOf,
  type Field,
  type Partition,
  type Rule,
  type Spec,
} from '../model/spec.ts';
import type {Value, Row, Domains, Confidence} from '../model/values.ts';

/** Index set values and resolve each distinct range value once per operation. */
export function indexPartitions(spec: Spec): typeof partitionOf {
  const index = new Map(
    spec.fields.map(field => {
      const byValue = new Map<Value, Partition | undefined>();
      const ranges: Field = {...field, partitions: []};
      // Spec validation ensures that ranges and explicit sets are disjoint.
      for (const partition of field.partitions) {
        if (partition.values) {
          for (const value of partition.values) byValue.set(value, partition);
        } else {
          ranges.partitions.push(partition);
        }
      }
      return [field, {byValue, ranges}];
    }),
  );
  return (field, value) => {
    const column = index.get(field);
    if (!column) return partitionOf(field, value);
    const {byValue, ranges} = column;
    if (ranges.partitions.length && !byValue.has(value)) {
      byValue.set(value, partitionOf(ranges, value));
    }
    return byValue.get(value);
  };
}

/**
 * Whether the row matches the rule; undefined when no named value rules it
 * out but one is in no valid partition (an off-step number, a `-` cell).
 */
function ruleMatch(
  spec: Spec,
  rule: Pick<Rule, 'when'>,
  row: Partial<Row>,
  resolve = partitionOf,
): boolean | undefined {
  let decided = true;
  for (const [name, labels] of Object.entries(rule.when)) {
    const field = spec.fields.find(f => f.name === name);
    const value = row[name];
    const partition =
      field && value !== undefined ? resolve(field, value) : undefined;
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
  return matchRuleWithLookup(spec, row, partitionOf);
}

/** Batch operations can reuse their partition lookup across rows. */
export function matchRuleWithLookup(
  spec: Spec,
  row: Row,
  resolve: typeof partitionOf,
): Rule | undefined {
  for (const rule of spec.rules) {
    const match = ruleMatch(spec, rule, row, resolve);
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
  if (!spec.rules.length) return hit;
  const resolve = indexPartitions(spec);
  for (const row of rows) {
    if (hit.size === spec.rules.length) break;
    const rule = matchRuleWithLookup(spec, row, resolve);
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

/** Fields that can change a match without breaking the rule's conditions. */
function freeColumns(spec: Spec, domains: Domains, rule: Rule): string[] {
  const names = new Set<string>();
  for (const earlier of spec.rules) {
    if (earlier === rule) break;
    for (const name of Object.keys(earlier.when)) names.add(name);
  }
  for (const when of spec.exclude) {
    for (const name of Object.keys(when)) names.add(name);
  }
  return [...names].filter(
    name =>
      domains[name]?.length > 1 &&
      (!(name in rule.when) || rule.when[name].length > 1),
  );
}

/** A witness must escape earlier rules. A moved probe only needs to be legal. */
function escapeEarlierRules(
  spec: Spec,
  domains: Domains,
  rule: Rule,
  row: Row,
  free: string[],
  resolve: typeof partitionOf,
  allowCapture = false,
): Row | undefined {
  // ponytail: exhaustive search over one sample per partition of the fields
  // earlier rules mention, run per rule and per captured moved row;
  // exponential in that field count, fine for real decision tables (a handful
  // of conditions), use a SAT solver if tables get huge.
  const earlier = spec.rules.slice(0, spec.rules.indexOf(rule));
  let fallback: Row | undefined;
  const escapes = (target: Row) => {
    if (isExcluded(spec, target)) return false;
    if (!earlier.some(prior => ruleMatch(spec, prior, target, resolve)))
      return true;
    // Keep the first legal probe in case every assignment is captured.
    // The search reuses its candidate, so save a copy before backtracking.
    if (allowCapture) fallback ??= {...target};
    return false;
  };
  if (escapes(row)) return row;
  if (!free.length) return fallback;
  const samples = free.map(name =>
    partitionSamples(spec, domains, name, rule.when[name]),
  );
  const candidate = {...row};
  const search = (depth: number): boolean => {
    if (depth === free.length) return escapes(candidate);
    const name = free[depth];
    for (const value of samples[depth]) {
      candidate[name] = value;
      if (search(depth + 1)) return true;
    }
    return false;
  };
  return search(0) ? candidate : fallback;
}

/**
 * Builds a row that `rule` matches first. Fields in the rule get a value from
 * the required partition; fields that only earlier rules mention are searched
 * so that no earlier rule matches.
 */
function rowForRule(
  spec: Spec,
  domains: Domains,
  rule: Rule,
  resolve: typeof partitionOf,
) {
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
      const label = field && resolve(field, v)?.label;
      return !labels || (label !== undefined && labels.includes(label));
    });
    if (fit === undefined) {
      throw new Error(
        `rule ${index + 1}: no generated value for ${name}=${labels.join('|')}`,
      );
    }
    row[name] = fit;
  }
  const free = freeColumns(spec, domains, rule);
  const firstMatch = escapeEarlierRules(
    spec,
    domains,
    rule,
    row,
    free,
    resolve,
  );
  if (!firstMatch) {
    throw new Error(
      `rule ${index + 1} (${rule.expected}) can never match: earlier rules or excludes cover it`,
    );
  }
  return {base: firstMatch, free};
}

/**
 * Validate first-match reachability without adding witness rows to an audit.
 * Generation performs the same check as it obtains each rule's witness.
 */
export function validateRules(spec: Spec, domains: Domains): void {
  if (!spec.rules.length) return;
  const resolve = indexPartitions(spec);
  for (const rule of spec.rules) rowForRule(spec, domains, rule, resolve);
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
  const resolve = indexPartitions(spec);
  const seen = new Set<string>();
  for (const row of rows) seen.add(JSON.stringify(row));
  const varied = new Set<string>();
  const extra: Row[] = [];
  const add = (row: Row) => {
    const key = JSON.stringify(row);
    if (seen.has(key) || isExcluded(spec, row)) return;
    seen.add(key);
    extra.push(row);
  };
  for (const rule of spec.rules) {
    const {base, free} = rowForRule(spec, domains, rule, resolve);
    add(base);
    for (const name of Object.keys(rule.when)) {
      if (domains[name].length < 2) continue;
      const other = free.filter(column => column !== name);
      if (!other.length) {
        // The other values fully determine this set of probes. Once covered,
        // later rules with the same fixed values cannot add a different row.
        const fixed = JSON.stringify({...base, [name]: undefined});
        if (varied.has(fixed)) continue;
        varied.add(fixed);
      }
      for (const value of domains[name]) {
        if (value === base[name]) continue;
        const moved = {...base, [name]: value};
        const probe = other.length
          ? escapeEarlierRules(spec, domains, rule, moved, other, resolve, true)
          : moved;
        if (probe) add(probe);
      }
    }
  }
  return extra;
}
