// Requirement: quota is a whole number from 1 to 1000, and used is a whole number from 0 to quota.
// A request is accepted while used / quota is at most 0.80, else it is rejected:over-limit.
// The relation field usagePoint replaces used, and toInput computes used from quota.

const POINTS = {
  zero: () => 0,
  on: quota => Math.floor(0.8 * quota),
  off: quota => Math.floor(0.8 * quota) + 1,
  max: quota => quota,
};

export function toInput({quota, usagePoint}) {
  // A faulty quota keeps its value. used = 0 is valid alone, and against quota where possible.
  if (!(Number.isInteger(quota) && quota >= 1 && quota <= 1000))
    return {quota, used: 0};
  if (Object.hasOwn(POINTS, usagePoint))
    return {quota, used: POINTS[usagePoint](quota)};
  if (usagePoint === 'used=-1') return {quota, used: -1};
  if (usagePoint === 'used=quota+1') return {quota, used: quota + 1};
  // A wrong-type value of the relation field goes through to the replaced field.
  return {quota, used: usagePoint};
}
