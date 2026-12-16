/** @fileoverview Scalar values, input rows and confidence at JSON boundaries. */

/** A test input value as it appears in generated JSON. */
export type Value = string | number | boolean | null;

export type Row = Record<string, Value>;
export type Domains = Record<string, Value[]>;

/** How well the source supports an expected outcome. */
export type Confidence = 'confirmed' | 'assumed' | 'unknown' | 'conflicting';

/** Validate a confidence label at an untrusted JSON boundary. */
export function parseConfidence(value: unknown, where: string): Confidence {
  if (
    value === 'confirmed' ||
    value === 'assumed' ||
    value === 'unknown' ||
    value === 'conflicting'
  )
    return value;
  throw new Error(
    `${where}: expected confirmed, assumed, unknown or conflicting`,
  );
}

/** Value equality that tells 1 from '1'. */
export function sameValue(a: Value, b: Value): boolean {
  return a === b;
}

/** True for plain JSON objects. */
export function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** True for strings, finite numbers, booleans and null. */
export function isValue(x: unknown): x is Value {
  return (
    x === null ||
    typeof x === 'string' ||
    typeof x === 'boolean' ||
    (typeof x === 'number' && Number.isFinite(x))
  );
}

/** True for a record of scalar inputs to one test case. */
export function isRow(x: unknown): x is Row {
  return isRecord(x) && Object.values(x).every(isValue);
}
