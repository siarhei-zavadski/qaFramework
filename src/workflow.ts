/**
 * @fileoverview Portable QA entry points. The host model reads the guide
 * and builds a spec. Checks accept only the spec, mapped cases or observations.
 */

import {readFileSync} from 'node:fs';
import {outputCheck, parseOutput, save} from './cli/summary.ts';
import {run, write} from './cli/io.ts';
import {workflowGuide} from './guide.ts';
import {boundedResult, boundedPlan} from './mcp/report.ts';
import {isRecord, parseJson} from './model/values.ts';
import {audit} from './qa/audit.ts';
import {check} from './qa/compare.ts';
import {plan} from './plan.ts';

export {audit, check};

function runRequest(limit?: number) {
  const options = parseOutput(limit === undefined ? process.argv.slice(3) : []);
  const input: unknown = parseJson(readFileSync(0, 'utf8'));
  const result =
    isRecord(input) && Object.hasOwn(input, 'verify')
      ? audit(input, limit)
      : check(input, limit);
  if (limit === undefined) return outputCheck(result, options);
  process.stdout.write(boundedResult(result, limit));
}

if (import.meta.main) {
  run(async () => {
    const [command, mode, extra, rest] = process.argv.slice(2);
    if (command === 'review' && mode === undefined) {
      const {createInterface} = await import('node:readline');
      const {Reviews} = await import('./qa/review.ts');
      const {reviewCalculation} = await import('./mcp/worker.ts');
      const sessions = new Reviews();
      let complete = false;
      for await (const line of createInterface({input: process.stdin})) {
        try {
          const request: unknown = parseJson(line);
          if (sessions.active && isRecord(request) && request.step === 'start')
            throw new Error('Review already started');
          const reply = sessions.submit(request, reviewCalculation);
          process.stdout.write(JSON.stringify(reply) + '\n');
          if ('status' in reply) {
            complete = reply.status === 'complete';
            break;
          }
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          process.stdout.write(JSON.stringify({error: message}) + '\n');
        }
      }
      if (!complete || sessions.active) throw new Error('Review incomplete');
    } else if (command === 'handoff' || command === 'mcp-handoff') {
      const mcp = command === 'mcp-handoff';
      const options = parseOutput(mcp ? [] : process.argv.slice(3), 'handoff');
      const request: unknown = parseJson(readFileSync(0, 'utf8'));
      if (!isRecord(request)) throw new Error('Expected a handoff object');
      if (options.summary) {
        if (request.view !== undefined && request.view !== 'summary')
          throw new Error('Conflicting handoff views');
        request.view = 'summary';
      }
      const {handoff, boundedHandoff} = await import('./qa/handoff.ts');
      if (mcp) {
        const limit = Number(mode);
        if (!Number.isSafeInteger(limit) || limit < 1024)
          throw new Error('Invalid response limit');
        process.stdout.write(boundedHandoff(request, limit));
      } else {
        const {output, full} = handoff(request);
        if (options.out) save(options.out, full);
        if (!options.out) write(undefined, output);
        else if (output.view === 'full')
          write(undefined, {out: options.out, snapshotId: full.snapshotId});
        else write(undefined, {...output, out: options.out});
      }
    } else if (command === 'knowledge') {
      if (extra !== undefined)
        throw new Error('use knowledge stats, list, graph, resolve or select');
      if (mode === 'stats') {
        const {knowledgeStats} = await import('./knowledge.ts');
        write(undefined, knowledgeStats());
      } else {
        const {manifest, route, selectKnowledge} = await import('./routing.ts');
        if (mode === 'resolve' || mode === 'select') {
          const input: unknown = parseJson(readFileSync(0, 'utf8'));
          if (mode === 'select')
            process.stdout.write(JSON.stringify(selectKnowledge(input)) + '\n');
          else write(undefined, route(input));
        } else if (mode === 'list' || mode === 'graph')
          write(undefined, manifest(mode === 'graph'));
        else
          throw new Error(
            'use knowledge stats, list, graph, resolve or select',
          );
      }
    } else if (command === 'guide' && mode === 'sections') {
      const names = [...new Set(process.argv.slice(4))];
      if (!names.length) throw new Error('use guide sections <name> ...');
      const bodies = names.map(name => workflowGuide('auto', name));
      process.stdout.write(bodies.join('\n') + '\n');
    } else if (command === 'plan' && mode === undefined) {
      write(undefined, plan(parseJson(readFileSync(0, 'utf8'))));
    } else if (command === 'mcp-plan' && Number.isSafeInteger(Number(mode))) {
      const result = plan(parseJson(readFileSync(0, 'utf8')));
      process.stdout.write(boundedPlan(result, Number(mode)));
    } else if (
      command === 'guide' &&
      mode === 'section' &&
      extra !== undefined &&
      rest === undefined
    ) {
      process.stdout.write(workflowGuide('auto', extra) + '\n');
    } else if (command === 'guide' && extra === undefined) {
      process.stdout.write(workflowGuide(mode) + '\n');
    } else if (command === 'mcp-check' && Number.isSafeInteger(Number(mode))) {
      runRequest(Number(mode));
    } else if (command === 'check') {
      runRequest();
    } else {
      throw new Error(
        'use review, knowledge stats|list|graph|resolve|select, guide [auto|design|repo|change], guide section <name>, guide sections <name> ..., plan, handoff or check with JSON on stdin',
      );
    }
  });
}
