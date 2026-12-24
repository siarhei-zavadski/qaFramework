/**
 * @fileoverview Equivalence partitioning: one representative value per
 * partition, valid and invalid.
 */

import {constants} from 'node:buffer';
import {
  boundIndex,
  gridPoint,
  pointToValue,
  type Field,
  type Item,
  type Result,
  type Spec,
  type Partition,
} from '../model/spec.ts';
import {type Value} from '../model/values.ts';

// ponytail: an open range is sampled 10 steps past its closed side; add a
// per-partition `nominal` if a requirement cares where that value lands.
const OPEN_RANGE_OFFSET = 10n;

/** A value from the middle of the partition, away from its edges. */
export function representative(field: Field, partition: Partition): Value {
  const {min, max, values} = partition;
  const step = field.step;
  if (values) return values[0];
  const edge = min ?? max;
  if (edge === undefined) {
    throw new Error(`${field.name}.${partition.label}: range has no bounds`);
  }
  const index = boundIndex(field, edge);
  let sample: bigint;
  if (min !== undefined && max !== undefined) {
    // Measure from the lower edge so midpoint ties round up for either sign.
    sample = index + (boundIndex(field, max) - index + 1n) / 2n;
  } else {
    sample =
      index + (min === undefined ? -OPEN_RANGE_OFFSET : OPEN_RANGE_OFFSET);
  }
  // The chosen point can overflow or lose precision. The edge is validated.
  const point = gridPoint(sample, step) ?? edge;
  if (field.type === 'string' && point > constants.MAX_STRING_LENGTH)
    return pointToValue(field, edge);
  return pointToValue(field, point);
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
