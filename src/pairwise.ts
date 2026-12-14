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
  sameValue,
  write,
  type Item,
  type Result,
  type Spec,
  type Value,
} from './spec.ts';

type Params = Record<string, Item[]>;
type Domains = Record<string, Value[]>;
type Row = Record<string, Value>;
type Excluded = (row: Partial<Row>) => boolean;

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
  input: Row;
  /** The single invalid value of a negative case. */
  fault?: string;
}

/** Coverage of a set of rows against all t-tuples of the valid values. */
export interface Report {
  strength: number;
  totalTuples: number;
  /** Tuples left out because they match an `exclude` entry. */
  excludedTuples: number;
  newTuplesPerCase: number[];
  lowerBound: number;
  uncovered: string[];
}

/** Marks a cell as "any value" in a hand-written suite passed to --verify. */
const DONT_CARE = '-';
/** Candidate rows tried per generated row; more is smaller but slower. */
const CANDIDATES = 8;
/** Most t-tuples held in memory; larger inputs fail instead of crashing. */
const MAX_TUPLES = 1_000_000;

function cell(name: string, value: Value): string {
  return `${name}=${JSON.stringify(value)}`;
}

function keyOfCells(cells: string[]): string {
  return cells.sort().join(' & ');
}

function tupleKey(row: Row, names: string[]): string {
  return keyOfCells(names.map(name => cell(name, row[name])));
}

function combinations<T>(items: T[], size: number): T[][] {
  if (size === 0) return [[]];
  return items.flatMap((item, i) =>
    combinations(items.slice(i + 1), size - 1).map(rest => [item, ...rest]),
  );
}

function namesBySizeDesc(domains: Domains): string[] {
  return Object.keys(domains).sort(
    (a, b) => domains[b].length - domains[a].length,
  );
}

/** Deterministic PRNG (mulberry32) so the same spec yields the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Merges technique results per field, dropping duplicate values. */
export function merge(results: Result[]): Params {
  const params: Params = {};
  for (const result of results) {
    for (const [name, items] of Object.entries(result.fields)) {
      const list = (params[name] ??= []);
      for (const item of items) {
        const label = `${result.technique} ${item.label}`;
        const existing = list.find(x => sameValue(x.value, item.value));
        if (!existing) {
          list.push({...item, label});
        } else if (existing.valid !== item.valid) {
          throw new Error(
            `${name}: ${JSON.stringify(item.value)} is valid in one of ` +
              `"${existing.label}", "${label}" and invalid in the other`,
          );
        }
      }
    }
  }
  return params;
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

/** Number of t-tuples of the domains, without building them. */
function tupleCount(domains: Domains, strength: number): number {
  // counts[size]: tuples over `size` of the fields seen so far.
  const counts = [1, ...Array.from<number>({length: strength}).fill(0)];
  for (const values of Object.values(domains)) {
    for (let size = strength; size > 0; size--) {
      counts[size] += counts[size - 1] * values.length;
    }
  }
  return counts[strength];
}

/** All t-tuples of the domains that are not excluded, keyed by tupleKey. */
function allTuples(
  domains: Domains,
  strength: number,
  excluded: Excluded,
): Map<string, Row> {
  const count = tupleCount(domains, strength);
  if (count > MAX_TUPLES) {
    throw new Error(
      `strength ${strength}: ${count} tuples exceed the ${MAX_TUPLES} budget, so lower the strength or use fewer values`,
    );
  }
  const tuples = new Map<string, Row>();
  for (const names of combinations(namesBySizeDesc(domains), strength)) {
    const rows = names.reduce<Row[]>(
      (partial, name) =>
        partial.flatMap(row => domains[name].map(v => ({...row, [name]: v}))),
      [{}],
    );
    for (const row of rows) {
      if (!excluded(row)) tuples.set(tupleKey(row, names), row);
    }
  }
  return tuples;
}

function rowTuples(
  row: Partial<Row>,
  names: string[],
  strength: number,
): string[] {
  const known: Row = {};
  for (const name of names) {
    const value = row[name];
    if (value !== undefined) known[name] = value;
  }
  return combinations(Object.keys(known), strength).map(combo =>
    tupleKey(known, combo),
  );
}

/**
 * One greedy candidate row: start from an uncovered tuple, then give each
 * remaining field the value that covers the most uncovered tuples, among the
 * values that leave the row a completion outside every exclude.
 */
function candidateRow(
  domains: Domains,
  order: string[],
  seed: Row,
  uncovered: Map<string, Row>,
  strength: number,
  excluded: Excluded,
): Row {
  const row: Row = {...seed};
  for (const name of order) {
    if (name in row) continue;
    const partnerCells = combinations(Object.keys(row), strength - 1).map(p =>
      p.map(n => cell(n, row[n])),
    );
    let best = domains[name][0];
    let bestScore = -1;
    for (const value of domains[name]) {
      if (excluded({...row, [name]: value})) continue;
      const own = cell(name, value);
      const score = partnerCells.filter(p =>
        uncovered.has(keyOfCells([...p, own])),
      ).length;
      if (score > bestScore) {
        best = value;
        bestScore = score;
      }
    }
    row[name] = best;
  }
  return row;
}

/**
 * The exclude test of a spec: true when every completion of the row, over the
 * fields that excludes name, matches an exclude. A partition sample stands for
 * its partition, because an exclude names labels. Nothing is excluded without
 * excludes.
 */
function excludedBy(spec: Spec | undefined, domains: Domains): Excluded {
  if (!spec?.exclude.length) return () => false;
  const named = [
    ...new Set(spec.exclude.flatMap(when => Object.keys(when))),
  ].filter(name => name in domains);
  const samples = new Map(
    named.map(name => [name, partitionSamples(spec, domains, name)]),
  );
  const labelOf = (name: string, value: Value | undefined) => {
    const field = spec.fields.find(f => f.name === name);
    return field && value !== undefined
      ? partitionOf(field, value)?.label
      : undefined;
  };
  // ponytail: backtracking over one sample per partition of the named fields,
  // memoized by their labels; exponential in the named field count, fine for
  // a handful of fields. Use a SAT solver if excludes get large.
  const known = new Map<string, boolean>();
  const blocked = (row: Partial<Row>): boolean => {
    const key = JSON.stringify(named.map(name => labelOf(name, row[name])));
    const cached = known.get(key);
    if (cached !== undefined) return cached;
    const open = named.find(name => row[name] === undefined);
    const result =
      isExcluded(spec, row) ||
      (open !== undefined &&
        (samples.get(open) ?? []).every(value =>
          blocked({...row, [open]: value}),
        ));
    known.set(key, result);
    return result;
  };
  return blocked;
}

/** Rows of valid values that cover every t-tuple at least once. */
export function coveringRows(
  domains: Domains,
  strength: number,
  excluded: Excluded = () => false,
): Row[] {
  // ponytail: greedy AETG, best of CANDIDATES random field orders per row;
  // each row costs O(candidates * fields * values * C(fields, t-1)) key
  // builds (20 fields x 10 values: ~1 s at t=2; 455k tuples at t=3: ~50 s),
  // and every tuple is held in memory up to MAX_TUPLES. Switch to IPOG if
  // suites get larger or need to be closer to the lower bound.
  const names = namesBySizeDesc(domains);
  const size = Math.min(strength, names.length);
  if (size < 1) return [];
  const uncovered = allTuples(domains, size, excluded);
  const random = seededRandom(1);
  const rows: Row[] = [];
  for (const [, seed] of uncovered) {
    let best: Row = seed;
    let bestGain = -1;
    for (let i = 0; i < CANDIDATES; i++) {
      const order = i === 0 ? names : shuffle(names, random);
      const row = candidateRow(domains, order, seed, uncovered, size, excluded);
      const gain = rowTuples(row, names, size).filter(k =>
        uncovered.has(k),
      ).length;
      if (gain > bestGain) {
        best = row;
        bestGain = gain;
      }
    }
    for (const key of rowTuples(best, names, size)) uncovered.delete(key);
    rows.push(Object.fromEntries(Object.keys(domains).map(n => [n, best[n]])));
  }
  return rows;
}

/** How well `rows` cover the t-tuples of `domains`. */
export function report(
  domains: Domains,
  rows: Partial<Row>[],
  strength: number,
  excluded: Excluded = () => false,
): Report {
  const names = Object.keys(domains);
  const size = Math.min(strength, names.length);
  const all = allTuples(domains, size, excluded);
  const seen = new Set<string>();
  const newTuplesPerCase = rows.map(row => {
    let fresh = 0;
    for (const key of rowTuples(row, names, size)) {
      if (all.has(key) && !seen.has(key)) {
        seen.add(key);
        fresh++;
      }
    }
    return fresh;
  });
  const tuplesPerFields = new Map<string, number>();
  for (const tuple of all.values()) {
    const fields = Object.keys(tuple).join();
    tuplesPerFields.set(fields, (tuplesPerFields.get(fields) ?? 0) + 1);
  }
  return {
    strength: size,
    totalTuples: all.size,
    excludedTuples: tupleCount(domains, size) - all.size,
    newTuplesPerCase,
    lowerBound: Math.max(0, ...tuplesPerFields.values()),
    uncovered: [...all.keys()].filter(k => !seen.has(k)),
  };
}

function printReport(
  coverage: Report,
  spec: Spec | undefined,
  rows: Row[],
): void {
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
  if (spec?.rules.length) {
    const missed = uncoveredRules(spec, rows).map(
      rule => `rule ${spec.rules.indexOf(rule) + 1} (${rule.expected})`,
    );
    lines.push(
      `rules covered: ${spec.rules.length - missed.length}/${spec.rules.length}`,
    );
    lines.push(`uncovered rules:${list(missed)}`);
  }
  console.error(lines.join('\n'));
}

/**
 * The row every negative case starts from: each field's EP value of its first
 * declared valid partition (ranges are sorted, so not values[0]).
 */
function baseRow(domains: Domains, spec?: Spec): Row {
  const base: Row = {};
  for (const [name, values] of Object.entries(domains)) {
    const field = spec?.fields.find(f => f.name === name);
    base[name] =
      (field &&
        values.find(v => partitionOf(field, v)?.label === field.firstValid)) ??
      values[0];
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
  const rows = coveringRows(domains, strength, excludedBy(spec, domains));
  if (spec) rows.push(...rowsForRules(spec, domains, rows));
  const positive = rows.map(input => ({
    valid: true,
    ...outcomeOf(spec, input),
    input,
  }));
  const base = baseRow(domains, spec);
  const negative = Object.entries(params).flatMap(([name, items]) =>
    items
      .filter(i => !i.valid)
      .map(i => ({
        valid: false,
        expected: 'invalid',
        input: {...base, [name]: i.value},
        fault: `${name}: ${i.label}`,
      })),
  );
  if (negative.length && spec && isExcluded(spec, base)) {
    throw new Error(
      `negative base row ${JSON.stringify(base)} is excluded, so declare first a partition that can occur`,
    );
  }
  return [...positive, ...negative].map((c, i) => ({
    id: `TC-${String(i + 1).padStart(3, '0')}`,
    ...c,
  }));
}

function isRow(x: unknown): x is Row {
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
  const moved = new Map<string, string[]>();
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
        moved.set(name, [...(moved.get(name) ?? []), testCase.id]);
      }
    }
  }
  return [
    ...[...moved].map(
      ([name, ids]) =>
        `toInput changes ${name} in ${ids.length} of ${cases.length} cases: ${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''}`,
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
      const rows = parseSuite(readJson(flags.verify), flags.verify);
      const known = new Set(
        Object.entries(domains).flatMap(([name, values]) =>
          values.map(value => cell(name, value)),
        ),
      );
      const unknown = new Set<string>();
      for (const row of rows) {
        for (const [name, value] of Object.entries(row)) {
          const key = cell(name, value);
          if (
            Object.hasOwn(domains, name) &&
            value !== DONT_CARE &&
            !known.has(key)
          ) {
            unknown.add(key);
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
      printReport(coverage, spec, kept);
      const missedRules = spec ? uncoveredRules(spec, kept).length : 0;
      if (coverage.uncovered.length || missedRules) process.exitCode = 1;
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
