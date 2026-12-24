/** @fileoverview Read CLI arguments and JSON files and write results. */

import {
  readFileSync,
  writeFileSync,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  statSync,
  unlinkSync,
  type BigIntStats,
} from 'node:fs';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {parseSpec, type Spec, type Result} from '../model/spec.ts';
import {numberError, parseJson, type Value} from '../model/values.ts';

const USAGE =
  'use --spec file.json, or --name with --min/--max[/--step] or --values a,b,c';

const fieldOptions = {
  name: {type: 'string'},
  type: {type: 'string'},
  min: {type: 'string'},
  max: {type: 'string'},
  step: {type: 'string'},
  values: {type: 'string'},
  invalid: {type: 'string'},
} as const;

/** CLI options shared by every technique script. */
export const inputOptions = {
  spec: {type: 'string'},
  out: {type: 'string'},
  ...fieldOptions,
} as const;

type SpecFlags = Partial<Record<keyof typeof inputOptions, string>>;

/** An empty flag means an empty list. Empty cells within a list are strings. */
function parseList(list: string): Value[] {
  if (list === '') return [];
  return list.split(',').map(item => {
    if (item === 'null') return null;
    if (item === 'true' || item === 'false') return item === 'true';
    const number = Number(item);
    return Number.isFinite(number) && String(number) === item ? number : item;
  });
}

/** Keep decimal flag forms such as +.5 while checking for rounding. */
export function parseNumber(text: string): number {
  let source = text.trim().replace(/^\+/, '');
  const value = Number(text);
  if (!source) throw new Error('Expected a number');
  if (Number.isFinite(value) && /^0[xob]/i.test(source))
    source = BigInt(source).toString();
  const message = numberError(source, value);
  if (message) throw new Error(message);
  return value;
}

/** Pairwise also accepts technique files without a spec. */
export function optionalSpec(flags: SpecFlags): Spec | undefined {
  const shorthand = Object.keys(flags).find(key =>
    Object.hasOwn(fieldOptions, key),
  );
  if (flags.spec !== undefined) {
    if (!flags.spec.trim()) throw new Error('--spec needs a file');
    if (shorthand) throw new Error(`--spec does not take --${shorthand}`);
    return parseSpec(readJson(flags.spec));
  }
  if (!shorthand) return;
  if (!flags.name) throw new Error(USAGE);
  const type = flags.type ?? (flags.values === undefined ? 'number' : 'enum');
  const [minKey, maxKey] =
    type === 'string' ? ['minLength', 'maxLength'] : ['min', 'max'];
  const field: Record<string, unknown> = {name: flags.name, type};
  if (flags.values !== undefined) field.values = parseList(flags.values);
  if (flags.invalid !== undefined) field.invalid = parseList(flags.invalid);
  if (flags.step !== undefined) field.step = parseNumber(flags.step);
  if (flags.min !== undefined) field[minKey] = parseNumber(flags.min);
  if (flags.max !== undefined) field[maxKey] = parseNumber(flags.max);
  return parseSpec({fields: [field]});
}

/** Loads a spec file, or builds a one-field spec from CLI flags. */
export function loadSpec(flags: SpecFlags): Spec {
  const spec = optionalSpec(flags);
  if (!spec) throw new Error(USAGE);
  return spec;
}

/** Reads and parses a JSON file; the result is untrusted. */
export function readJson(file: string): unknown {
  try {
    // On Linux a child process cannot reopen a socket-backed stdin by path.
    return parseJson(readFileSync(file === '/dev/stdin' ? 0 : file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export function generatedPath(path: string, create: boolean, cwd = '.') {
  const parts = path.replaceAll('\\', '/').split('/');
  if (parts[0] === '.') parts.shift();
  if (parts.shift() !== 'generated' || !parts.length)
    throw new Error('Expected generated/ output');
  const name = filename('generated/' + parts.pop());
  let dir = realpathSync(cwd);
  for (const part of ['generated', ...parts]) {
    dir = join(dir, component(part));
    if (!lstatSync(dir, {throwIfNoEntry: false})) {
      if (!create) continue;
      mkdirSync(dir, {recursive: true});
    }
    const stat = lstatSync(dir);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      realpathSync(dir) !== dir
    )
      throw new Error('generated must be a local directory without links');
  }
  return join(dir, name);
}

function component(name: string) {
  if (
    !/^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_. -]*$/u.test(name) ||
    /[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(name)
  )
    throw new Error('Invalid generated path');
  return name;
}

export function filename(path: string) {
  const match = /^generated\/([^/]+\.json)$/.exec(path);
  if (!match) throw new Error('out must be generated/<name>.json');
  return component(match[1]);
}

export function save(path: string, report: unknown) {
  const file = generatedPath(path, true);
  const fd = openSync(file, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(report, null, 2) + '\n');
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    unlinkSync(file);
    throw error;
  }
}

export const mcpOutput = process.env.QA_MCP_OUTPUT === '1';

/** Compare file identity across different names, including hard links. */
export function sameFile(file?: BigIntStats, other?: BigIntStats) {
  return file && other && file.dev === other.dev && file.ino === other.ino;
}

/** Match the source used by readJson, including redirected stdin. */
export function protectInputs(
  inputs: string[],
  ...outputs: (BigIntStats | undefined)[]
) {
  for (const path of inputs) {
    const source =
      path === '/dev/stdin'
        ? fstatSync(0, {bigint: true})
        : statSync(path, {bigint: true, throwIfNoEntry: false});
    if (outputs.some(output => sameFile(output, source)))
      throw new Error(`${path}: output would replace an input file`);
  }
}

/** Writes JSON to `out`, or to stdout when `out` is not set. */
export function write(out: string | undefined, data: unknown): void {
  if (out && mcpOutput) return save(out, data);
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
    if (values.out?.trim() === '') throw new Error('--out needs a file');
    const spec = loadSpec(values);
    if (values.spec && values.out && !mcpOutput) {
      protectInputs(
        [values.spec],
        statSync(values.out, {bigint: true, throwIfNoEntry: false}),
      );
    }
    write(values.out, analyze(spec));
  });
}
