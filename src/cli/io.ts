/** @fileoverview Read CLI arguments and JSON files and write results. */

import {readFileSync, writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {parseSpec, type Spec, type Result} from '../model/spec.ts';
import type {Value} from '../model/values.ts';

const USAGE =
  'use --spec file.json, or --name with --min/--max[/--step] or --values a,b,c';

/** CLI options shared by every technique script. */
export const inputOptions = {
  spec: {type: 'string'},
  out: {type: 'string'},
  name: {type: 'string'},
  type: {type: 'string'},
  min: {type: 'string'},
  max: {type: 'string'},
  step: {type: 'string'},
  values: {type: 'string'},
  invalid: {type: 'string'},
} as const;

type SpecFlags = Partial<Record<keyof typeof inputOptions, string>>;

/** Parses a comma-separated CLI list, keeping numbers, booleans and null typed. */
function parseList(list: string): Value[] {
  return list
    .split(',')
    .filter(Boolean)
    .map(item => {
      if (item === 'null') return null;
      if (item === 'true' || item === 'false') return item === 'true';
      return String(Number(item)) === item ? Number(item) : item;
    });
}

/** Loads a spec file, or builds a one-field spec from CLI flags. */
export function loadSpec(flags: SpecFlags): Spec {
  if (flags.spec) return parseSpec(readJson(flags.spec));
  if (!flags.name) throw new Error(USAGE);
  const type = flags.type ?? (flags.values === undefined ? 'number' : 'enum');
  const [minKey, maxKey] =
    type === 'string' ? ['minLength', 'maxLength'] : ['min', 'max'];
  const field: Record<string, unknown> = {name: flags.name, type};
  if (flags.values !== undefined) field.values = parseList(flags.values);
  if (flags.invalid !== undefined) field.invalid = parseList(flags.invalid);
  if (flags.step !== undefined) field.step = Number(flags.step);
  if (flags.min !== undefined) field[minKey] = Number(flags.min);
  if (flags.max !== undefined) field[maxKey] = Number(flags.max);
  return parseSpec({fields: [field]});
}

/** Reads and parses a JSON file; the result is untrusted. */
export function readJson(file: string): unknown {
  try {
    // On Linux a child process cannot reopen a socket-backed stdin by path.
    return JSON.parse(readFileSync(file === '/dev/stdin' ? 0 : file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Writes JSON to `out`, or to stdout when `out` is not set. */
export function write(out: string | undefined, data: unknown): void {
  const json = JSON.stringify(data, null, 2) + '\n';
  if (out) writeFileSync(out, json);
  else process.stdout.write(json);
}

/** Runs a CLI entry point, printing errors as `error: <message>`. */
export function run(main: () => void | Promise<void>): void {
  Promise.resolve()
    .then(main)
    .catch((e: unknown) => {
      console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}

/** Single-technique commands take the same flags and return the same JSON shape. */
export function runTechnique(analyze: (spec: Spec) => Result) {
  run(() => {
    const {values} = parseArgs({options: inputOptions});
    write(values.out, analyze(loadSpec(values)));
  });
}
