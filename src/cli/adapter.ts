/** @fileoverview Check adapter inputs for hidden faults and conflicting outcomes. */

import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isRecord, isValue, type Row} from '../model/values.ts';
import type {Case} from '../design/generate.ts';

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

interface Snapshot {
  id: string;
  copies: Map<object, unknown>;
  warnings: string[];
}

/** Capture each getter once, before the next toInput call can reuse its objects. */
function snapshotObject(
  value: Record<string, unknown>,
  snapshot: Snapshot,
  path = '',
) {
  return Object.fromEntries(
    Object.keys(value).map(key => [
      key,
      snapshotValue(value[key], path ? `${path}.${key}` : key, snapshot),
    ]),
  );
}

function snapshotValue(
  value: unknown,
  path: string,
  snapshot: Snapshot,
): unknown {
  if (Object.is(value, -0)) {
    snapshot.warnings.push(
      `warning: ${snapshot.id}: JSON writes -0 from toInput at ${path} as 0`,
    );
    return 0;
  }
  if (isValue(value)) return value;
  if (!Array.isArray(value) && !isPlainObject(value)) {
    throw new Error(
      `toInput must return a JSON object (${path} is ${describe(value)})`,
    );
  }
  // An unfinished copy marks an ancestor. Completed copies can be shared.
  const {copies} = snapshot;
  if (copies.has(value)) {
    const result = copies.get(value);
    if (result !== undefined) return result;
    throw new Error(`toInput must return a JSON object (${path} is circular)`);
  }
  copies.set(value, undefined);
  const result = Array.isArray(value)
    ? Array.from({length: value.length}, (_, i) =>
        snapshotValue(value[i], `${path}.${i}`, snapshot),
      )
    : snapshotObject(value, snapshot, path);
  copies.set(value, result);
  return result;
}

/**
 * Spec fields that keep their name in the system input but get another value
 * from toInput: one line for each field, plus a warning for each negative case
 * whose faulty value changes, because its fault may not reach the system.
 */
function changedValues(
  cases: Case[],
  systemCases: {input: Record<string, unknown>}[],
  base?: Row,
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
      // Only single-field negatives can omit the base.
      if (!testCase.valid && (!base || value !== base[name])) {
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

/** Compare JSON objects by their fields, keeping array elements in order. */
function inputKey(input: Record<string, unknown>): string {
  return JSON.stringify(input, (_key, value: unknown) => {
    if (!isRecord(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, value[key]]),
    );
  });
}

/** Give toInput the same zeros a caller will read back from the saved suite. */
function adapterRow(row: Row, id: string, warnings: string[]): Row {
  const copy = {...row};
  for (const name of Object.keys(copy)) {
    if (!Object.is(copy[name], -0)) continue;
    copy[name] = 0;
    warnings.push(
      `warning: ${id}: JSON writes ${name} as 0, so toInput gets 0 instead of -0`,
    );
  }
  return copy;
}

/** Only the trusted CLI can load local JavaScript. */
export async function adaptCases(adapter: string, cases: Case[], base?: Row) {
  // A fault label can start with several field names, e.g. "n" and "n: g".
  if (!base) {
    for (const testCase of cases) {
      if (!testCase.valid && Object.keys(testCase.input).length !== 1) {
        throw new Error(
          `${testCase.id}: a multi-field negative case needs its base row`,
        );
      }
    }
  }
  const mod: unknown = await import(pathToFileURL(resolve(adapter)).href);
  const toInput = isRecord(mod) ? mod.toInput : undefined;
  if (typeof toInput !== 'function') {
    throw new Error(`${adapter}: must export function toInput(row)`);
  }
  const warnings: string[] = [];
  const adapt = (row: Row, id: string): Record<string, unknown> => {
    try {
      const out: unknown = toInput(adapterRow(row, id, warnings));
      if (!isPlainObject(out)) {
        let got = isValue(out) ? JSON.stringify(out) : describe(out);
        if (Array.isArray(out)) got = 'an array';
        throw new Error(
          `toInput must return a JSON object (it returned ${got})`,
        );
      }
      return snapshotObject(out, {
        id,
        warnings,
        copies: new Map([[out, undefined]]),
      });
    } catch (e) {
      throw new Error(`${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const systemCases = cases.map(c => ({
    ...c,
    input: adapt(c.input, c.fault ? `${c.id} (${c.fault})` : c.id),
  }));
  const validInputs = new Map<string, Pick<Case, 'id' | 'expected'>>();
  for (const current of systemCases) {
    if (!current.valid) continue;
    const key = inputKey(current.input);
    const first = validInputs.get(key);
    if (!first) {
      validInputs.set(key, current);
    } else if (first.expected !== current.expected) {
      warnings.push(
        `warning: toInput maps positive cases ${first.id} and ${current.id} to the same input with conflicting expected outcomes ${JSON.stringify(first.expected)} and ${JSON.stringify(current.expected)}`,
      );
    }
  }
  const baseKey = base && inputKey(adapt(base, 'base row'));
  for (const c of systemCases) {
    if (c.valid) continue;
    const key = inputKey(c.input);
    const match = key === baseKey ? 'base row' : validInputs.get(key)?.id;
    if (match) {
      throw new Error(
        `${c.id}: toInput maps the negative case (${c.fault}) onto a valid row (${match}), which hides its fault`,
      );
    }
  }

  return {
    systemCases,
    warnings: warnings.concat(changedValues(cases, systemCases, base)),
  };
}
