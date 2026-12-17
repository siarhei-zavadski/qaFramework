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
import {parseResult, type Spec} from '../model/spec.ts';
import {isRecord, isRow, type Row} from '../model/values.ts';
import {
  paramsFromSpec,
  merge,
  validDomains,
  type Params,
} from '../design/inputs.ts';
import {isExcluded, outcomeOf, uncoveredRules} from '../design/rules.ts';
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
    params = merge(files.map(f => parseResult(readJson(f), f)));
    if (spec) checkPartitionValues(spec, params);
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
  if (flags.verify) {
    const domains = validDomains(params);
    if (flags.adapter) throw new Error('--verify does not take --adapter');
    if (spec) validateAuditModel(spec, domains, params, strength);
    const rows = parseSuite(readJson(flags.verify), flags.verify);
    const known = new Map(
      Object.entries(domains).map(([name, values]) => [name, new Set(values)]),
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
    const coverage = report(domains, kept, strength, excludedBy(spec, domains));
    if (!coverage.totalTuples)
      console.error(
        'warning: No positive case is possible. Review the exclusions.',
      );
    if (!printReport(coverage, spec, kept)) process.exitCode = 1;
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
  const technique = `${strength}-wise`;
  const systemOut = flags.out
    ? flags.out.replace(/(\.json)?$/, '.system.json')
    : undefined;
  if (flags.adapter) {
    // ponytail: CLI only, never exposed through mcp.ts: this runs local JS.
    if (!systemOut) throw new Error('--adapter needs --out');

    const {systemCases, warnings} = await adaptCases(
      flags.adapter,
      cases,
      negatives ? base : undefined,
    );
    for (const line of warnings) console.error(line);
    write(systemOut, {
      technique,
      strength,
      cases: systemCases,
    });
  } else if (systemOut) {
    if (!mcpOutput) rmSync(systemOut, {force: true});
    else if (
      lstatSync(generatedPath(systemOut, false), {throwIfNoEntry: false})
    )
      throw new Error('Adapter output already exists. Choose a new name.');
  }
  write(flags.out, {technique, strength, cases});
}
