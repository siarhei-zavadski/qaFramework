/** @fileoverview Build a plan with evidence for local and portable checks. */

import {plan as assess} from '../src/plan.ts';
import {guideExample} from './guide.ts';

export const planExample = guideExample('plan');
export const openPlan = assess(planExample);
export const primary = openPlan.entries[0];
export const countCheck = {
  id: 'C1-count',
  technique: 'reconcile identities',
  need: 'distinct-count',
  expected: 2,
  assertion: 2,
};

export const countClaim = {
  id: primary.id,
  source: primary.source,
  statement: primary.statement,
  confidence: 'confirmed',
  risk: 'high',
  checks: [countCheck],
};

export const inventory = {...planExample, claims: [countClaim]};
export const results = [
  {
    id: 'C1-count',
    key: primary.checks[0].key,
    actual: 2,
    evidence: 'batch 42, event 3',
  },
];

export const observedPlan = assess({...inventory, results});
export const challenge = {
  id: 'C1',
  key: observedPlan.entries[0].reviewKey,
  mode: 'independent',
  outcome: 'clear',
  evidence: 'trace v1, second reviewer',
};

export const reviewed = {...inventory, results, challenges: [challenge]};
