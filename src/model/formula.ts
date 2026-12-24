/**
 * @fileoverview Computed rule outcomes (`"expected": "=0.9 * price"`):
 * arithmetic over field values, parsed once and evaluated per test case.
 */

import {decimalParts, numberError, type Row} from './values.ts';

type Node = (row: Row) => Ratio;
type Fail = (reason: string) => never;

/** A parsed formula. All operands and results must be finite numbers. */
export interface Formula {
  text: string;
  evaluate: (row: Row) => number;
}

interface Ratio {
  n: bigint;
  d: bigint;
}

/** Use the decimal that would cross the JSON boundary for a field. */
function decimal(text: string): Ratio {
  const {digits, power} = decimalParts(text);
  return {
    n: BigInt(digits) * 10n ** BigInt(Math.max(power, 0)),
    d: 10n ** BigInt(Math.max(-power, 0)),
  };
}

const MAX = BigInt(Number.MAX_VALUE);

/** Keep denominators positive and reduce products before the next operation. */
function ratio(n: bigint, d: bigint, fail: Fail): Ratio {
  if (d < 0n) return ratio(-n, -d, fail);
  const magnitude = n < 0n ? -n : n;
  if (!d || magnitude > MAX * d) fail('result is not a finite number');
  let divisor = magnitude;
  let rest = d;
  while (rest) [divisor, rest] = [rest, divisor % rest];
  return {n: n / divisor, d: d / divisor};
}

/** Round the final result once, to 12 significant digits. */
function resultNumber({n, d}: Ratio, fail: Fail): number {
  if (!n) return 0;
  const magnitude = n < 0n ? -n : n;
  let places = 11 + d.toString().length - magnitude.toString().length;
  let top = magnitude * 10n ** BigInt(Math.max(0, places));
  const bottom = d * 10n ** BigInt(Math.max(0, -places));
  // The length estimate can leave 11 digits instead of 12.
  if (top < 100_000_000_000n * bottom) {
    top *= 10n;
    places++;
  }
  const units = (top + bottom / 2n) / bottom;
  const source = `${n < 0n ? '-' : ''}${units}e${-places}`;
  const result = Number(source);
  if (Number.isFinite(result) && numberError(source, result))
    fail('result is too small to represent at the requested precision');
  return result;
}

const OPERATORS: Record<string, (a: Ratio, b: Ratio, fail: Fail) => Ratio> = {
  '+': (a, b, fail) => ratio(a.n * b.d + b.n * a.d, a.d * b.d, fail),
  '-': (a, b, fail) => ratio(a.n * b.d - b.n * a.d, a.d * b.d, fail),
  '*': (a, b, fail) => ratio(a.n * b.n, a.d * b.d, fail),
  '/': (a, b, fail) => ratio(a.n * b.d, a.d * b.n, fail),
};

interface Func {
  arity?: number;
  apply: (args: Ratio[], fail: Fail) => Ratio;
}

/** Start at the lower multiple, including for negative numbers. Ties go up. */
function toStep(mode: 'round' | 'floor' | 'ceil'): Func {
  return {
    arity: 2,
    apply: ([value, step], fail) => {
      if (step.n <= 0n) fail('step must be > 0');
      const {n, d} = OPERATORS['/'](value, step, fail);
      let units = n / d;
      if (n % d < 0n) units--;
      const rest = n - units * d;
      if (
        (mode === 'ceil' && rest > 0n) ||
        (mode === 'round' && 2n * rest >= d)
      )
        units++;
      return ratio(units * step.n, step.d, fail);
    },
  };
}

const FUNCTIONS: Record<string, Func> = {
  round: toStep('round'),
  floor: toStep('floor'),
  ceil: toStep('ceil'),
  min: {apply: args => args.reduce((a, b) => (a.n * b.d < b.n * a.d ? a : b))},
  max: {apply: args => args.reduce((a, b) => (a.n * b.d > b.n * a.d ? a : b))},
};

const IDENTIFIER_PATTERN = /^[A-Za-z_]\w*$/;
const TOKEN_PATTERN =
  /(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|\S/g;
const MAX_NESTING = 128;

// The lexer reads a field `order-size` as `order - size`, so such a name is
// refused instead of misread. Names without a word character, such as `-`,
// are skipped: they would match the operators of every formula.
function findUnlexableName(text: string, names: string[]): string | undefined {
  const candidates = names.filter(
    name =>
      /\w/.test(name) && !IDENTIFIER_PATTERN.test(name) && text.includes(name),
  );
  if (!candidates.length) return undefined;
  // Neither edge of the field name may split an identifier or a number.
  const inside = new Uint8Array(text.length + 1);
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    inside.fill(1, match.index + 1, match.index + match[0].length);
  }
  for (const name of candidates) {
    let start = text.indexOf(name);
    while (start !== -1) {
      if (!inside[start] && !inside[start + name.length]) return name;
      start = text.indexOf(name, start + 1);
    }
  }
  return undefined;
}

/**
 * Parses `text` (without the leading `=`): numbers (`1.5`, `.5`, `1e-5`),
 * field names, `+ - * /`, parentheses, unary `+` and `-`,
 * `round|floor|ceil(x, step)`, `min(...)`, `max(...)`.
 * Errors are prefixed with `where`. A field whose name is not an identifier
 * fails if it appears as a sequence of whole tokens.
 */
export function parseFormula(
  text: string,
  names: string[],
  where: string,
): Formula {
  const fail = (reason: string): never => {
    throw new Error(`${where}: formula ${text}: ${reason}`);
  };
  // Check before an enclosing operation such as min can hide an overflow.
  function finite(value: number): number {
    if (!Number.isFinite(value)) fail('result is not a finite number');
    return value;
  }
  const unlexableName = findUnlexableName(text, names);
  if (unlexableName !== undefined) {
    fail(
      `field ${unlexableName} is not an identifier, so formulas cannot use it. An identifier has letters, digits and _, and does not start with a digit`,
    );
  }
  const tokens = text.match(TOKEN_PATTERN) ?? [];
  let pos = 0;
  let depth = 0;
  const take = (token: string) => {
    if (tokens[pos] !== token) fail(`expected ${token}`);
    pos++;
  };

  function binary(next: () => Node, ops: string[]): Node {
    const first = next();
    if (!ops.includes(tokens[pos] ?? '')) return first;
    // Fold flat chains left to right without nesting a call per operator.
    const steps: Array<{apply: (typeof OPERATORS)[string]; right: Node}> = [];
    while (ops.includes(tokens[pos] ?? '')) {
      const apply = OPERATORS[tokens[pos++]];
      steps.push({apply, right: next()});
    }
    return row => {
      let value = first(row);
      for (const {apply, right} of steps)
        value = apply(value, right(row), fail);
      return value;
    };
  }
  function sum(): Node {
    return binary(product, ['+', '-']);
  }
  function nestedSum(): Node {
    if (depth >= MAX_NESTING) {
      throw new Error(
        `${where}: formula nesting exceeds ${MAX_NESTING} levels`,
      );
    }
    depth++;
    const node = sum();
    depth--;
    return node;
  }
  function product(): Node {
    return binary(unary, ['*', '/']);
  }
  function unary(): Node {
    let negative = false;
    while (tokens[pos] === '-' || tokens[pos] === '+') {
      if (tokens[pos++] === '-') negative = !negative;
    }
    const inner = primary();
    if (!negative) return inner;
    return row => {
      const {n, d} = inner(row);
      return {n: -n, d};
    };
  }
  function call(name: string): Node {
    if (!Object.hasOwn(FUNCTIONS, name))
      return fail(`unknown function ${name}`);
    const func = FUNCTIONS[name];
    take('(');
    const args = [nestedSum()];
    while (tokens[pos] === ',') {
      pos++;
      args.push(nestedSum());
    }
    take(')');
    if (func.arity !== undefined && args.length !== func.arity) {
      fail(`${name} takes ${func.arity} arguments`);
    }
    return row =>
      func.apply(
        args.map(arg => arg(row)),
        fail,
      );
  }
  function primary(): Node {
    const token = tokens[pos++];
    if (token === undefined) return fail('ends too early');
    if (token === '(') {
      const inner = nestedSum();
      take(')');
      return inner;
    }
    if (/^[\d.]/.test(token)) {
      const number = finite(Number(token));
      if (number === 0 && /[1-9]/.test(token.split(/[eE]/)[0]))
        fail('literal is too small');
      const {n, d} = decimal(token);
      const value = ratio(n, d, fail);
      return () => value;
    }
    if (!/^[A-Za-z_]/.test(token)) return fail(`unexpected ${token}`);
    if (tokens[pos] === '(') return call(token);
    if (!names.includes(token)) return fail(`unknown name ${token}`);
    return row => {
      const value = row[token];
      if (typeof value !== 'number') {
        return fail(`${token} is ${JSON.stringify(value)}, not a number`);
      }
      return decimal(String(finite(value)));
    };
  }

  const root = sum();
  if (pos < tokens.length) fail(`unexpected ${tokens[pos]}`);
  return {
    text,
    evaluate: row => finite(resultNumber(root(row), fail)),
  };
}
