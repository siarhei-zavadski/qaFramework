/** @fileoverview Read the examples in the published instructions. */

import assert from 'node:assert/strict';
import {workflowGuide} from '../src/guide.ts';
import {isRecord} from '../src/spec.ts';

export function guideExample(section: string) {
  const found = workflowGuide('auto', section).match(
    /```json\r?\n([\s\S]*?)\r?\n```/,
  );
  assert.ok(found);
  const data: unknown = JSON.parse(found[1]);
  assert.ok(isRecord(data));
  return data;
}
