/** @fileoverview Preserve QA evidence while omitting large sample arrays. */
import type {audit} from '../qa/audit.ts';
import type {check} from '../qa/compare.ts';
import {filename, save, write} from './io.ts';
export {save};

type Report = ReturnType<typeof check> | ReturnType<typeof audit>;

/** Reject unknown flags and unsafe filenames before reading stdin. */
export function parseOutput(args: string[], command = 'check') {
  let summary = false;
  let out: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--summary' && !summary) summary = true;
    else if (args[i] === '--out' && out === undefined && args[i + 1])
      out = args[++i];
    else
      throw new Error(
        'use ' + command + ' [--summary] [--out generated/<name>.json]',
      );
  }
  if (out) filename(out);
  return {summary, out};
}

/** Store a complete report before advertising its path. */
export function outputCheck(
  report: Report,
  options: ReturnType<typeof parseOutput>,
) {
  const {summary, out} = options;
  if (out) save(out, report);
  if (!summary) return write(undefined, out ? {out} : report);
  const {uncovered, uncoveredRules, ...counts} = report.coverage;
  const details =
    'cases' in report
      ? {
          suiteId: report.suiteId,
          revision: report.revision,
          binding: report.binding,
          omittedCases: report.cases.length,
          omittedNegativeBase: !!report.negativeBase,
        }
      : {assertions: report.assertions, omittedTrace: report.trace.length};
  write(undefined, {
    out,
    truncated: true,
    summary: report.summary,
    findings: report.findings,
    coverage: {...counts, uncoveredRulesCount: uncoveredRules.length},
    omittedUncovered: uncovered.length,
    omittedUncoveredRules: uncoveredRules.length,
    ...details,
  });
}
