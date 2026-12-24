/** @fileoverview Long flat expressions preserve order and intermediate errors. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseFormula} from '../../src/formula.ts';

test('binary and unary chains do not depend on the JS stack size', () => {
  const evaluate = (text: string) => parseFormula(text, [], 'r').evaluate({});
  assert.equal(evaluate('1+'.repeat(20000) + '1'), 20001);
  assert.equal(evaluate('-'.repeat(20001) + '1'), -1);
  assert.equal(evaluate('20-12/2/3-2*3'), 12);
  assert.throws(() => evaluate('1e308*10/10'), /not a finite number/);
});
