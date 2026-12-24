/** @fileoverview Preserve JSON evidence at CLI and MCP input boundaries. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {parseNumber, readJson} from '../../src/cli/io.ts';
import {parseJson} from '../../src/model/values.ts';
import {handoff} from '../../src/qa/handoff.ts';
import {record} from '../plugin.ts';

// Keep the numbers as written. JSON.stringify would hide the precision loss.
function observations(first: string, second: string) {
  const spec =
    '{"fields":[{"name":"n","type":"enum","values":[2,0],"invalid":[]}],"rules":[{"expected":"=n"}]}';
  return `{"spec":${spec},"actual":{"TC-001":${first},"TC-002":${second}}}`;
}

test('JSON key uniqueness uses decoded names within each object', () => {
  for (const input of [
    '{"":1,"":1}',
    '{"x":1,"nested":[{"x":2}],"x" \n :3}',
    '[{"a":1,"\\u0061":2}]',
    '{"__proto__":null,"__proto__":{}}',
    '{"a\\"b":1,"a\\u0022b":2}',
  ]) {
    assert.throws(() => parseJson(input), /duplicate key/);
  }
  const valid = {x: [{x: '}"x":1,{'}, {x: '\\'}], X: 1};
  assert.deepEqual(parseJson(JSON.stringify(valid)), valid);
});

test('CLI and MCP handoff reject conflicting observations in either order', () => {
  const request = record(readJson('examples/handoff.json'));
  const {full} = handoff(request);
  assert.ok('suiteId' in full);
  const {suiteId, snapshotId} = full;
  const valid = JSON.stringify({
    ...request,
    suiteId,
    snapshotId,
    observationSource: 'synthetic run',
    actual: {'TC-001': 'on', 'TC-002': 'off'},
  });
  const conflicts = [
    valid.replace('"TC-001":"on"', '"TC-001":"off","TC-001":"on"'),
    valid.replace('"TC-001":"on"', '"TC-001":"on","TC-00\\u0031":"off"'),
  ];
  for (const input of conflicts) {
    const reply = spawnSync(process.execPath, ['src/workflow.ts', 'handoff'], {
      input,
      encoding: 'utf8',
    });
    assert.equal(reply.status, 1);
    assert.match(reply.stderr, /duplicate key/);
    assert.equal(reply.stdout, '');
  }
  const reply = spawnSync(process.execPath, ['src/mcp.ts'], {
    encoding: 'utf8',
    input: [...conflicts, valid]
      .map(
        (args, id) =>
          `{"jsonrpc":"2.0","id":${id},"method":"tools/call","params":{"name":"qa_handoff","arguments":${args}}}`,
      )
      .join('\n'),
  });
  assert.equal(reply.status, 0, reply.stderr);
  const [first, second, exact] = reply.stdout
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  for (const response of [first, second]) {
    assert.equal(response.id, null);
    assert.equal(response.error.code, -32700);
    assert.equal(response.result, undefined);
  }
  assert.equal(exact.id, 2);
  assert.equal(JSON.parse(exact.result.content[0].text).summary.matched, 2);
});

test('decimal aliases keep their value and quoted numbers stay strings', () => {
  assert.deepEqual(
    parseJson(
      '[1.00,-0,20e-1,-1.20E+2,0e99999,"1e-9999","2.0000000000000001"]',
    ),
    [1, -0, 2, -120, 0, '1e-9999', '2.0000000000000001'],
  );
  assert.throws(() => parseJson('9007199254740993'), /precision/);
  assert.throws(() => parseJson('-1e-9999'), /precision/);
  assert.throws(() => parseJson('1e400'), /non-finite number/);
});

test('CLI check refuses observations that would round to a match', () => {
  for (const input of [
    observations('2.0000000000000001', '0'),
    observations('2', '1e-9999'),
  ]) {
    const reply = spawnSync(process.execPath, ['src/workflow.ts', 'check'], {
      input,
      encoding: 'utf8',
    });
    assert.equal(reply.status, 1);
    assert.match(reply.stderr, /precision/);
    assert.equal(reply.stdout, '');
  }
});

test('spec files and numeric flags reject a rounded boundary', () => {
  const file = spawnSync(
    process.execPath,
    ['src/bva.ts', '--spec', '/dev/stdin'],
    {
      input: '{"fields":[{"name":"n","type":"number","min":1e-9999,"max":2}]}',
      encoding: 'utf8',
    },
  );
  assert.equal(file.status, 1);
  assert.match(file.stderr, /precision/);
  assert.throws(() => parseNumber('2.0000000000000001'), /precision/);
  assert.equal(parseNumber('+.5'), 0.5);
  assert.equal(parseNumber('20e-1'), 2);
  assert.equal(parseNumber('0xff'), 255);
  assert.throws(() => parseNumber('0x20000000000001'), /precision/);
});

test('MCP returns a tool error with the original ID and accepts the next call', () => {
  const call = (id: string, args: string) =>
    `{"jsonrpc":"2.0","method":"tools/call","params":{"name":"qa_check","arguments":${args}},"id":${id}}`;
  const reply = spawnSync(process.execPath, ['src/mcp.ts'], {
    encoding: 'utf8',
    input: [
      call('"case"', observations('2.0000000000000001', '0')),
      call('21', observations('2', '1e-9999')),
      call('9007199254740993', observations('2', '1e-9999')),
      '{',
      call('22', observations('20e-1', '-0')),
    ].join('\n'),
  });
  assert.equal(reply.status, 0, reply.stderr);
  const lines = reply.stdout.trim().split('\n');
  const [rounded, tiny, large, malformed, exact] = lines.map(line =>
    JSON.parse(line),
  );
  assert.equal(rounded.id, 'case');
  assert.equal(tiny.id, 21);
  assert.match(lines[2], /"id":9007199254740993,/);
  for (const response of [rounded, tiny, large]) {
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /precision/);
  }
  assert.equal(malformed.id, null);
  assert.equal(malformed.error.code, -32700);
  assert.equal(exact.id, 22);
  assert.equal(exact.result.isError, false);
  assert.equal(JSON.parse(exact.result.content[0].text).summary.matched, 2);
});
