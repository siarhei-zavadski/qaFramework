/** @fileoverview Compare portable responses with direct calls. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {plan as assess} from '../../src/plan.ts';
import {audit, check} from '../../src/workflow.ts';
import {sectionNames, workflowGuide} from '../../src/guide.ts';
import {boundedResult} from '../../src/mcp/report.ts';
import {inlineRequest, mappedRequest, longAudit} from '../requests.ts';
import {inventory, reviewed} from '../plan-request.ts';
import {entry} from '../plugin.ts';
import {rpc} from './rpc.ts';

const checked = check(inlineRequest);
const mapped = audit(mappedRequest);
const fullAudit = audit(longAudit);
const sharedId = 'T'.repeat(100);
const portable = spawnSync(process.execPath, [entry, 'mcp'], {
  encoding: 'utf8',
  input: [
    rpc(1, 'initialize', {}),
    rpc(2, 'prompts/list', {}),
    rpc(3, 'prompts/get', {
      name: 'qa',
      arguments: {requirement: 'Check the plan in Jira, TestRail and MR !7'},
    }),
    rpc(4, 'tools/call', {name: 'qa_workflow', arguments: {mode: 'change'}}),
    rpc(5, 'tools/call', {name: 'qa_check', arguments: inlineRequest}),
    rpc(6, 'tools/call', {
      name: 'qa_check',
      arguments: {...inlineRequest, out: 'generated/x.json'},
    }),
    rpc(7, 'tools/call', {
      name: 'qa_workflow',
      arguments: {mode: '../package.json'},
    }),
    rpc(8, 'prompts/get', {name: 'qa', arguments: {mode: 'unknown'}}),
    rpc(9, 'tools/call', {
      name: 'qa_check',
      arguments: {
        spec: {
          fields: [
            // The full result would exceed the 64 MiB child process buffer.
            {name: 'text', type: 'string', minLength: 1, maxLength: 1048576},
            {
              name: 'tier',
              type: 'enum',
              values: Array.from({length: 80}, (_, index) => index),
            },
          ],
        },
      },
    }),
    rpc(10, 'tools/call', {name: 'qa_workflow'}),
    rpc(11, 'tools/call', {
      name: 'qa_workflow',
      arguments: {section: '../package.json'},
    }),
    rpc(12, 'tools/call', {name: 'qa_check', arguments: mappedRequest}),
    rpc(80, 'tools/call', {name: 'qa_plan', arguments: reviewed}),
    rpc(81, 'tools/call', {name: 'qa_check', arguments: longAudit}),
    rpc(82, 'tools/call', {
      name: 'qa_plan',
      arguments: {...inventory, revision: 'v'.repeat(101000)},
    }),
    // Send raw JSON. Serializing Infinity in this process would send null.
    rpc(83, 'tools/call', {
      name: 'qa_plan',
      arguments: {
        ...reviewed,
        results: [{...reviewed.results[0], actual: 'overflow'}],
      },
    }).replace('"overflow"', '1e400'),
    rpc(84, 'tools/call', {
      name: 'qa_check',
      arguments: {
        spec: inlineRequest.spec,
        verify: [
          {id: sharedId, input: {plan: 'free'}, expected: 'basic'},
          {
            id: sharedId + '-2',
            input: {plan: 'pro'},
            expected: 'X'.repeat(100001),
          },
          {id: '"'.repeat(60000), input: {plan: 'pro'}, expected: 'basic'},
        ],
      },
    }),
    ...sectionNames.map((section, i) =>
      rpc(13 + i, 'tools/call', {name: 'qa_workflow', arguments: {section}}),
    ),
  ].join('\n'),
});
assert.equal(portable.status, 0, portable.stderr);
const [
  ready,
  prompts,
  design,
  change,
  comparison,
  badOut,
  badMode,
  badPrompt,
  large,
  autoEntry,
  badSection,
  auditReply,
  planReply,
  longReply,
  hugePlan,
  overflow,
  longIds,
  ...sections
] = portable.stdout
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
assert.ok(ready.result.capabilities.prompts);
assert.equal(prompts.result.prompts[0].name, 'qa');
const guide = design.result.messages[0].content.text;
assert.match(guide, /Target repo instructions/);
assert.equal(guide, workflowGuide());
assert.equal(autoEntry.result.content[0].text, guide);
assert.equal(badSection.result.isError, true);
assert.deepEqual(JSON.parse(auditReply.result.content[0].text), mapped);
assert.deepEqual(
  JSON.parse(planReply.result.content[0].text),
  assess(reviewed),
);
const partialAudit = JSON.parse(longReply.result.content[0].text);
assert.equal(partialAudit.truncated, true);
assert.equal(
  partialAudit.coverage.uncoveredCount,
  fullAudit.coverage.uncovered.length,
);
assert.deepEqual(partialAudit.summary, fullAudit.summary);
for (const sample of partialAudit.coverage.uncovered) {
  assert.ok(fullAudit.coverage.uncovered.includes(sample));
}
assert.equal(JSON.parse(hugePlan.result.content[0].text).truncated, true);
assert.equal(overflow.result.isError, true);
assert.match(overflow.result.content[0].text, /non-finite number/);
const compact = JSON.parse(longIds.result.content[0].text);
assert.equal(compact.truncated, true);
assert.equal(compact.summary.conflicts, 2);
assert.equal(compact.findings[0].id, sharedId + '-2');
assert.equal(compact.findings[1].id, undefined);
assert.equal(compact.findings[1].omittedId, true);

// A one-character ID frees enough space for the other ID to fit exactly.
const conflicts = [
  {id: 'X', input: {plan: 'free'}, expected: 'X'.repeat(100021)},
  {id: 'K', input: {plan: 'pro'}, expected: 'basic'},
];
const compactSize = boundedResult(
  audit({spec: inlineRequest.spec, verify: conflicts}),
  100000,
).length;
conflicts[0].id += 'X'.repeat(100000 - compactSize);
for (const verify of [conflicts, conflicts.toReversed()]) {
  const report = audit({spec: inlineRequest.spec, verify});
  const text = boundedResult(report, 100000);
  assert.equal(text.length, 100000);
  const {findings} = JSON.parse(text);
  for (const [index, item] of verify.entries()) {
    assert.equal(findings[index].id, item.id);
    assert.equal(findings[index].omittedId, undefined);
  }
}

assert.equal(sections.length, sectionNames.length);
for (const [index, section] of sectionNames.entries()) {
  assert.equal(
    sections[index].result.content[0].text,
    workflowGuide('auto', section),
  );
}
assert.match(guide, /qa_check/);
assert.match(design.result.messages[1].content.text, /Check the plan/);
assert.match(change.result.content[0].text, /references\/repo\.md/);
assert.equal(change.result.content[0].text, workflowGuide('change'));
assert.match(change.result.content[0].text, /change-judge.md/);
assert.equal(comparison.result.isError, false);
assert.deepEqual(JSON.parse(comparison.result.content[0].text), checked);
assert.equal(badOut.result.isError, true);
assert.equal(badMode.result.isError, true);
assert.equal(badPrompt.error.code, -32602);
assert.ok(JSON.parse(large.result.content[0].text).omittedCases > 0);
