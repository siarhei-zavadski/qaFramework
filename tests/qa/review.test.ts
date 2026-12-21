/** @fileoverview Enforce review order across both interactive transports. */
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {test} from 'node:test';
import {Reviews} from '../../src/qa/review.ts';
import {reviewCalculation} from '../../src/mcp/worker.ts';
import {plan} from '../../src/plan.ts';
import {entry} from '../plugin.ts';

const sources = {
  revision: 'r2',
  existing: true,
  sources: [
    {id: 'S', reference: 'Criterion 1', version: 'v1', available: true},
  ],
};
const requirement = {
  id: 'R',
  source: 'S',
  statement: 'Basic for free',
  confidence: 'confirmed',
};
const claim = {
  id: 'C',
  requirement: 'R',
  statement: 'Free gives basic',
  dependsOn: [],
};
const spec = {
  fields: [{name: 'plan', type: 'enum', values: ['free'], invalid: []}],
  rules: [{expected: 'basic', claimIds: ['C']}],
};
const audit = {
  spec,
  verify: [{id: 'old', input: {plan: 'free'}, expected: 'premium'}],
};
const strategy: Array<[string, object]> = [
  ['strategy', {approach: 'Compare access with the plan contract'}],
  ['risks', {byClaim: {C: {risk: 'high', failure: 'Extra access'}}}],
  ['techniques', {byClaim: {C: 'partition by plan'}}],
  [
    'plan',
    {
      byClaim: {
        C: [{id: 'T', need: 'access', input: 'free', expected: 'basic'}],
      },
    },
  ],
];
const discovery: Array<[string, object]> = [
  ['sources', sources],
  ['requirements', {items: [requirement]}],
  ['claims', {items: [claim]}],
];
const analysis = {
  review: 'Checked the oracle against S',
  byClaim: {C: 'Original case contradicts R'},
};

for (const command of ['review', 'mcp']) {
  test(
    command + ' requires fresh calls and preserves the audit before generation',
    async t => {
      const child = spawn(process.execPath, [entry, command], {
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      t.after(() => child.kill());
      const exit = once(child, 'close');
      const lines = createInterface({input: child.stdout})[
        Symbol.asyncIterator
      ]();
      let id = 0;
      async function send(args: object) {
        const request =
          command === 'review'
            ? args
            : {
                jsonrpc: '2.0',
                id: ++id,
                method: 'tools/call',
                params: {name: 'qa_workflow', arguments: args},
              };
        child.stdin.write(JSON.stringify(request) + '\n');
        const line = await lines.next();
        assert.ok(!line.done);
        const response = JSON.parse(line.value);
        if (command === 'review') return response;
        assert.equal(response.id, id);
        const result = response.result;
        const body = result.content[0].text;
        return result.isError ? {error: body} : JSON.parse(body);
      }
      let reply = await send({step: 'start'});
      async function submit(step: string, data: object) {
        assert.equal(reply.next, step, JSON.stringify(reply));
        assert.ok(reply.instruction);
        const token = reply.token;
        assert.ok(token);
        if (step !== 'report') {
          const early = await send({
            step: 'report',
            token,
            data: {review: 'done'},
          });
          assert.match(early.error, /Expected step/);
        }
        reply = await send({step, token, data});
        assert.equal(reply.error, undefined);
        assert.notEqual(reply.token, token);
        if (step !== 'report')
          assert.match((await send({step, token, data})).error, /consumed/);
      }
      if (command === 'mcp') {
        assert.match(
          (
            await send({
              step: 'sources',
              token: reply.token,
              data: sources,
              section: 'change',
            })
          ).error,
          /Unexpected field/,
        );
      }
      for (const [step, data] of [...discovery, ...strategy])
        await submit(step, data);
      assert.equal(reply.result.claims, 1);
      assert.match(
        (await send({step: 'generate', token: reply.token, data: {spec}}))
          .error,
        /Expected step: audit/,
      );
      const unrelated = {
        ...spec,
        rules: [{expected: 'basic', claimIds: ['other']}],
      };
      const invalid = await send({
        step: 'audit',
        token: reply.token,
        data: {...audit, spec: unrelated},
      });
      assert.match(invalid.error, /Unknown claim/);
      await submit('audit', audit);
      assert.equal(reply.result.summary.conflicts, 1);
      assert.match(
        (await send({step: 'generate', token: reply.token, data: {spec}}))
          .error,
        /Unexpected field/,
      );
      await submit('generate', {});
      assert.equal(reply.result.result.cases[0].expected, 'basic');
      assert.equal(reply.result.revision, 'r2');
      assert.deepEqual(reply.result.result.cases[0].claimIds, ['C']);
      assert.equal(reply.result.snapshot, undefined);
      const {suiteId, snapshotId} = reply.result;
      const observed = {
        actual: {'TC-001': 'premium'},
        observationSource: 'run 2',
        suiteId,
        snapshotId,
      };
      for (const key of ['suiteId', 'snapshotId']) {
        const stale = await send({
          step: 'handoff',
          token: reply.token,
          data: {...observed, [key]: 'old'},
        });
        assert.match(stale.error, new RegExp(key + ' mismatch'));
      }
      const failed = await send({
        step: 'handoff',
        token: reply.token,
        data: {actual: {other: 'x'}, observationSource: 'run'},
      });
      assert.match(failed.error, /unknown case/);
      await submit('handoff', observed);
      assert.equal(reply.result.snapshotBinding, 'matched');
      assert.equal(reply.result.suiteBinding, 'matched');
      assert.equal(reply.result.summary.mismatches, 1);
      await submit('analysis', analysis);
      await submit('gaps', {retry: 'Check the missing access path'});
      for (const [step, data] of strategy) await submit(step, data);
      await submit('audit', audit);
      await submit('generate', {});
      await submit('handoff', {notRun: 'No target access'});
      await submit('analysis', analysis);
      await submit('gaps', {remaining: []});
      await submit('report', {review: 'Unverified, no target access'});
      assert.equal(reply.status, 'complete');
      assert.deepEqual(reply.remaining, [
        'Review mismatches from earlier attempts',
        'Review gaps in the supplied tests',
        'Not run: No target access',
      ]);
      assert.equal(reply.summary.priorMismatchAttempts, 1);
      assert.equal(reply.summary.originalAudit.conflicts, 1);
      assert.equal(reply.summary.generation.totalRules, 1);
      assert.equal(reply.summary.execution.status, 'not-run');
      assert.equal(reply.summary.sources.readyRequirements, 1);
      assert.equal(reply.summary.latestAudit, undefined);
      assert.equal(reply.omittedRemaining, 0);
      assert.equal(reply.verdict, undefined);
      child.stdin.end();
      assert.equal((await exit)[0], 0);
    },
  );
}

test('bad evidence leaves the session at the same step', () => {
  const sessions = new Reviews();
  function planOnly(request: Record<string, unknown>) {
    assert.ok(!Object.hasOwn(request, 'spec'));
    return plan(request);
  }
  let reply = sessions.submit({step: 'start'}, planOnly);
  function push(step: string, data: object) {
    if (!('token' in reply)) throw new Error('Session ended');
    reply = sessions.submit({step, token: reply.token, data}, planOnly);
  }
  push('sources', {...sources, existing: false});
  assert.throws(
    () => push('requirements', {items: [{...requirement, source: 'head'}]}),
    /available source/,
  );
  push('requirements', {items: [requirement, {...requirement, id: 'R2'}]});
  assert.throws(() => push('claims', {items: [claim]}), /Missing requirements/);
  const dependent = {...claim, id: 'C2', requirement: 'R2', dependsOn: ['C']};
  assert.throws(
    () => push('claims', {items: [{...claim, dependsOn: ['C2']}, dependent]}),
    /cycle/,
  );
  push('claims', {items: [claim, dependent]});
  assert.throws(() => push('strategy', {approach: ''}), /nonempty/);
  push('strategy', strategy[0][1]);
  assert.throws(() => push('risks', strategy[1][1]), /Missing claim: C2/);
  push('risks', {
    byClaim: {
      C: {risk: 'low', failure: 'unavailable'},
      C2: {risk: 'high', failure: 'bad access'},
    },
  });
  assert.throws(() => push('techniques', strategy[2][1]), /Missing claim: C2/);
  push('techniques', {byClaim: {C: 'direct', C2: 'direct'}});
  assert.throws(() => push('plan', strategy[3][1]), /Missing claim: C2/);
  const check = {id: 'T1', need: 'access', input: 'free'};
  for (const assertion of ['basic', false, null]) {
    assert.throws(
      () =>
        push('plan', {
          byClaim: {C: [{...check, assertion}], C2: [{...check, id: 'T2'}]},
        }),
      /assertion requires a supplied test/,
    );
  }
  push('plan', {byClaim: {C: [check], C2: [{...check, id: 'T2'}]}});
  push('generate', {direct: 'Check the screen reader output'});
  assert.throws(
    () => push('handoff', {byClaim: {C: 'trace 1'}}),
    /Missing claim: C2/,
  );
  push('handoff', {byClaim: {C: 'trace 1', C2: 'trace 2'}});
  assert.throws(() => push('analysis', analysis), /Missing claim: C2/);
  push('analysis', {
    review: 'self-review',
    byClaim: {C: 'observed', C2: 'unknown'},
  });
  assert.throws(
    () => push('gaps', {remaining: [], retry: 'skip'}),
    /Unexpected field/,
  );
  push('gaps', {remaining: ['No proof of C2']});
  push('report', {review: 'Unverified'});
  assert.equal(sessions.active, 0);
});

test('missing contracts, early EOF and invalid session IDs cannot produce a complete review', () => {
  const sessions = new Reviews();
  const unused = () => {
    throw new Error('Unexpected calculation');
  };
  const start = sessions.submit({step: 'start'}, unused);
  assert.ok('token' in start);
  const request = {
    step: 'sources',
    token: start.token,
    data: {
      ...sources,
      sources: [{id: 'S', available: false, reference: 'private issue'}],
    },
  };
  assert.throws(() => new Reviews().submit(request, unused), /Unknown/);
  const reply = sessions.submit(request, unused);
  assert.ok('token' in reply);
  const blocked = sessions.submit(
    {
      step: 'requirements',
      token: reply.token,
      data: {blocked: 'No independent contract'},
    },
    unused,
  );
  assert.deepEqual(blocked, {
    status: 'blocked',
    reason: 'No independent contract',
  });
  assert.equal(sessions.active, 0);
  assert.throws(
    () =>
      sessions.submit(
        {step: 'report', token: reply.token, data: {review: 'done'}},
        unused,
      ),
    /consumed/,
  );
  const interrupted = spawnSync(process.execPath, [entry, 'review'], {
    input: '{"step":"start"}\n',
    encoding: 'utf8',
  });
  assert.equal(interrupted.status, 1);
  assert.match(interrupted.stderr, /Review incomplete/);
  assert.doesNotMatch(interrupted.stdout, /"status":"complete"/);
});

test('unbound observations and original gaps stay visible in a short report', () => {
  const sessions = new Reviews();
  let reply = sessions.submit({step: 'start'}, reviewCalculation);
  function push(step: string, data: object) {
    if (!('token' in reply)) throw new Error('Review ended');
    reply = sessions.submit(
      {step, token: reply.token, data},
      reviewCalculation,
    );
    return reply;
  }
  for (const [step, data] of [...discovery, ...strategy]) push(step, data);
  push('audit', {
    spec,
    verify: [...audit.verify, {id: 'skip', input: {plan: 'other'}}],
  });
  push('generate', {});
  const result = push('handoff', {
    actual: {'TC-001': 'basic'},
    observationSource: 'Different run',
  });
  assert.ok('result' in result);
  assert.partialDeepStrictEqual(result.result, {
    suiteBinding: 'unbound',
    snapshotBinding: 'unbound',
  });
  push('analysis', analysis);
  const remaining = ['a', 'b', 'c', 'd', 'e', 'f', 'f'];
  const gaps = push('gaps', {remaining});
  assert.ok('result' in gaps && Array.isArray(gaps.result));
  assert.equal(gaps.result.length, 8);
  assert.ok(gaps.result.includes('f'));
  const report = push('report', {
    review: 'Check the original cases and run IDs',
  });
  assert.ok('summary' in report && report.summary);
  assert.partialDeepStrictEqual(report.summary.originalAudit, {
    conflicts: 1,
    skipped: 1,
    correct: 0,
  });
  assert.partialDeepStrictEqual(report.summary.execution, {
    binding: 'unbound',
    matched: 1,
  });
  assert.equal(report.remaining.length, 5);
  assert.equal(report.omittedRemaining, 3);
  assert.equal(report.summary.execution?.decisive, 0);
  assert.ok(report.remaining.includes('Unbound observations'));
  assert.ok(report.remaining.includes('Review gaps in the supplied tests'));
  assert.ok(!JSON.stringify(report).includes('TC-001'));
});
