/** @fileoverview CLI flags, coverage reports and file output for t-wise suites. */

import {
  accessSync,
  chmodSync,
  constants,
  lstatSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {
  generatedPath,
  mcpOutput,
  inputOptions,
  optionalSpec,
  parseNumber,
  protectInputs,
  readJson,
  sameFile,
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
  type Result,
  type Rule,
  type Spec,
} from '../model/spec.ts';
import {isRecord, isRow, type Row, type Domains} from '../model/values.ts';
import {
  paramsFromSpec,
  merge,
  validDomains,
  type Params,
} from '../design/inputs.ts';
import {
  indexPartitions,
  matchedRules,
  matchRuleWithLookup,
  outcomeOf,
  ruleOutcome,
} from '../design/rules.ts';
import {cell, report, type Report} from '../design/tuples.ts';

/** Marks a cell as "any value" in a hand-written suite passed to --verify. */
const DONT_CARE = '-';

/** Print coverage and return whether the suite covers all tuples and rules. */
function printReport(
  coverage: Report,
  spec: Spec | undefined,
  rows: Row[],
  evaluated?: ReadonlySet<Rule>,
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
    const hit = evaluated ?? matchedRules(spec, rows);
    const missed = spec.rules.flatMap((rule, index) =>
      hit.has(rule) ? [] : [`rule ${index + 1} (${rule.expected})`],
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

/** Only declared input cells must be scalar. Extra columns can hold assertions. */
function suiteRow(input: unknown, domains: Domains, error: Error): Row {
  if (!isRecord(input)) throw error;
  const row = Object.fromEntries(
    Object.entries(input).filter(([name]) => Object.hasOwn(domains, name)),
  );
  if (!isRow(row)) throw error;
  return row;
}

/** Positive rows of a suite: a JSON array of rows, or a pairwise output file. */
function parseSuite(raw: unknown, file: string, domains: Domains): Row[] {
  const error = new Error(
    `${file}: expected an array of rows or a pairwise output file`,
  );
  if (Array.isArray(raw))
    return raw.map(input => suiteRow(input, domains, error));
  if (!isRecord(raw) || !Array.isArray(raw.cases)) throw error;
  return raw.cases.flatMap(item => {
    if (
      !isRecord(item) ||
      (item.valid !== undefined && typeof item.valid !== 'boolean')
    )
      throw error;
    const row = suiteRow(item.input, domains, error);
    return item.valid === false ? [] : [row];
  });
}

/** Credit known tuples in feasible wildcard rows. Only full rows can hit rules. */
function verifyRows(
  rows: Row[],
  domains: Domains,
  params: Params,
  lookup: typeof partitionOf,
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
      // These samples already passed model validation or came from the spec.
      if (samples.has(value)) {
        input[name] = value;
        continue;
      }
      const partition = field && lookup(field, value);
      if (
        value === DONT_CARE &&
        !invalidDash &&
        !partition?.valid &&
        !partition?.values
      )
        continue;
      unknown.add(cell(name, value));
      if (!partition?.valid) invalid = true;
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
function checkPartitionValues(
  spec: Spec,
  results: Result[],
  lookup: typeof partitionOf,
): void {
  const names = new Set(spec.fields.map(field => field.name));
  for (const {fields} of results) {
    for (const name of Object.keys(fields)) {
      if (!names.has(name))
        throw new Error(`${name}: unknown field in --bva/--ep files`);
    }
  }
  for (const field of spec.fields) {
    const covered = new Set<string>();
    for (const {fields} of results) {
      for (const item of fields[field.name] ?? []) {
        const actual = lookup(field, item.value);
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

function outputFile(path: string, replace: boolean) {
  const file = lstatSync(path, {throwIfNoEntry: false, bigint: true});
  if (!file) return;
  if (!file.isFile())
    throw new Error(`${path}: expected a regular output file`);
  if (replace) accessSync(path, constants.W_OK);
  return file;
}

interface OutputPair {
  out: string;
  systemOut: string;
  inputs: string[];
}

/** Each primary owns exactly one companion, which cannot itself be a primary. */
function companionPath(out: string) {
  if (!out.endsWith('.json') || /\.system\.json$/i.test(out))
    throw new Error(
      '--out needs a .json file. The .system.json suffix is reserved for adapter output.',
    );
  return out.replace(/\.json$/, '.system.json');
}

function checkOutputs(
  {out, systemOut, inputs}: OutputPair,
  withAdapter: boolean,
) {
  const primary = outputFile(out, true);
  const system = outputFile(systemOut, withAdapter);
  if (sameFile(primary, system))
    throw new Error(`${out} and ${systemOut}: expected distinct output files`);
  protectInputs(inputs, primary, system);
  if (system && !primary)
    throw new Error(
      `${systemOut}: companion exists without its suite. Choose a new name.`,
    );
  return {primary, system};
}

/**
 * Stage both local files on the destination filesystem. The primary rename
 * comes last, so only the adapter file needs rollback on an ordinary failure.
 * The pair is not atomic across crashes or concurrent writers.
 */
function publish(pair: OutputPair, suite: unknown, adapted?: unknown) {
  const {out, systemOut} = pair;
  const {primary, system} = checkOutputs(pair, adapted !== undefined);
  const dir = mkdtempSync(join(realpathSync(dirname(out)), '.pairwise-'));
  const staged = join(dir, 'suite');
  const sibling = join(dir, 'system');
  const backup = join(dir, 'previous');
  let saved = false;
  let installed = false;
  try {
    write(staged, suite);
    if (primary) chmodSync(staged, Number(primary.mode & 0o777n));
    if (adapted !== undefined) {
      write(sibling, adapted);
      if (system) chmodSync(sibling, Number(system.mode & 0o777n));
    }
    if (system) {
      renameSync(systemOut, backup);
      saved = true;
    }
    if (adapted !== undefined) {
      renameSync(sibling, systemOut);
      installed = true;
    }
    renameSync(staged, out);
    saved = false;
  } catch (error) {
    try {
      if (saved) {
        renameSync(backup, systemOut);
        saved = false;
      } else if (installed) unlinkSync(systemOut);
    } catch (rollback) {
      const location = saved ? ` Backup retained at ${backup}.` : '';
      throw new Error(`${error}. Rollback failed: ${rollback}.${location}`);
    }
    throw error;
  } finally {
    // Keep the only backup if restoring it also failed.
    if (!saved) {
      try {
        rmSync(dir, {recursive: true, force: true});
      } catch (error) {
        console.error(`warning: could not clean up ${dir}: ${error}`);
      }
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
  for (const flag of ['ep', 'bva', 'adapter', 'verify', 'out'] as const) {
    if (flags[flag]?.trim() === '') throw new Error(`--${flag} needs a file`);
  }
  if (flags.verify && flags.out)
    throw new Error('--verify does not take --out');
  if (flags.verify && flags.adapter)
    throw new Error('--verify does not take --adapter');
  const spec = optionalSpec(flags);
  const files: string[] = [];
  const results: Result[] = [];
  for (const technique of ['ep', 'bva'] as const) {
    const file = flags[technique];
    if (!file) continue;
    const result = parseResult(readJson(file), file);
    if (result.technique !== technique)
      throw new Error(
        `--${technique}: ${file} has technique ${result.technique}, expected ${technique}`,
      );
    files.push(file);
    results.push(result);
  }
  const lookup =
    spec && (files.length || flags.verify)
      ? indexPartitions(spec)
      : partitionOf;
  let params: Params;
  if (files.length) {
    if (spec) checkPartitionValues(spec, results, lookup);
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
      : parseNumber(flags.strength);
  if (!Number.isInteger(strength) || strength < 1) {
    throw new Error('--strength must be a positive integer');
  }
  if (flags.verify !== undefined) {
    const domains = validDomains(params);
    if (spec) validateAuditModel(spec, domains, params, strength);
    const rows = parseSuite(readJson(flags.verify), flags.verify, domains);
    const {kept, complete, excluded} = verifyRows(
      rows,
      domains,
      params,
      lookup,
      spec,
    );
    // Complete supplied rows can reach formula errors between model samples.
    let evaluated: Set<Rule> | undefined;
    if (spec?.rules.some(rule => rule.formula)) {
      evaluated = new Set<Rule>();
      for (const row of complete) {
        const rule = matchRuleWithLookup(spec, row, lookup);
        if (rule) evaluated.add(rule);
        ruleOutcome(rule, row);
      }
    }
    const coverage = report(domains, kept, strength, excluded);
    if (!coverage.totalTuples)
      console.error(
        'warning: No positive case is possible. Review the exclusions.',
      );
    // The MCP worker distinguishes gaps from errors without inspecting user text.
    if (!printReport(coverage, spec, complete, evaluated))
      process.exitCode = mcpOutput ? 2 : 1;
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
  const adapter = flags.adapter && resolve(flags.adapter);
  const pair = flags.out
    ? {
        out: flags.out,
        systemOut: companionPath(flags.out),
        inputs: [flags.spec, ...files, adapter].filter(f => f !== undefined),
      }
    : undefined;
  let adapted;
  if (adapter) {
    // ponytail: CLI only, never exposed through mcp.ts: this runs local JS.
    if (!pair) throw new Error('--adapter needs --out');
    // Reject bad destinations before running local code. Recheck at publication.
    if (!mcpOutput) checkOutputs(pair, true);

    const {systemCases, warnings} = await adaptCases(
      adapter,
      cases,
      negatives ? base : undefined,
    );
    for (const line of warnings) console.error(line);
    adapted = {...metadata, cases: systemCases};
  } else if (
    pair &&
    mcpOutput &&
    lstatSync(generatedPath(pair.systemOut, false), {throwIfNoEntry: false})
  ) {
    throw new Error('Adapter output already exists. Choose a new name.');
  }
  const suite = {...metadata, cases};
  if (pair && !mcpOutput) return publish(pair, suite, adapted);
  if (pair && adapted) write(pair.systemOut, adapted);
  write(flags.out, suite);
}
