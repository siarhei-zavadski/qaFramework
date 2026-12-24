/** @fileoverview Decimal range membership and samples across JSON boundaries. */

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {boundaryValues} from '../../src/design/bva.ts';
import {partitionValues} from '../../src/design/ep.ts';
import {parseSpec, partitionOf} from '../../src/model/spec.ts';

function numeric(range: object) {
  const field = {name: 'q', type: 'number', invalid: [], ...range};
  return parseSpec({fields: [field]}).fields[0];
}

test('a rounded quotient cannot turn an off-step value into a multiple', () => {
  assert.throws(
    () => numeric({min: 1e18, step: 3, autoInvalid: false}),
    /not a multiple of step 3/,
  );
  const field = numeric({min: 0, step: 3, invalid: [1e18]});
  assert.equal(partitionOf(field, 1e18)?.valid, false);
  assert.equal(partitionOf(field, 3e18)?.valid, true);
});

test('one missing step between decimal bands produces an invalid case', () => {
  const field = numeric({
    step: 1e-12,
    partitions: [
      {label: 'low', max: 7323.053646279152},
      {label: 'high', min: 7323.053646279154},
    ],
  });
  assert.deepEqual(
    boundaryValues(field).map(item => [item.value, item.valid]),
    [
      [7323.053646279152, true],
      [7323.053646279153, false],
      [7323.053646279154, true],
    ],
  );
  for (const item of [...boundaryValues(field), ...partitionValues(field)]) {
    const value = JSON.parse(JSON.stringify(item.value));
    assert.equal(partitionOf(field, value)?.label, item.partition);
  }
});

test('EP rounds ties up and handles grid indices beyond Number limits', () => {
  for (const [min, max, step, expected] of [
    [0.3, 0.4, 0.1, 0.4],
    [-0.4, -0.3, 0.1, -0.3],
    [1e308, 1.6e308, 0.01, 1.3e308],
  ]) {
    const field = numeric({min, max, step, autoInvalid: false});
    const value = JSON.parse(JSON.stringify(partitionValues(field)[0].value));
    assert.equal(value, expected);
    assert.equal(partitionOf(field, value)?.valid, true);
  }
});

test('a decimal neighbour that changes across JSON is unavailable', () => {
  // 8192.000000000001 would serialize as 8192.000000000002.
  const range = {max: 8192, step: 1e-12};
  assert.throws(() => numeric(range), /cannot represent .*autoInvalid: false/);
  const field = numeric({
    min: 8192,
    max: 8192.000000000002,
    step: 1e-12,
    autoInvalid: false,
  });
  assert.equal(partitionValues(field)[0].value, 8192);
});
