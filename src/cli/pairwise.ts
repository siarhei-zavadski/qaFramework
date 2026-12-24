/** @fileoverview CLI flags, coverage reports and file output for t-wise suites. */

import {lstatSync, rmSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {
  generatedPath,
  mcpOutput,
  inputOptions,
  loadSpec,
  readJson,
  write,
} from './io.ts';
import {adaptCases} from './adapter.ts';
import {
  excludedBy,
  validateAuditModel,
  maskWarnings,
  generateSuite,
} from '../design/generate.ts';
import {
  parseResult,
  partitionOf,
  type Partition,
  type Result,
  type Spec,
} from '../model/spec.ts';
import {
  isRecord,
  isRow,
  type Row,
  type Domains,
  type Value,
} from '../model/values.ts';
import {
  paramsFromSpec,
  merge,
  validDomains,
  type Params,
} from '../design/inputs.ts';
import {outcomeOf, uncoveredRules} from '../design/rules.ts';
import {cell, report, type Report} from '../design/tuples.ts';

/** Marks a cell as "any value" in a hand-written suite passed to --verify. */
const DONT_CARE = '-';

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
    `positive cases: ${rows.length} (lower bound ${lowerBound})`,
    `new tuples per case: ${newTuplesPerCase.join(' ')}`,
    `uncovered:${list(uncovered)}`,
  ];
  if (excludedTuples) lines.splice(1, 0, `excluded tuples: ${excludedTuples}`);
  const partial = newTuplesPerCase.length - rows.length;
  if (partial) lines.splice(-2, 0, `partial cases: ${partial}`);
  let complete = totalTuples > 0 && !uncovered.length;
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

/** Credit known tuples in feasible wildcard rows. Only full rows can hit rules. */
function verifyRows(
  rows: Row[],
  domains: Domains,
  params: Params,
  spec?: Spec,
) {
  const columns = Object.entries(domains).map(([name, values]) => ({
    name,
    samples: new Set(values),
    field: spec?.fields.find(f => f.name === name),
    invalidDash: params[name].some(
      item => !item.valid && item.value === DONT_CARE,
    ),
  }));
  const excluded = excludedBy(spec, domains);
  const unknown = new Set<string>();
  const kept: Row[] = [];
  const complete: Row[] = [];
  let skipped = 0;
  for (const row of rows) {
    const input: Row = {};
    let invalid = false;
    for (const {name, samples, field, invalidDash} of columns) {
      if (!Object.hasOwn(row, name)) {
        invalid = true;
        continue;
      }
      const value = row[name];
      const sampled = samples.has(value);
      const partition = field && partitionOf(field, value);
      if (
        value === DONT_CARE &&
        !sampled &&
        !invalidDash &&
        !partition?.valid &&
        !partition?.values
      )
        continue;
      if (!sampled) unknown.add(cell(name, value));
      if (field ? !partition?.valid : !sampled) invalid = true;
      input[name] = value;
    }
    if (invalid) {
      skipped++;
      continue;
    }
    if (excluded?.(input)) {
      console.error(`warning: ${JSON.stringify(row)} is excluded`);
      continue;
    }
    kept.push(input);
    if (Object.keys(input).length === columns.length) complete.push(input);
  }
  for (const key of unknown) console.error(`warning: ${key} is in no domain`);
  if (skipped)
    console.error(
      `warning: skipped ${skipped} rows with missing or invalid values`,
    );
  return {kept, complete, excluded};
}

/** Check each sample before merge can hide a conflicting duplicate. */
function checkPartitionValues(spec: Spec, results: Result[]): void {
  const names = new Set(spec.fields.map(field => field.name));
  for (const {fields} of results) {
    for (const name of Object.keys(fields)) {
      if (!names.has(name))
        throw new Error(`${name}: unknown field in --bva/--ep files`);
    }
  }
  for (const field of spec.fields) {
    // Index sets once to check large enums in linear time.
    const sets = new Map<Value, Partition>();
    for (const partition of field.partitions) {
      for (const value of partition.values ?? []) sets.set(value, partition);
    }
    const ranges = {
      ...field,
      partitions: field.partitions.filter(p => !p.values),
    };
    const covered = new Set<string>();
    for (const {fields} of results) {
      for (const item of fields[field.name] ?? []) {
        const actual = sets.get(item.value) ?? partitionOf(ranges, item.value);
        if (actual?.label !== item.partition || actual.valid !== item.valid) {
          const expected = actual
            ? `${actual.label} (valid=${actual.valid})`
            : 'no partition';
          throw new Error(
            `${field.name}: ${JSON.stringify(item.value)} has partition ` +
              `${item.partition} (valid=${item.valid}) in --bva/--ep files, ` +
              `but --spec gives ${expected}`,
          );
        }
        covered.add(item.partition);
      }
    }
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

/** Generate a suite or verify supplied rows against the requested domains. */
export async function main() {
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
    const results = files.map(f => parseResult(readJson(f), f));
    if (spec) checkPartitionValues(spec, results);
    params = merge(results);
    if (!Object.keys(params).length)
      throw new Error('no fields in --bva/--ep files');
  } else if (spec) {
    params = paramsFromSpec(spec);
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
  if (flags.verify !== undefined) {
    if (!flags.verify.trim()) throw new Error('--verify needs a file');
    const domains = validDomains(params);
    if (flags.adapter) throw new Error('--verify does not take --adapter');
    if (spec) validateAuditModel(spec, domains, params, strength);
    const rows = parseSuite(readJson(flags.verify), flags.verify);
    const {kept, complete, excluded} = verifyRows(rows, domains, params, spec);
    const coverage = report(domains, kept, strength, excluded);
    if (!coverage.totalTuples)
      console.error(
        'warning: No positive case is possible. Review the exclusions.',
      );
    if (!printReport(coverage, spec, complete)) process.exitCode = 1;
    return;
  }

  const {cases, domains, base} = generateSuite(params, spec, strength);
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
      for (const w of maskWarnings(spec, rows, negatives ? base : undefined)) {
        console.error(w);
      }
    }
  }
  const effective = Math.min(strength, Object.keys(domains).length);
  const metadata = {
    technique: `${effective}-wise`,
    strength: effective,
    ...(strength !== effective && {requestedStrength: strength}),
  };
  const systemOut = flags.out
    ? flags.out.replace(/(\.json)?$/, '.system.json')
    : undefined;
  if (flags.out && systemOut && !mcpOutput) {
    // Validate both destinations before writing or retiring either file.
    for (const path of [flags.out, systemOut]) {
      const current = lstatSync(path, {throwIfNoEntry: false});
      if (current && !current.isFile())
        throw new Error(`${path}: expected a regular output file`);
    }
  }
  if (flags.adapter) {
    // ponytail: CLI only, never exposed through mcp.ts: this runs local JS.
    if (!systemOut) throw new Error('--adapter needs --out');

    const {systemCases, warnings} = await adaptCases(
      flags.adapter,
      cases,
      negatives ? base : undefined,
    );
    for (const line of warnings) console.error(line);
    write(systemOut, {...metadata, cases: systemCases});
  } else if (
    systemOut &&
    mcpOutput &&
    lstatSync(generatedPath(systemOut, false), {throwIfNoEntry: false})
  ) {
    throw new Error('Adapter output already exists. Choose a new name.');
  }
  write(flags.out, {...metadata, cases});
  if (systemOut && !flags.adapter && !mcpOutput)
    rmSync(systemOut, {force: true});
}
