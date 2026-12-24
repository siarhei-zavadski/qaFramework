/** @fileoverview Exercise the final MCP envelope, including echoed review data. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isRecord} from '../../src/model/values.ts';
import {MAX_RESPONSE_CHARS} from '../../src/mcp/tools.ts';
import {callTool} from '../../src/mcp/worker.ts';

const huge = 'x'.repeat(MAX_RESPONSE_CHARS + 1);

function send(args: object, error = false): Record<string, unknown> {
  const reply = callTool({name: 'qa_workflow', arguments: args});
  const body = reply.content[0].text;
  assert.equal(reply.isError, error, body.slice(0, 100));
  assert.ok(body.length <= MAX_RESPONSE_CHARS, String(body.length));
  if (error) {
    assert.match(body, /truncated$/);
    return {};
  }
  const parsed: unknown = JSON.parse(body);
  assert.ok(isRecord(parsed));
  return parsed;
}

function start(revision: string) {
  let reply = send({step: 'start'});
  function next(data: object, error = false) {
    assert.ok(reply.instruction && reply.token);
    const result = send({step: reply.next, token: reply.token, data}, error);
    if (!error) reply = result;
    return result;
  }
  next({
    revision,
    existing: false,
    sources: [{id: 'S', reference: 'req', version: '1', available: true}],
  });
  return next;
}

const items = [
  {id: 'R', source: 'S', statement: 'read', confidence: 'confirmed'},
];
const claim = {id: 'C', requirement: 'R', statement: 'read', dependsOn: []};

test('count the truncation marker in dispatch and inline worker errors', () => {
  for (const request of [
    {name: huge},
    {name: 'qa_workflow', arguments: {[huge]: 1}},
    {name: 'qa_plan', arguments: {revision: 'r', claims: [{[huge]: 1}]}},
  ]) {
    const reply = callTool(request);
    assert.ok(reply.isError);
    const text = reply.content[0].text;
    assert.equal(text.length, MAX_RESPONSE_CHARS);
    assert.match(text, /truncated$/);
  }
});

test('oversized errors leave the same token valid for a blocked reply', () => {
  const next = start('r');
  next({[huge]: 1}, true);
  const blocked = next({blocked: huge});
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.omittedReason, true);
});

test('keep whole claim IDs when the list alone exceeds the limit', () => {
  const next = start('r');
  next({items});
  const claims = next({items: [{...claim, id: huge}, claim]});
  assert.equal(claims.next, 'strategy');
  assert.deepEqual(claims.result, ['C']);
  assert.equal(claims.omittedResult, 1);
});

test('budget whole escaped gaps, including the earlier report omissions', () => {
  const next = start(huge);
  next({items});
  next({items: [claim]});
  next({approach: 'observe'});
  next({byClaim: {C: {risk: 'low', failure: 'missing'}}});
  next({byClaim: {C: 'direct'}});
  next({byClaim: {C: [{id: 'T', input: 'x', need: 'read'}]}});
  const direct = next({direct: huge});
  assert.equal(direct.truncated, true);
  assert.deepEqual(direct.result, {
    generation: 'outside the model',
    omittedReason: true,
  });
  next({byClaim: {C: 'observed'}});
  next({review: 'read', byClaim: {C: 'checked'}});
  const remaining = [huge, '"'.repeat(50000), 'a', 'b', 'c', 'd'];
  const gaps = next({remaining});
  assert.deepEqual(gaps.result, ['a', 'b', 'c', 'd']);
  assert.equal(gaps.omittedResult, 2);
  assert.equal(gaps.next, 'report');
  const report = next({review: 'recorded'});
  assert.equal(report.status, 'complete');
  assert.ok(isRecord(report.summary) && isRecord(report.summary.sources));
  assert.equal(report.summary.sources.claims, 1);
  assert.equal(report.omittedRevision, true);
  assert.deepEqual(report.remaining, ['a', 'b', 'c']);
  assert.equal(report.omittedRemaining, 3);
});
