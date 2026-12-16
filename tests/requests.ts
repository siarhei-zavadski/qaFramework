/** @fileoverview Requests for both local QA and MCP. */

import {guideExample} from './guide.ts';

export const inlineSpec = {
  fields: [
    {name: 'plan', type: 'enum', values: ['free', 'pro'], invalid: ['?']},
  ],
  rules: [{when: {plan: 'pro'}, expected: 'premium'}, {expected: 'basic'}],
};

export const inlineRequest = {
  spec: inlineSpec,
  actual: {'TC-001': null, 'TC-003': 'invalid'},
};

export const mappedRequest = guideExample('checks');
export const longAudit = {
  spec: {
    fields: [
      {
        name: 'label',
        type: 'string',
        minLength: 1,
        maxLength: 70000,
        invalid: [],
      },
    ],
  },
  verify: [],
};
