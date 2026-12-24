/**
 * @fileoverview Equivalence partitioning: one representative value per
 * partition, valid and invalid.
 */

import {
  inRange,
  pointToValue,
  round,
  type Field,
  type Item,
  type Result,
  type Spec,
  type Partition,
} from '../model/spec.ts';
import {type Value} from '../model/values.ts';

// ponytail: an open range is sampled 10 steps past its closed side; add a
// per-partition `nominal` if a requirement cares where that value lands.
const OPEN_RANGE_OFFSET = 10;

/** A value from the middle of the partition, away from its edges. */
export function representative(field: Field, partition: Partition): Value {
  const {min, max, values} = partition;
  const step = field.step;
  if (values) return values[0];
  const edge = min ?? max;
  if (edge === undefined) {
    throw new Error(`${field.name}.${partition.label}: range has no bounds`);
  }
  let point: number;
  if (min !== undefined && max !== undefined) {
    // Halve before adding so even two near-maximum bounds have a midpoint.
    point = Math.round((min / 2 + max / 2) / step) * step;
  } else if (min !== undefined) {
    point = min + OPEN_RANGE_OFFSET * step;
  } else {
    point = edge - OPEN_RANGE_OFFSET * step;
  }
  // A midpoint or offset can overflow or drift off the grid. Parsed ranges
  // are disjoint and their closed edges have already been validated.
  const candidate = round(point, step);
  return pointToValue(
    field,
    inRange(partition, candidate, step) ? candidate : edge,
  );
}

/** Equivalence classes of one field, one item each. */
export function partitionValues(field: Field): Item[] {
  return field.partitions.map(p => ({
    label: p.label,
    value: representative(field, p),
    valid: p.valid,
    partition: p.label,
  }));
}

/** Runs EP over every field. */
export function analyzePartitions(spec: Spec): Result {
  const fields: Record<string, Item[]> = {};
  for (const field of spec.fields) fields[field.name] = partitionValues(field);
  return {technique: 'ep', fields};
}
