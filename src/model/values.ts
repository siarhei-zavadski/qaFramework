/** @fileoverview Scalar values, input rows and confidence at JSON boundaries. */

/** A test input value as it appears in generated JSON. */
export type Value = string | number | boolean | null;

export type Row = Record<string, Value>;
export type Domains = Record<string, Value[]>;

/** How well the source supports an expected outcome. */
export type Confidence = 'confirmed' | 'assumed' | 'unknown' | 'conflicting';

/** Split a finite decimal into integer digits and a power of ten. */
export function decimalParts(text: string) {
  const [mantissa, exponent = '0'] = text.toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = (whole + fraction).replace(/^-?0*/, '');
  if (!digits) return {digits: '0', power: 0};
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const sign = text.startsWith('-') ? '-' : '';
  return {
    digits: sign + digits.slice(0, end),
    power: Number(exponent) - fraction.length + (digits.length - end),
  };
}

/** A number must survive a JSON round trip without changing its decimal value. */
export function numberError(source: string, value: number) {
  if (!Number.isFinite(value)) return 'non-finite number in input';
  const printed = String(value);
  if (source === printed) return;
  const before = decimalParts(source);
  const after = decimalParts(printed);
  if (before.digits !== after.digits || before.power !== after.power)
    return 'number loses precision in input';
}

/** Reject rounded numbers before comparing observations or forwarding JSON. */
export function parseJson(
  text: string,
  onNumberError?: (message: string, source: string) => unknown,
): unknown {
  return JSON.parse(
    text,
    (_key: string, value: unknown, context?: {source?: string}) => {
      if (typeof value !== 'number') return value;
      const source = context?.source;
      if (!source) throw new Error('Missing JSON number source');
      const message = numberError(source, value);
      if (!message) return value;
      if (onNumberError) return onNumberError(message, source);
      throw new Error(message);
    },
  );
}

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
