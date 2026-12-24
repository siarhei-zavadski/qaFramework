/**
 * @fileoverview Indexed t-wise coverage for generation and verification.
 * Each group of fields owns a contiguous range of tuple IDs. The values'
 * positions in their domains are the digits of a mixed-radix number.
 */

import type {Value, Row, Domains} from '../model/values.ts';
export type Excluded = (row: Partial<Row>) => boolean;

/** Coverage of a set of rows against all t-tuples of the valid values. */
export interface Report {
  strength: number;
  totalTuples: number;
  /** Tuples left out because they match an `exclude` entry. */
  excludedTuples: number;
  newTuplesPerCase: number[];
  lowerBound: number;
  uncovered: string[];
  /** Includes missing tuples omitted by a bounded transport. */
  uncoveredCount?: number;
}

/** Candidate rows tried per generated row; more is smaller but slower. */
const CANDIDATES = 8;
/** Most t-tuples held in memory; larger inputs fail instead of crashing. */
const MAX_TUPLES = 1_000_000;

/** The CLI spelling of a value in a warning or missing tuple. */
export function cell(name: string, value: Value): string {
  const field = /[=&"\\\r\n]/.test(name) ? JSON.stringify(name) : name;
  return `${field}=${JSON.stringify(value)}`;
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

interface Field {
  name: string;
  index: number;
  values: Value[];
  positions: Map<Value, number>;
  slots?: number[];
}

interface Group {
  fields: Field[];
  start: number;
  end: number;
  representatives?: Map<number, number>;
}

/** Count before allocating. Ignore sizes that cannot reach the strength. */
function tupleCount(domains: Domains, strength: number): number {
  const values = Object.values(domains);
  const counts = Array<number>(strength + 1).fill(0);
  counts[0] = 1;
  for (const [index, domain] of values.entries()) {
    const remaining = values.length - index - 1;
    const min = Math.max(1, strength - remaining);
    for (let size = Math.min(strength, index + 1); size >= min; size--) {
      counts[size] += counts[size - 1] * domain.length;
    }
  }
  return counts[strength];
}

/** Generate only complete combinations, in lexicographic field order. */
function* combinations(order: Field[], size: number): Generator<Field[]> {
  const positions = Array.from({length: size}, (_, index) => index);
  while (true) {
    yield positions.map(index => order[index]);
    let last = size - 1;
    while (last >= 0 && positions[last] === order.length - size + last) last--;
    if (last < 0) return;
    positions[last]++;
    for (let i = last + 1; i < size; i++) positions[i] = positions[i - 1] + 1;
  }
}

/** Decode the tuple in product order, with the last field changing fastest. */
function decode(group: Group, id: number, digits: number[]): void {
  let offset = id - group.start;
  for (let i = group.fields.length - 1; i >= 0; i--) {
    const {index, values} = group.fields[i];
    digits[index] = offset % values.length;
    offset = Math.floor(offset / values.length);
  }
}

function toRow(fields: Field[], digits: number[]): Row {
  const row: Row = {};
  for (const {index, name, values} of fields) {
    row[name] = values[digits[index]];
  }
  return row;
}

/** One byte per tuple, set only while the tuple still needs coverage. */
function tupleIndex(domains: Domains, strength: number, excluded?: Excluded) {
  for (const [name, values] of Object.entries(domains)) {
    if (!values.length) throw new Error(`${name}: no valid values to combine`);
  }
  const count = tupleCount(domains, strength);
  if (count > MAX_TUPLES) {
    throw new Error(
      `strength ${strength}: ${count} tuples exceed the ${MAX_TUPLES} budget, so lower the strength or use fewer values`,
    );
  }
  const fields: Field[] = Object.keys(domains).map((name, index) => {
    const values = domains[name];
    const positions = new Map<Value, number>();
    for (const [digit, value] of values.entries()) positions.set(value, digit);
    const slots =
      positions.size === values.length
        ? undefined
        : values.map(value => positions.get(value) ?? 0);
    return {name, index, values, positions, slots};
  });
  const order = [...fields].sort((a, b) => b.values.length - a.values.length);
  const open = new Uint8Array(count).fill(1);
  const groups: Group[] = [];
  const digits: number[] = [];
  let start = 0;
  let totalTuples = 0;
  let excludedTuples = 0;
  let lowerBound = 0;
  for (const combo of combinations(order, strength)) {
    const length = combo.reduce((n, field) => n * field.values.length, 1);
    const group: Group = {fields: combo, start, end: start + length};
    // Direct API callers can supply duplicates. Filter the original values
    // first (a callback may distinguish signed zeros), then count each key
    // once. The last allowed row keeps the first insertion position.
    if (combo.some(field => field.slots)) group.representatives = new Map();
    let allowed = length;
    if (excluded || group.representatives) {
      allowed = 0;
      open.fill(0, start, group.end);
      for (let id = start; id < group.end; id++) {
        decode(group, id, digits);
        if (excluded?.(toRow(combo, digits))) continue;
        const key = group.representatives ? tupleId(group, digits) : id;
        group.representatives?.set(key, id);
        if (!open[key]) allowed++;
        open[key] = 1;
      }
    }
    if (excluded) {
      // A key is excluded only if every occurrence was rejected.
      const distinct = combo.reduce((n, field) => n * field.positions.size, 1);
      excludedTuples += distinct - allowed;
    }
    if (allowed) groups.push(group);
    lowerBound = Math.max(lowerBound, allowed);
    totalTuples += allowed;
    start = group.end;
  }
  return {fields, order, groups, open, totalTuples, excludedTuples, lowerBound};
}

/** Yield each uncovered tuple in its original product order. */
function* pending(group: Group, open: Uint8Array): Generator<number> {
  if (group.representatives) {
    for (const [key, id] of group.representatives) if (open[key]) yield id;
  } else {
    for (let id = group.start; id < group.end; id++) if (open[id]) yield id;
  }
}

function tupleId(group: Group, digits: number[]): number {
  let offset = 0;
  for (const field of group.fields) {
    const digit = digits[field.index];
    if (digit < 0) return -1;
    offset = offset * field.values.length + (field.slots?.[digit] ?? digit);
  }
  return group.start + offset;
}

/** Remove one tuple per fully known group and count only first hits. */
function cover(groups: Group[], open: Uint8Array, digits: number[]): number {
  let gain = 0;
  for (const group of groups) {
    const id = tupleId(group, digits);
    if (id < 0) continue;
    gain += open[id];
    open[id] = 0;
  }
  return gain;
}

/**
 * Score all values of the last unassigned field in a group together.
 * At that position each successive value moves the ID by a fixed stride.
 */
function scoreValues(
  field: Field,
  groups: Group[],
  open: Uint8Array,
  digits: number[],
  scores: Int32Array,
): void {
  scores.fill(0, 0, field.values.length);
  nextGroup: for (const group of groups) {
    let id = group.start;
    let stride = 1;
    let place = 1;
    for (let i = group.fields.length - 1; i >= 0; i--) {
      const other = group.fields[i];
      if (other === field) stride = place;
      else {
        const digit = digits[other.index];
        if (digit < 0) continue nextGroup;
        id += (other.slots?.[digit] ?? digit) * place;
      }
      place *= other.values.length;
    }
    for (let i = 0; i < field.values.length; i++) {
      scores[i] += open[id + (field.slots?.[i] ?? i) * stride];
    }
  }
}

/** Complete a seed greedily, keeping the first legal value on ties. */
function candidateRow(
  seed: number[],
  seedFields: Field[],
  order: Field[],
  partners: Group[][],
  open: Uint8Array,
  scores: Int32Array,
  excluded?: Excluded,
) {
  const digits = seed.slice();
  const partial = excluded && toRow(seedFields, seed);
  // The seed covers one tuple. Each other group contributes exactly
  // once, when its last field gets a value.
  let gain = 1;
  for (const field of order) {
    const {index, name, values} = field;
    if (digits[index] >= 0) continue;
    scoreValues(field, partners[index], open, digits, scores);
    let choice = 0;
    let bestScore = -1;
    for (let i = 0; i < values.length; i++) {
      if (scores[i] <= bestScore) continue;
      if (excluded && excluded({...partial, [name]: values[i]})) continue;
      choice = i;
      bestScore = scores[i];
    }
    digits[index] = choice;
    if (partial) partial[name] = values[choice];
    gain += scores[choice];
  }
  return {digits, gain};
}

/** Rows of valid values that cover every t-tuple at least once. */
export function coveringRows(
  domains: Domains,
  strength: number,
  excluded?: Excluded,
): Row[] {
  const size = Math.min(strength, Object.keys(domains).length);
  if (size < 1) return [];
  const {fields, order, groups, open, lowerBound} = tupleIndex(
    domains,
    size,
    excluded,
  );
  // At strength one, independent fields take their next unused value,
  // then the first value when all scores tie at zero.
  if (size === 1 && !excluded && !fields.some(field => field.slots)) {
    return Array.from({length: lowerBound}, (_, index) =>
      toRow(
        fields,
        fields.map(field => (index < field.values.length ? index : 0)),
      ),
    );
  }
  const partners = fields.map((): Group[] => []);
  for (const group of groups) {
    for (const field of group.fields) partners[field.index].push(group);
  }
  const maxValues = fields.reduce(
    (max, field) => Math.max(max, field.values.length),
    0,
  );
  const scores = new Int32Array(maxValues);
  // With only one field left to fill, changing the order cannot change the row.
  const attempts = fields.length - size === 1 ? 1 : CANDIDATES;
  const random = seededRandom(1);
  const rows: Row[] = [];
  for (const group of groups) {
    for (const id of pending(group, open)) {
      const seed = Array<number>(fields.length).fill(-1);
      decode(group, id, seed);
      if (size === fields.length) {
        rows.push(toRow(fields, seed));
        continue;
      }
      let best = seed;
      let bestGain = -1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const {digits, gain} = candidateRow(
          seed,
          group.fields,
          attempt === 0 ? order : shuffle(order, random),
          partners,
          open,
          scores,
          excluded,
        );
        if (gain > bestGain) {
          best = digits;
          bestGain = gain;
        }
      }
      cover(groups, open, best);
      rows.push(toRow(fields, best));
    }
  }
  return rows;
}

/** Count gains in input order. Excluded rows keep their position with zero gain. */
export function report(
  domains: Domains,
  rows: Partial<Row>[],
  strength: number,
  excluded?: Excluded,
  detailBudget = Infinity,
): Report {
  const size = Math.min(strength, Object.keys(domains).length);
  const {fields, groups, open, totalTuples, excludedTuples, lowerBound} =
    tupleIndex(domains, size, excluded);
  let missing = totalTuples;
  const newTuplesPerCase = rows.map(row => {
    if (!missing || excluded?.(row)) return 0;
    const digits = fields.map(({name, positions}) => {
      const value = row[name];
      return value === undefined ? -1 : (positions.get(value) ?? -1);
    });
    const gain = cover(groups, open, digits);
    missing -= gain;
    return gain;
  });
  const uncovered: string[] = [];
  const digits: number[] = [];
  for (const group of groups) {
    if (detailBudget <= 0 || uncovered.length === missing) break;
    for (const id of pending(group, open)) {
      decode(group, id, digits);
      const cells = group.fields.map(({name, index, values}) =>
        cell(name, values[digits[index]]),
      );
      const line = cells.sort().join(' & ');
      detailBudget -= line.length + 1;
      if (detailBudget >= 0) uncovered.push(line);
      if (detailBudget <= 0) break;
    }
  }
  return {
    strength: size,
    totalTuples,
    excludedTuples,
    newTuplesPerCase,
    lowerBound,
    uncovered,
    ...(missing > uncovered.length && {uncoveredCount: missing}),
  };
}
