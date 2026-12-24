/** @fileoverview Numeric neighbours complement sampled tuple coverage. */

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {audit, check} from '../../src/workflow.ts';

const spec = {
  fields: [
    {
      name: 'pieces',
      type: 'number',
      invalid: [],
      partitions: [
        {label: 'below', max: 0},
        {label: 'inside', min: 1, max: 8},
        {label: 'above', min: 9},
      ],
    },
  ],
  rules: [{when: {pieces: 'inside'}, expected: 'route'}, {expected: 'hold'}],
};

test('full tuple coverage can miss a valid step next to the limit', () => {
  const generated = check({spec});
  assert.equal(generated.coverage.uncoveredCount, 0);
  assert.deepEqual(
    generated.cases.map(item => item.input.pieces),
    [-10, 5, 19, 0, 1, 8, 9],
  );
  assert.deepEqual(generated.coverage.boundaryNeighbours, {
    total: 8,
    covered: 4,
    missing: [-1, 2, 7, 10].map(value => ({field: 'pieces', value})),
    omitted: 0,
    skipped: 0,
  });
  const verify = [0, 1, 6, 9, 7, 7].map((pieces, i) => ({
    id: String(i),
    input: {pieces},
  }));
  const original = audit({spec, verify});
  assert.equal(original.assertions.correct, 0);
  assert.deepEqual(original.coverage.boundaryNeighbours, {
    total: 8,
    covered: 4,
    missing: [-1, 2, 8, 10].map(value => ({field: 'pieces', value})),
    omitted: 0,
    skipped: 0,
  });
});

test('decimal steps use the field scale and ignore infeasible partitions', () => {
  const model = {
    fields: [
      {
        name: 'q',
        type: 'number',
        step: 0.1,
        invalid: [],
        autoInvalid: false,
        partitions: [
          {label: 'open', min: -0.1, max: 0.3},
          {label: 'closed', min: 0.4},
        ],
      },
      {name: 'tier', type: 'enum', values: ['free', 'pro'], invalid: []},
    ],
    exclude: [
      {q: 'closed', tier: ['free', 'pro']},
      {q: 'open', tier: 'pro'},
    ],
  };
  const verify = [
    {id: 'ok', input: {q: 0.2, tier: 'free'}},
    {id: 'blocked', input: {q: 0, tier: 'pro'}},
    {id: 'invalid', input: {q: 0.3, tier: 'other'}},
  ];
  assert.deepEqual(audit({spec: model, verify}).coverage.boundaryNeighbours, {
    total: 4,
    covered: 1,
    missing: [-0.1, 0, 0.3].map(value => ({field: 'q', value})),
    omitted: 0,
    skipped: 0,
  });
});

test('coverage counts exact decimal neighbours and skips unrepresentable ones', () => {
  for (const [min, values, skipped] of [
    [7323.053646279152, [7323.053646279152, 7323.053646279153], 0],
    [8192, [8192], 1],
  ] as const) {
    const fields = [
      {name: 'q', type: 'number', min, step: 1e-12, autoInvalid: false},
    ];
    assert.deepEqual(
      audit({spec: {fields}, verify: []}).coverage.boundaryNeighbours,
      {
        total: values.length,
        covered: 0,
        missing: values.map(value => ({field: 'q', value})),
        omitted: 0,
        skipped,
      },
    );
  }
});

test('count a valid adjacent set value even when EP samples a different value', () => {
  const fields = [
    {
      name: 'n',
      type: 'number',
      autoInvalid: false,
      invalid: [],
      partitions: [
        {label: 'only', min: 5, max: 5},
        {label: 'extras', values: [50, 6]},
      ],
    },
  ];
  assert.deepEqual(check({spec: {fields}}).coverage.boundaryNeighbours, {
    total: 2,
    covered: 1,
    missing: [{field: 'n', value: 6}],
    omitted: 0,
    skipped: 0,
  });
});

test('bound examples without hiding omissions or unsafe numeric edges', () => {
  const {missing, covered, total, omitted} = audit({spec, verify: []}).coverage
    .boundaryNeighbours;
  assert.equal(missing.length, 5);
  assert.equal(omitted, 3);
  assert.equal(covered + missing.length + omitted, total);
  const fields = [
    {
      name: 'large',
      type: 'number',
      min: 1e16,
      max: 1e16,
      autoInvalid: false,
      invalid: [],
    },
    {name: 'z'.repeat(10000), type: 'number', min: 1, max: 1, invalid: []},
  ];
  assert.deepEqual(
    audit({spec: {fields}, verify: []}).coverage.boundaryNeighbours,
    {
      total: 1,
      covered: 0,
      missing: [],
      omitted: 1,
      skipped: 1,
    },
  );
});
