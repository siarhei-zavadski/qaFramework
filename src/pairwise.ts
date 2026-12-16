/**
 * @fileoverview Combinatorial (t-wise) test generation from BVA and EP values:
 * positive cases cover every t-tuple of valid values and every rule, negative
 * cases carry exactly one invalid value each.
 */

import {rmSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {analyzeBoundaries} from './bva.ts';
import {analyzePartitions} from './ep.ts';
import {
  isExcluded,
  matchRule,
  outcomeOf,
  partitionSamples,
  rowsForRules,
  uncoveredRules,
  validateRules,
} from './rules.ts';
import {
  inputOptions,
  isRecord,
  isValue,
  loadSpec,
  partitionOf,
  parseResult,
  readJson,
  run,
  write,
  type Confidence,
  type Item,
  type Result,
  type Spec,
  type Value,
} from './spec.ts';
import {
  cell,
  coveringRows,
  report,
  type Excluded,
  type Report,
} from './tuples.ts';

export {coveringRows, report, type Report};

type Params = Record<string, Item[]>;
type Domains = Record<string, Value[]>;
type Row = Record<string, Value>;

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

/** Marks a cell as "any value" in a hand-written suite passed to --verify. */
const DONT_CARE = '-';

/** Merges technique results per field, dropping duplicate values. */
export function merge(results: Result[]): Params {
  const indexes = new Map<string, Map<Value, Item>>();
  for (const result of results) {
    for (const [name, items] of Object.entries(result.fields)) {
      let byValue = indexes.get(name);
      if (!byValue) {
        byValue = new Map();
        indexes.set(name, byValue);
      }
      for (const item of items) {
        const label = `${result.technique} ${item.label}`;
        const existing = byValue.get(item.value);
        if (!existing) {
          byValue.set(item.value, {...item, label});
        } else if (existing.valid !== item.valid) {
          throw new Error(
            `${name}: ${JSON.stringify(item.value)} is valid in one of ` +
              `"${existing.label}", "${label}" and invalid in the other`,
          );
        }
      }
    }
  }
  return Object.fromEntries(
    Array.from(indexes, ([name, byValue]) => [name, [...byValue.values()]]),
  );
}

/** Valid values per field. */
export function validDomains(params: Params): Domains {
  const domains: Domains = {};
  for (const [name, items] of Object.entries(params)) {
    const values = items.filter(i => i.valid).map(i => i.value);
    if (!values.length) throw new Error(`${name}: no valid values to combine`);
    domains[name] = values;
  }
  return domains;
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
  const named = [
    ...new Set(spec.exclude.flatMap(when => Object.keys(when))),
  ].filter(name => name in domains);
  const columns = named.map(name => {
    const field = spec.fields.find(f => f.name === name);
    const labels = new Map<Value, string | undefined>();
    for (const value of domains[name]) {
      labels.set(value, field && partitionOf(field, value)?.label);
    }
    return {name, labels, samples: partitionSamples(spec, domains, name)};
  });
  // ponytail: backtracking over one sample per partition of the named fields,
  // memoized by their labels; exponential in the named field count, fine for
  // a handful of fields. Use a SAT solver if excludes get large.
  const known = new Map<string, boolean>();
  const blocked = (row: Partial<Row>): boolean => {
    const key = JSON.stringify(
      columns.map(({name, labels}) => {
        const value = row[name];
        return value === undefined ? null : labels.get(value);
      }),
    );
    const cached = known.get(key);
    if (cached !== undefined) return cached;
    const open = columns.find(({name}) => row[name] === undefined);
    const result =
      isExcluded(spec, row) ||
      (open !== undefined &&
        open.samples.every(value => blocked({...row, [open.name]: value})));
    known.set(key, result);
    return result;
  };
  return blocked;
}

/** Print coverage and return whether the suite covers all tuples and rules. */
function printReport(
  coverage: Report,
  spec: Spec | undefined,
  rows: Row[],
): boolean {
  const {
    strength,
    totalTuples,
    excludedTuples,
    uncovered,
    newTuplesPerCase,
    lowerBound,
  } = coverage;
  const list = (keys: string[]) =>
    keys.length ? keys.map(k => `\n  ${k}`).join('') : ' none';
  const lines = [
    `${strength}-tuples covered: ${totalTuples - uncovered.length}/${totalTuples}`,
    `positive cases: ${newTuplesPerCase.length} (lower bound ${lowerBound})`,
    `new tuples per case: ${newTuplesPerCase.join(' ')}`,
    `uncovered:${list(uncovered)}`,
  ];
  if (excludedTuples) lines.splice(1, 0, `excluded tuples: ${excludedTuples}`);
  let complete = !uncovered.length;
  if (spec?.rules.length) {
    const missed = uncoveredRules(spec, rows).map(
      rule => `rule ${spec.rules.indexOf(rule) + 1} (${rule.expected})`,
    );
    lines.push(
      `rules covered: ${spec.rules.length - missed.length}/${spec.rules.length}`,
    );
    lines.push(`uncovered rules:${list(missed)}`);
    if (missed.length) complete = false;
  }
  console.error(lines.join('\n'));
  return complete;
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
  const baseRule = base && matchRule(spec, base);
  if (baseRule && baseRule !== last) {
    const rule = spec.rules.indexOf(baseRule) + 1;
    warnings.push(
      `warning: negative base row matches rule ${rule} (${baseRule.expected}), not the catch-all`,
    );
  }
  const reaching = rows.filter(row => matchRule(spec, row) === last);
  if (!reaching.length) return warnings;
  for (const field of spec.fields) {
    for (const p of field.partitions.filter(p => p.valid)) {
      const named = spec.rules.some(
        rule => rule !== last && rule.when[field.name]?.includes(p.label),
      );
      const reaches = reaching.some(
        row => partitionOf(field, row[field.name])?.label === p.label,
      );
      if (!named && !reaches) {
        warnings.push(
          `warning: ${field.name}=${p.label} never reaches the catch-all (${last.expected})`,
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
    for (const input of positiveRows(domains, strength, spec))
      outcomeOf(spec, input);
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

function positiveRows(domains: Domains, strength: number, spec?: Spec): Row[] {
  const rows = coveringRows(domains, strength, excludedBy(spec, domains));
  if (spec) rows.push(...rowsForRules(spec, domains, rows));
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
  const domains = validDomains(params);
  const rows = positiveRows(domains, strength, spec);
  const positive = rows.map(input => ({
    valid: true,
    ...outcomeOf(spec, input),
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
  return [...positive, ...negative].map((c, i) => ({
    id: `TC-${String(i + 1).padStart(3, '0')}`,
    ...c,
  }));
}

/** True for a record of scalar inputs to one test case. */
export function isRow(x: unknown): x is Row {
  return isRecord(x) && Object.values(x).every(isValue);
}

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return (
    isRecord(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x))
  );
}

/** How a value that is not JSON shows in an error: `NaN`, `undefined`, `a Map`. */
function describe(value: unknown): string {
  if (typeof value === 'number' || value === undefined) return String(value);
  const name: unknown = Object.getPrototypeOf(Object(value))?.constructor?.name;
  return typeof name === 'string' && name ? `a ${name}` : typeof value;
}

/** The first item of `value` that is not JSON, as `events.0.qty is NaN`. */
function findNonJson(
  value: unknown,
  path: string,
  parents = new Set<unknown>(),
): string | undefined {
  if (isValue(value)) return undefined;
  if (!Array.isArray(value) && !isPlainObject(value)) {
    return `${path} is ${describe(value)}`;
  }
  if (parents.has(value)) return `${path} is circular`;
  parents.add(value);
  const items = Array.isArray(value)
    ? Array.from(value).entries()
    : Object.entries(value);
  for (const [key, item] of items) {
    const found = findNonJson(
      item,
      path ? `${path}.${key}` : `${key}`,
      parents,
    );
    if (found) return found;
  }
  parents.delete(value);
  return undefined;
}

/**
 * Spec fields that keep their name in the system input but get another value
 * from toInput: one line for each field, plus a warning for each negative case
 * whose faulty value changes, because its fault may not reach the system.
 */
function changedValues(
  cases: Case[],
  systemCases: {input: Record<string, unknown>}[],
): string[] {
  interface ChangeSummary {
    count: number;
    ids: string[];
  }
  const moved = new Map<string, ChangeSummary>();
  const warnings: string[] = [];
  for (const [index, testCase] of cases.entries()) {
    const system = systemCases[index].input;
    for (const [name, value] of Object.entries(testCase.input)) {
      if (!Object.hasOwn(system, name) || system[name] === value) continue;
      if (testCase.fault?.startsWith(`${name}: `)) {
        warnings.push(
          `warning: ${testCase.id}: toInput changes the faulty value ${name} from ${JSON.stringify(value)} to ${JSON.stringify(system[name])}`,
        );
      } else {
        let summary = moved.get(name);
        if (!summary) {
          summary = {count: 0, ids: []};
          moved.set(name, summary);
        }
        summary.count++;
        if (summary.ids.length < 5) summary.ids.push(testCase.id);
      }
    }
  }
  return [
    ...[...moved].map(
      ([name, {count, ids}]) =>
        `toInput changes ${name} in ${count} of ${cases.length} cases: ${ids.join(', ')}${count > ids.length ? ', ...' : ''}`,
    ),
    ...warnings,
  ];
}

function isCase(x: unknown): x is {valid?: unknown; input: Row} {
  return isRecord(x) && isRow(x.input);
}

/** Positive rows of a suite: a JSON array of rows, or a pairwise output file. */
function parseSuite(raw: unknown, file: string): Row[] {
  if (Array.isArray(raw) && raw.every(isRow)) return raw;
  const cases = isRecord(raw) ? raw.cases : undefined;
  if (Array.isArray(cases) && cases.every(isCase)) {
    return cases.filter(c => c.valid !== false).map(c => c.input);
  }
  throw new Error(
    `${file}: expected an array of rows or a pairwise output file`,
  );
}

/** Throws when the value files have no value for a partition of the spec. */
function checkPartitionValues(spec: Spec, params: Params): void {
  for (const field of spec.fields) {
    const covered = new Set<string>(
      (params[field.name] ?? []).map(item => item.partition),
    );
    const missing = field.partitions.find(
      partition => !covered.has(partition.label),
    );
    if (missing) {
      throw new Error(
        `${field.name}: partition ${missing.label} has no value in the --bva/--ep files, so pass both files or use --spec alone`,
      );
    }
  }
}

if (import.meta.main) {
  run(async () => {
    const {values: flags} = parseArgs({
      options: {
        ...inputOptions,
        bva: {type: 'string'},
        ep: {type: 'string'},
        verify: {type: 'string'},
        strength: {type: 'string'},
        debug: {type: 'boolean'},
        adapter: {type: 'string'},
      },
    });
    const spec = flags.spec || flags.name ? loadSpec(flags) : undefined;
    const files = [flags.ep, flags.bva].filter(f => f !== undefined);
    let params: Params;
    if (files.length) {
      params = merge(files.map(f => parseResult(readJson(f), f)));
      if (spec) checkPartitionValues(spec, params);
    } else if (spec) {
      params = merge([analyzePartitions(spec), analyzeBoundaries(spec)]);
    } else {
      throw new Error('use --spec, or --bva/--ep output files');
    }
    const strength =
      flags.strength === undefined
        ? (spec?.strength ?? 2)
        : Number(flags.strength);
    if (!Number.isInteger(strength) || strength < 1) {
      throw new Error('--strength must be a positive integer');
    }
    const domains = validDomains(params);

    if (flags.verify) {
      if (flags.adapter) throw new Error('--verify does not take --adapter');
      if (spec) validateAuditModel(spec, domains, params, strength);
      const rows = parseSuite(readJson(flags.verify), flags.verify);
      const known = new Map(
        Object.entries(domains).map(([name, values]) => [
          name,
          new Set(values),
        ]),
      );
      const unknown = new Set<string>();
      for (const row of rows) {
        for (const [name, value] of Object.entries(row)) {
          const domain = known.get(name);
          if (domain && value !== DONT_CARE && !domain.has(value)) {
            unknown.add(cell(name, value));
          }
        }
      }
      for (const key of unknown) {
        console.error(`warning: ${key} is in no domain`);
      }
      const kept = rows.filter(row => {
        const excluded = spec !== undefined && isExcluded(spec, row);
        if (excluded) {
          console.error(`warning: ${JSON.stringify(row)} is excluded`);
        }
        return !excluded;
      });
      const coverage = report(
        domains,
        kept,
        strength,
        excludedBy(spec, domains),
      );
      if (!coverage.totalTuples)
        console.error(
          'warning: No positive case is possible. Review the exclusions.',
        );
      if (!printReport(coverage, spec, kept)) process.exitCode = 1;
      return;
    }

    const cases = generateCases(params, spec, strength);
    const base = baseRow(domains, spec);
    const negatives = cases.some(c => !c.valid);
    if (flags.debug) {
      const rows = cases.filter(c => c.valid).map(c => c.input);
      printReport(
        report(domains, rows, strength, excludedBy(spec, domains)),
        spec,
        rows,
      );
      console.error(`negative cases: ${cases.length - rows.length}`);
      if (negatives) {
        console.error(
          `negative base row: ${JSON.stringify(base)} (expected ${outcomeOf(spec, base).expected})`,
        );
      }
      if (spec) {
        for (const w of maskWarnings(
          spec,
          rows,
          negatives ? base : undefined,
        )) {
          console.error(w);
        }
      }
    }
    const technique = `${strength}-wise`;
    const systemOut = flags.out
      ? flags.out.replace(/(\.json)?$/, '.system.json')
      : undefined;
    if (flags.adapter) {
      // ponytail: CLI only, never exposed through mcp.ts: this runs local JS.
      if (!systemOut) throw new Error('--adapter needs --out');
      const mod: unknown = await import(
        pathToFileURL(resolve(flags.adapter)).href
      );
      const toInput = isRecord(mod) ? mod.toInput : undefined;
      if (typeof toInput !== 'function') {
        throw new Error(`${flags.adapter}: must export function toInput(row)`);
      }
      const adapt = (row: Row, id: string): Record<string, unknown> => {
        try {
          const out: unknown = toInput({...row});
          if (!isPlainObject(out)) {
            let got = isValue(out) ? JSON.stringify(out) : describe(out);
            if (Array.isArray(out)) got = 'an array';
            throw new Error(
              `toInput must return a JSON object (it returned ${got})`,
            );
          }
          const nonJson = findNonJson(out, '');
          if (nonJson) {
            throw new Error(`toInput must return a JSON object (${nonJson})`);
          }
          return out;
        } catch (e) {
          throw new Error(
            `${id}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      };
      const systemCases = cases.map(c => ({
        ...c,
        input: adapt(c.input, c.fault ? `${c.id} (${c.fault})` : c.id),
      }));
      const validInputs = new Map<string, string>([
        ...systemCases
          .filter(c => c.valid)
          .map((c): [string, string] => [JSON.stringify(c.input), c.id]),
      ]);
      if (negatives) {
        validInputs.set(JSON.stringify(adapt(base, 'base row')), 'base row');
      }
      for (const c of systemCases) {
        const match = !c.valid
          ? validInputs.get(JSON.stringify(c.input))
          : undefined;
        if (match) {
          throw new Error(
            `${c.id}: toInput maps the negative case (${c.fault}) onto a valid row (${match}), which hides its fault`,
          );
        }
      }
      for (const line of changedValues(cases, systemCases)) {
        console.error(line);
      }
      write(systemOut, {
        technique,
        strength,
        cases: systemCases,
      });
    } else if (systemOut) {
      rmSync(systemOut, {force: true});
    }
    write(flags.out, {technique, strength, cases});
  });
}
