/**
 * @fileoverview Portable QA entry points. The host model reads the guide
 * and builds a spec. Checks accept only the spec, mapped cases or observations.
 */

import {readFileSync} from 'node:fs';
import {run, write} from './cli/io.ts';
import {workflowGuide} from './guide.ts';
import {boundedResult, boundedPlan} from './mcp/report.ts';
import {isRecord} from './model/values.ts';
import {audit} from './qa/audit.ts';
import {check} from './qa/compare.ts';
import {plan} from './plan.ts';

export {audit, check};

function runRequest(limit?: number) {
  const input: unknown = JSON.parse(readFileSync(0, 'utf8'));
  const result =
    isRecord(input) && Object.hasOwn(input, 'verify')
      ? audit(input, limit)
      : check(input, limit);
  if (limit === undefined) return write(undefined, result);
  process.stdout.write(boundedResult(result, limit));
}

if (import.meta.main) {
  run(() => {
    const [command, mode, extra, rest] = process.argv.slice(2);
    if (command === 'plan' && mode === undefined) {
      write(undefined, plan(JSON.parse(readFileSync(0, 'utf8'))));
    } else if (command === 'mcp-plan' && Number.isSafeInteger(Number(mode))) {
      const result = plan(JSON.parse(readFileSync(0, 'utf8')));
      process.stdout.write(boundedPlan(result, Number(mode)));
    } else if (
      command === 'guide' &&
      mode === 'section' &&
      extra !== undefined &&
      rest === undefined
    ) {
      process.stdout.write(workflowGuide('auto', extra) + '\n');
    } else if (command === 'guide' && extra === undefined) {
      process.stdout.write(workflowGuide(mode ?? 'design') + '\n');
    } else if (command === 'mcp-check' && Number.isSafeInteger(Number(mode))) {
      runRequest(Number(mode));
    } else if (command === 'check' && mode === undefined) {
      runRequest();
    } else {
      throw new Error(
        'use guide [auto|brief|design|repo|change], guide section <name>, plan or check with JSON on stdin',
      );
    }
  });
}
