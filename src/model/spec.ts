/** @fileoverview Validate a spec and expand shorthand fields into partitions. */

import {constants} from 'node:buffer';
import {parseFormula, type Formula} from './formula.ts';
import {
  decimalParts,
  numberError,
  parseConfidence,
  isRecord,
  isValue,
  sameValue,
  type Value,
  type Confidence,
} from './values.ts';

/** Supported field types; see FIELD_TYPES for how each one is modelled. */
export type FieldType = 'number' | 'string' | 'enum';

/**
 * One equivalence class of a field. Range partitions have `min` and/or `max`
 * (inclusive, on the field's scale; a missing side is open). Set partitions
 * have explicit `values` instead.
 */
export interface Partition {
  label: string;
  valid: boolean;
  min?: number;
  max?: number;
  values?: Value[];
}

/** A normalized input field. */
export interface Field {
  name: string;
  type: FieldType;
  /** Smallest meaningful increment of the scale; always 1 for non-numbers. */
  step: number;
  /** Range partitions sorted low to high, then set partitions. */
  partitions: Partition[];
  /** Label of the first valid partition as declared, which negatives start from. */
  firstValid: string;
  invalidConfidence?: Confidence;
  explicitInvalid?: Set<Value>;
}

/** A decision-table column. The first rule whose `when` matches a row wins. */
export interface Rule {
  /** Field name to the valid partition labels it accepts; empty for the catch-all rule. */
  when: Record<string, string[]>;
  /** Literal outcome, or `=` followed by a formula. */
  expected: string;
  /** Source claims that define this rule's outcome. */
  claimIds?: string[];
  confidence?: Confidence;
  formula?: Formula;
}

/** A normalized spec. */
export interface Spec {
  fields: Field[];
  rules: Rule[];
  /** Combinations of valid partitions that cannot occur, in the shape of a rule's `when`. */
  exclude: Record<string, string[]>[];
  /** Interaction strength for combinatorial coverage (2 means pairwise). */
  strength: number;
}

/** A concrete test value picked from a partition by one technique. */
export interface Item {
  label: string;
  value: Value;
  valid: boolean;
  partition: string;
}

/** Output of a value technique (BVA or EP): items per field name. */
export interface Result {
  technique: string;
  fields: Record<string, Item[]>;
}

/** An ordered scale that range partitions are defined on. */
interface Scale {
  /** Spec keys that hold the range bounds. */
  minKey: string;
  maxKey: string;
  /** Lowest point on the scale; an open lower side is closed here. */
  floor: number;
  ceiling?: number;
  toValue: (point: number) => Value;
  /** Inverse of toValue; undefined when the value is not on this scale. */
  toPoint: (value: Value) => number | undefined;
}

interface FieldTypeInfo {
  /** Present for types that support range partitions. */
  scale?: Scale;
  /** Invalid-type values added unless the field sets `invalid`. */
  defaultInvalid: Value[];
}

// ponytail: string values are 'x' repeated to the target length, so a huge
// maxLength produces a huge JSON value; add a format generator if needed.
const FIELD_TYPES: Record<FieldType, FieldTypeInfo> = {
  number: {
    scale: {
      minKey: 'min',
      maxKey: 'max',
      floor: -Infinity,
      toValue: point => point,
      toPoint: value => (typeof value === 'number' ? value : undefined),
    },
    defaultInvalid: ['abc', null],
  },
  string: {
    scale: {
      minKey: 'minLength',
      maxKey: 'maxLength',
      floor: 0,
      ceiling: constants.MAX_STRING_LENGTH,
      toValue: point => 'x'.repeat(point),
      toPoint: value => (typeof value === 'string' ? value.length : undefined),
    },
    defaultInvalid: [null],
  },
  enum: {defaultInvalid: ['__invalid__']},
};

function decimals(value: number): number {
  return Math.max(0, -decimalParts(String(value)).power);
}

/** The exact step index of a JSON decimal, or undefined off the grid. */
function gridIndex(value: number, step: number): bigint | undefined {
  if (value === 0) return 0n;
  if (step === 1 && Number.isSafeInteger(value)) return BigInt(value);
  const point = decimalParts(String(value));
  const unit = decimalParts(String(step));
  // Neither coefficient has trailing zeros, so finer points cannot divide.
  if (point.power < unit.power) return undefined;
  const scaled = BigInt(point.digits) * 10n ** BigInt(point.power - unit.power);
  const divisor = BigInt(unit.digits);
  return scaled % divisor === 0n ? scaled / divisor : undefined;
}

/** Require a declared boundary to be an exact multiple of the field step. */
export function boundIndex(field: Field, bound: number): bigint {
  const index = gridIndex(bound, field.step);
  if (index === undefined) {
    throw new Error(
      `${field.name}: ${bound} is not a multiple of step ${field.step}`,
    );
  }
  return index;
}

/** Return a grid point only if its exact decimal survives JSON serialization. */
export function gridPoint(index: bigint, step: number): number | undefined {
  const {digits, power} = decimalParts(String(step));
  const source = `${index * BigInt(digits)}e${power}`;
  const point = Number(source);
  return numberError(source, point) ? undefined : point;
}

/** Rounds away float noise such as 0.1 + 0.2, to the precision of `step`. */
export function round(value: number, step: number): number {
  return Number(value.toFixed(decimals(step)));
}

/** Test value for a point on the field's scale. */
export function pointToValue(field: Field, point: number): Value {
  const scale = FIELD_TYPES[field.type].scale;
  return scale ? scale.toValue(point) : point;
}

/** Check a point against a range on the field's step grid. */
export function inRange(
  range: Partition,
  point: number,
  step: number,
): boolean {
  return (
    Number.isFinite(point) &&
    (range.min === undefined || point >= range.min) &&
    (range.max === undefined || point <= range.max) &&
    (step === 1
      ? Number.isInteger(point)
      : gridIndex(point, step) !== undefined)
  );
}

/**
 * Partition that a value falls into, or undefined if it is in none. A range
 * holds only values on the step, so an off-step value can be `invalid`.
 */
export function partitionOf(field: Field, value: Value): Partition | undefined {
  const point = FIELD_TYPES[field.type].scale?.toPoint(value);
  const {partitions} = field;
  if (partitions[0]?.values) {
    // All partitions are sets. Keep the first declared sample cheap to find.
    return partitions.find(p => p.values?.some(v => sameValue(v, value)));
  }
  if (point !== undefined) {
    // Normalized ranges are sorted, disjoint and precede the explicit sets.
    let low = 0;
    let high = partitions.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const range = partitions[mid];
      if (range.values || (range.min !== undefined && point < range.min)) {
        high = mid;
      } else if (range.max !== undefined && point > range.max) {
        low = mid + 1;
      } else {
        if (inRange(range, point, field.step)) return range;
        break; // An off-grid point can still belong to an explicit set.
      }
    }
  }
  // The sets are disjoint. Walk the suffix without revisiting the ranges.
  for (let i = partitions.length - 1; i >= 0; i--) {
    const values = partitions[i].values;
    if (!values) break;
    if (values.some(v => sameValue(v, value))) return partitions[i];
  }
  return undefined;
}

function isFieldType(x: unknown): x is FieldType {
  return typeof x === 'string' && Object.hasOwn(FIELD_TYPES, x);
}

function optionalNumber(
  obj: Record<string, unknown>,
  key: string,
  where: string,
): number | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${where}: ${key} must be a finite number`);
  }
  return value;
}

// A misspelt key would otherwise be ignored: `vaild: false` leaves a class
// valid, and `minn` opens a range downward.
function rejectUnknownKeys(
  raw: Record<string, unknown>,
  known: string[],
  where: string,
): void {
  const unknown = Object.keys(raw).find(key => !known.includes(key));
  if (unknown !== undefined) {
    throw new Error(
      `${where}: unknown key ${unknown} (allowed: ${known.join(', ')})`,
    );
  }
}

function rangeKeys(type: FieldType): string[] {
  const scale = FIELD_TYPES[type].scale;
  return scale ? [scale.minKey, scale.maxKey] : [];
}

function valueList(x: unknown, where: string): Value[] {
  if (!Array.isArray(x) || !x.length || !x.every(isValue)) {
    throw new Error(`${where} must be a non-empty array of values`);
  }
  return x;
}

function parsePartition(
  raw: unknown,
  type: FieldType,
  where: string,
): Partition {
  if (!isRecord(raw) || typeof raw.label !== 'string' || !raw.label) {
    throw new Error(`${where}: every partition needs a label`);
  }
  const at = `${where}.${raw.label}`;
  rejectUnknownKeys(raw, ['label', 'valid', 'values', ...rangeKeys(type)], at);
  if (raw.valid !== undefined && typeof raw.valid !== 'boolean') {
    throw new Error(`${at}: valid must be a boolean`);
  }
  const valid = raw.valid ?? true;
  const scale = FIELD_TYPES[type].scale;
  const min = scale && optionalNumber(raw, scale.minKey, at);
  const max = scale && optionalNumber(raw, scale.maxKey, at);
  if (raw.values !== undefined) {
    if (min !== undefined || max !== undefined) {
      throw new Error(`${at}: use either values or a range, not both`);
    }
    return {label: raw.label, valid, values: valueList(raw.values, at)};
  }
  if (min === undefined && max === undefined) {
    const keys = scale
      ? `${scale.minKey}, ${scale.maxKey} or values`
      : 'values';
    throw new Error(`${at}: needs ${keys}`);
  }
  return {label: raw.label, valid, min, max};
}

/** Expands `min`/`max` or `values` into partitions. */
function shorthandPartitions(
  raw: Record<string, unknown>,
  type: FieldType,
  name: string,
): Partition[] {
  if (type === 'enum') {
    return valueList(raw.values, `${name}.values`).map(value => ({
      label: String(value),
      valid: true,
      values: [value],
    }));
  }
  const range = Object.fromEntries(rangeKeys(type).map(key => [key, raw[key]]));
  return [
    parsePartition({...range, label: 'valid', values: raw.values}, type, name),
  ];
}

/**
 * Sorts range partitions, checks them against the step grid, and fills the
 * space below, between and above them with invalid partitions.
 */
function completeRanges(
  ranges: Partition[],
  labels: Set<string>,
  field: Field,
  scale: Scale,
  autoInvalid: boolean,
): Partition[] {
  const {name, step} = field;
  function neighbour(bound: number, direction: -1n | 1n): number {
    const point = gridPoint(boundIndex(field, bound) + direction, step);
    if (point === undefined || point > (scale.ceiling ?? Infinity)) {
      throw new Error(
        `${name}: cannot represent an invalid boundary one step from ${bound} with step ${step}. Set autoInvalid: false to disable automatic invalid ranges`,
      );
    }
    return point;
  }
  for (const p of ranges) {
    if (p.min === undefined && scale.floor > -Infinity) p.min = scale.floor;
    for (const bound of [p.min, p.max]) {
      if (bound === undefined) continue;
      boundIndex(field, bound);
      if (scale.ceiling !== undefined && bound > scale.ceiling)
        throw new Error(
          `${name}: ${bound} exceeds maximum length ${scale.ceiling}`,
        );
      if (bound < scale.floor) {
        throw new Error(`${name}: ${bound} is below ${scale.floor}`);
      }
    }
    if (p.min !== undefined && p.max !== undefined && p.min > p.max) {
      throw new Error(`${name}.${p.label}: min must be <= max`);
    }
  }
  const sorted = [...ranges].sort(
    (a, b) => (a.min ?? -Infinity) - (b.min ?? -Infinity),
  );
  const complete: Partition[] = [];
  const first = sorted[0];
  if (autoInvalid && first?.min !== undefined && first.min > scale.floor) {
    const min = scale.floor > -Infinity ? scale.floor : undefined;
    complete.push({
      label: uniqueLabel(labels, 'below'),
      valid: false,
      min,
      max: neighbour(first.min, -1n),
    });
  }
  sorted.forEach((p, i) => {
    const next = sorted[i + 1];
    complete.push(p);
    if (!next) return;
    if (p.max === undefined || next.min === undefined || next.min <= p.max) {
      throw new Error(
        `${name}: partitions ${p.label} and ${next.label} overlap`,
      );
    }
    if (
      autoInvalid &&
      boundIndex(field, next.min) - boundIndex(field, p.max) > 1n
    ) {
      complete.push({
        label: uniqueLabel(labels, `gap:${p.label}:${next.label}`),
        valid: false,
        min: neighbour(p.max, 1n),
        max: neighbour(next.min, -1n),
      });
    }
  });
  const last = sorted.at(-1);
  if (autoInvalid && last?.max !== undefined) {
    complete.push({
      label: uniqueLabel(labels, 'above'),
      valid: false,
      min: neighbour(last.max, 1n),
    });
  }
  return complete;
}

const FIELD_KEYS = [
  'name',
  'type',
  'step',
  'partitions',
  'values',
  'invalid',
  'autoInvalid',
  'invalidConfidence',
];

function fieldName(name: unknown): string {
  if (typeof name !== 'string' || !name) {
    throw new Error('every field needs a name');
  }
  // Rows and value maps are plain objects keyed by field name, so a name that
  // Object.prototype defines (`__proto__`, `constructor`) is lost or misread.
  if (Object.hasOwn(Object.prototype, name)) {
    throw new Error(`${name}: reserved field name`);
  }
  return name;
}

/** Keep declared names stable when two derived labels would be identical. */
function uniqueLabel(labels: Set<string>, base: string): string {
  let label = base;
  for (let suffix = 2; labels.has(label); suffix++) label = `${base}#${suffix}`;
  labels.add(label);
  return label;
}

function parseField(raw: unknown): Field {
  if (!isRecord(raw)) throw new Error('every field needs a name');
  const name = fieldName(raw.name);
  if (!isFieldType(raw.type)) {
    throw new Error(`${name}: unknown type ${String(raw.type)}`);
  }
  const type = raw.type;
  // Field-level bounds are shorthand; with partitions they would be ignored.
  const shorthand = raw.partitions === undefined ? rangeKeys(type) : [];
  rejectUnknownKeys(raw, [...FIELD_KEYS, ...shorthand], name);
  const info = FIELD_TYPES[type];
  const step = optionalNumber(raw, 'step', name) ?? 1;
  if (!(step > 0)) throw new Error(`${name}: step must be > 0`);
  if (decimals(step) > 100)
    throw new Error(`${name}: step supports at most 100 decimal places`);
  if (type !== 'number' && step !== 1) {
    throw new Error(`${name}: step only applies to number fields`);
  }

  let declared: Partition[];
  if (raw.partitions === undefined) {
    declared = shorthandPartitions(raw, type, name);
  } else if (Array.isArray(raw.partitions) && raw.partitions.length) {
    if (raw.values !== undefined) {
      throw new Error(`${name}: use either values or partitions, not both`);
    }
    declared = raw.partitions.map(p => parsePartition(p, type, name));
  } else {
    throw new Error(`${name}: partitions must be a non-empty array`);
  }

  const firstValid = declared.find(p => p.valid)?.label;
  if (firstValid === undefined) {
    throw new Error(`${name}: needs at least one valid partition`);
  }
  const field: Field = {name, type, step, partitions: [], firstValid};
  const ranges = declared.filter(p => !p.values);
  const sets = declared.filter(p => p.values);
  const invalid = raw.invalid === undefined ? info.defaultInvalid : raw.invalid;
  if (!Array.isArray(invalid) || !invalid.every(isValue)) {
    throw new Error(`${name}.invalid must be an array of values`);
  }
  if (raw.invalidConfidence !== undefined) {
    field.invalidConfidence = parseConfidence(
      raw.invalidConfidence,
      `${name}.invalidConfidence`,
    );
  }
  if (raw.invalid !== undefined) field.explicitInvalid = new Set(invalid);
  const autoInvalid = raw.autoInvalid === undefined ? true : raw.autoInvalid;
  if (typeof autoInvalid !== 'boolean') {
    throw new Error(`${name}.autoInvalid must be a boolean`);
  }
  const labels = new Set<string>();
  for (const {label} of declared) {
    if (labels.has(label))
      throw new Error(`${name}: duplicate partition label ${label}`);
    labels.add(label);
  }
  field.partitions = [
    ...(info.scale && ranges.length
      ? completeRanges(ranges, labels, field, info.scale, autoInvalid)
      : []),
    ...sets,
  ];
  // Distinct JSON scalars such as null and "null" can share a display label.
  if (field.explicitInvalid && field.explicitInvalid.size !== invalid.length)
    throw new Error(`${name}: duplicate invalid value`);
  for (const value of invalid) {
    const label = uniqueLabel(labels, `invalid:${String(value)}`);
    field.partitions.push({label, valid: false, values: [value]});
  }

  // Ranges (including automatic invalid ranges) take precedence over sets.
  // Index set values as we go so a large enum needs only one pass.
  const rangeField = ranges.length
    ? {...field, partitions: field.partitions.filter(p => !p.values)}
    : undefined;
  const owners = new Map<Value, Partition>();
  for (const p of field.partitions) {
    for (const value of p.values ?? []) {
      const owner =
        owners.get(value) ?? (rangeField && partitionOf(rangeField, value));
      if (owner === p) {
        throw new Error(
          `${name}: value ${JSON.stringify(value)} is listed twice in ${p.label}`,
        );
      }
      if (owner) {
        throw new Error(
          `${name}: value ${JSON.stringify(value)} is in more than one partition, ${owner.label} and ${p.label}. Ranges and lengths match first, so keep set and invalid values outside them`,
        );
      }
      owners.set(value, p);
    }
  }
  return field;
}

/** Field name to valid partition labels, as in a rule's `when`. */
function parseWhen(
  when: unknown,
  fields: Field[],
  where: string,
): Record<string, string[]> {
  if (!isRecord(when)) throw new Error(`${where}: when must be an object`);
  const conditions: Record<string, string[]> = {};
  for (const [name, value] of Object.entries(when)) {
    const labels = Array.isArray(value) ? value : [value];
    if (!labels.length || new Set(labels).size !== labels.length) {
      throw new Error(
        `${where}: ${name} needs a label or a non-empty list of distinct labels`,
      );
    }
    const field = fields.find(f => f.name === name);
    for (const label of labels) {
      if (!field?.partitions.find(p => p.label === label)?.valid) {
        throw new Error(
          `${where}: ${name}=${String(label)} is not a valid partition`,
        );
      }
    }
    conditions[name] = labels;
  }
  return conditions;
}

function parseExclude(
  raw: unknown,
  fields: Field[],
): Record<string, string[]>[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.length) {
    throw new Error('exclude must be a non-empty array');
  }
  return raw.map((entry: unknown, i) => {
    const where = `exclude ${i + 1}`;
    if (!isRecord(entry)) throw new Error(`${where}: must be an object`);
    const when = parseWhen(entry, fields, where);
    if (Object.keys(when).length < 2) {
      throw new Error(
        `${where}: name 2 or more fields, or remove the partition instead`,
      );
    }
    return when;
  });
}

function parseRules(
  raw: unknown,
  fields: Field[],
  exclude: Record<string, string[]>[],
): Rule[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.length) {
    throw new Error('rules must be a non-empty array');
  }
  const rules = raw.map((rule: unknown, i): Rule => {
    const where = `rule ${i + 1}`;
    if (
      !isRecord(rule) ||
      typeof rule.expected !== 'string' ||
      !rule.expected
    ) {
      throw new Error(`${where}: needs an expected string`);
    }
    rejectUnknownKeys(
      rule,
      ['when', 'expected', 'claimIds', 'confidence'],
      where,
    );
    const when = parseWhen(
      rule.when === undefined ? {} : rule.when,
      fields,
      where,
    );
    const parsed: Rule = {when, expected: rule.expected};
    if (rule.confidence !== undefined)
      parsed.confidence = parseConfidence(
        rule.confidence,
        `${where}.confidence`,
      );
    const ids = rule.claimIds;
    if (ids !== undefined) {
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        !ids.every(
          id => typeof id === 'string' && id.trim() && id === id.trim(),
        ) ||
        new Set(ids).size !== ids.length
      ) {
        throw new Error(
          `${where}: claimIds must be distinct non-empty strings without outer spaces`,
        );
      }
      parsed.claimIds = [...ids];
    }
    if (rule.expected.startsWith('=')) {
      parsed.formula = parseFormula(
        rule.expected.slice(1).trim(),
        fields.map(f => f.name),
        where,
      );
    }
    return parsed;
  });
  const last = rules.at(-1);
  if (last && Object.keys(last.when).length) {
    const gap = unmatchedCombination(
      [...rules, ...exclude.map(when => ({when}))],
      fields,
    );
    if (gap) {
      throw new Error(
        `no rule matches ${gap}, so add a rule or a catch-all {"when": {}}`,
      );
    }
  }
  return rules;
}

/**
 * First combination of valid partitions, over the fields the rules mention,
 * that no rule or exclude matches; undefined when they cover every combination.
 */
function unmatchedCombination(
  rules: Pick<Rule, 'when'>[],
  fields: Field[],
): string | undefined {
  // A match on a prefix covers all its completions. Only test each condition
  // at the depth where its last field gets a label.
  const names = new Set(rules.flatMap(rule => Object.keys(rule.when)));
  const mentioned = fields
    .filter(f => names.has(f.name))
    .map(field => ({
      name: field.name,
      valid: field.partitions.filter(p => p.valid),
      conditions: new Array<[string, string[]][]>(),
    }));
  for (const {when} of rules) {
    const last = mentioned.findLast(field => Object.hasOwn(when, field.name));
    if (!last) return undefined; // A catch-all covers every combination.
    last.conditions.push(Object.entries(when));
  }
  const combination: Record<string, string> = {};
  const search = (depth: number): string | undefined => {
    if (depth === mentioned.length) {
      return Object.entries(combination)
        .map(([name, label]) => `${name}=${label}`)
        .join(', ');
    }
    const {name, valid, conditions} = mentioned[depth];
    for (const partition of valid) {
      combination[name] = partition.label;
      const covered = conditions.some(condition =>
        condition.every(([key, labels]) => labels.includes(combination[key])),
      );
      if (covered) continue;
      const gap = search(depth + 1);
      if (gap) return gap;
    }
    return undefined;
  };
  return search(0);
}

/** Validates untrusted spec JSON and normalizes it. */
export function parseSpec(raw: unknown): Spec {
  if (!isRecord(raw) || !Array.isArray(raw.fields) || !raw.fields.length) {
    throw new Error('spec.fields must be a non-empty array');
  }
  rejectUnknownKeys(raw, ['fields', 'rules', 'exclude', 'strength'], 'spec');
  const fields = raw.fields.map(parseField);
  const names = new Set<string>();
  for (const {name} of fields) {
    if (names.has(name)) throw new Error(`duplicate field name: ${name}`);
    names.add(name);
  }
  const strength = raw.strength === undefined ? 2 : raw.strength;
  if (
    typeof strength !== 'number' ||
    !Number.isInteger(strength) ||
    strength < 1
  ) {
    throw new Error('strength must be a positive integer');
  }
  const exclude = parseExclude(raw.exclude, fields);
  return {
    fields,
    rules: parseRules(raw.rules, fields, exclude),
    exclude,
    strength,
  };
}

function isItem(x: unknown): x is Item {
  return (
    isRecord(x) &&
    typeof x.label === 'string' &&
    isValue(x.value) &&
    typeof x.valid === 'boolean' &&
    typeof x.partition === 'string'
  );
}

/** Validates a BVA or EP output file. */
export function parseResult(raw: unknown, file: string): Result {
  const error = new Error(`${file}: not a bva/ep output file`);
  if (
    !isRecord(raw) ||
    (raw.technique !== 'ep' && raw.technique !== 'bva') ||
    !isRecord(raw.fields)
  ) {
    throw error;
  }
  const fields: Record<string, Item[]> = {};
  for (const [name, items] of Object.entries(raw.fields)) {
    if (!Array.isArray(items) || !items.every(isItem)) throw error;
    fields[fieldName(name)] = items;
  }
  return {technique: raw.technique, fields};
}
