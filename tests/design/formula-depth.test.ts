/** @fileoverview Formula token boundaries, nesting and flat expressions. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseFormula} from '../../src/formula.ts';

test('ambiguous field names must span whole formula tokens', () => {
  const row = {data: 7, b: 2, a: 10, beta: 4, 'a-b': 100};
  const names = Object.keys(row);
  const evaluate = (text: string) =>
    parseFormula(text, names, 'r').evaluate(row);
  assert.equal(evaluate('data-b'), 5);
  assert.equal(evaluate('a-beta'), 6);
  assert.equal(evaluate('a - b'), 8);
  assert.throws(() => evaluate('data-b+a-b'), /field a-b is not an identifier/);
  assert.equal(
    parseFormula('1.5+1e-2', ['1', '5', '2'], 'r').evaluate({}),
    1.51,
  );
});

test('grouping and function calls share a nesting limit', () => {
  const parse = (text: string) => parseFormula(text, [], 'rule 3');
  const groups = '('.repeat(127) + '1' + ')'.repeat(127);
  const atLimit = `min(${groups}, ${groups})`;
  assert.equal(parse(atLimit).evaluate({}), 1);
  for (const text of [
    `(${atLimit})`,
    '('.repeat(2000) + '1' + ')'.repeat(2000),
    'min('.repeat(2000) + '1' + ')'.repeat(2000),
  ]) {
    assert.throws(
      () => parse(text),
      /rule 3: formula nesting exceeds 128 levels/,
    );
  }
});

test('binary and unary chains do not depend on the JS stack size', () => {
  const evaluate = (text: string) => parseFormula(text, [], 'r').evaluate({});
  assert.equal(evaluate('1+'.repeat(20000) + '1'), 20001);
  assert.equal(evaluate('-'.repeat(20001) + '1'), -1);
  assert.equal(evaluate('20-12/2/3-2*3'), 12);
  assert.throws(() => evaluate('1e308*10/10'), /not a finite number/);
});
