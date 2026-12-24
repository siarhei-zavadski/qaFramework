/** @fileoverview Validate MCP JSON-RPC requests before dispatch. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {test} from 'node:test';
import {tempDir} from '../helpers.ts';
import {rpc} from './rpc.ts';

function exchange(lines: string[]) {
  const server = spawnSync(process.execPath, ['src/mcp.ts'], {
    encoding: 'utf8',
    input: lines.join('\n'),
  });
  assert.equal(server.status, 0, server.stderr);
  return server.stdout.trim().split('\n');
}

const ping = {jsonrpc: '2.0', id: 1, method: 'ping'};

test('reject invalid envelopes, methods and IDs with invalid request', () => {
  const invalid = [
    null,
    [],
    {},
    {method: 'ping', id: 1},
    {...ping, jsonrpc: '1.0'},
    {...ping, result: {}},
    {...ping, error: {}},
    ...[undefined, null, '', ' ', 1, {}, []].map(method => ({...ping, method})),
    ...[null, true, 1.5, {rawJSON: '7'}, []].map(id => ({...ping, id})),
  ];
  const replies = exchange([
    ...invalid.map(message => JSON.stringify(message)),
    '{"jsonrpc":"2.0","method":"ping","id":1.0000000000000001}',
  ]);
  assert.equal(replies.length, invalid.length + 1);
  for (const line of replies) {
    const reply = JSON.parse(line);
    assert.equal(reply.jsonrpc, '2.0');
    assert.equal(reply.id, null);
    assert.equal(reply.error.code, -32600);
  }
});

test('reject malformed params and keep handling subsequent requests', () => {
  const invalid = [
    ...[false, null, 0, 'text', []].map((params, id) =>
      JSON.stringify({...ping, id, params}),
    ),
    '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":1e400}',
    rpc(6, 'initialize', {protocolVersion: 2}),
    rpc(7, 'tools/list', {cursor: false}),
    rpc(8, 'tools/call', {name: 0}),
    rpc(9, 'tools/call', {name: 'qa_workflow', arguments: null}),
    rpc(10, 'ping', {_meta: []}),
  ];
  const replies = exchange([
    ...invalid,
    rpc(11, 'unrecognized', {}),
    JSON.stringify({...ping, id: 'ready'}),
    rpc(12, 'ping', {}),
  ]).map(line => JSON.parse(line));
  assert.equal(replies.length, invalid.length + 3);
  for (const [id, reply] of replies.slice(0, invalid.length).entries()) {
    assert.equal(reply.id, id);
    assert.equal(reply.error.code, -32602);
  }
  assert.equal(replies[invalid.length].error.code, -32601);
  assert.deepEqual(replies.slice(-2), [
    {jsonrpc: '2.0', id: 'ready', result: {}},
    {jsonrpc: '2.0', id: 12, result: {}},
  ]);
});

test('echo an overflowing integer ID exactly in the error response', () => {
  const [line] = exchange(['{"jsonrpc":"2.0","method":"ping","id":1e400}']);
  assert.match(line, /"id":1e400,/);
  assert.equal(JSON.parse(line).error.code, -32602);
});

test('reject malformed client information and capabilities independently', () => {
  const invalid = [
    {clientInfo: null},
    {clientInfo: []},
    {clientInfo: {name: 'client'}},
    {clientInfo: {name: 1, version: '1'}},
    {clientInfo: {name: 'client', version: true}},
    {clientInfo: {name: 'client', version: '1', title: null}},
    {capabilities: null},
    {capabilities: []},
  ];
  const replies = exchange(
    invalid.map((params, id) =>
      rpc(id, 'initialize', {protocolVersion: '2025-06-18', ...params}),
    ),
  );
  assert.equal(replies.length, invalid.length);
  for (const [id, line] of replies.entries()) {
    const reply = JSON.parse(line);
    assert.equal(reply.id, id);
    assert.equal(reply.error.code, -32602);
  }
});

test('negotiate a supported version for full and minimal clients', () => {
  const client = {
    clientInfo: {name: 'client', version: '1'},
    capabilities: {roots: {listChanged: true}},
  };
  const replies = exchange([
    rpc(1, 'initialize', {...client, protocolVersion: '2099-12-31'}),
    rpc(2, 'initialize', {...client, protocolVersion: '2025-06-18'}),
    rpc(3, 'initialize', {protocolVersion: '2025-06-18'}),
    rpc(4, 'initialize', {}),
  ]);
  assert.equal(replies.length, 4);
  for (const line of replies) {
    assert.equal(JSON.parse(line).result.protocolVersion, '2025-06-18');
  }
});

test('validate progress tokens before file tools can write', () => {
  const cwd = tempDir('qaf-progress-');
  const out = 'generated/cases.json';
  const invalid = [[], {}, null, true, 1.5];
  const replies = exchange([
    ...invalid.map((progressToken, id) =>
      rpc(id, 'tools/call', {
        name: 'ep',
        arguments: {cwd, name: 'color', values: 'blue', out},
        _meta: {progressToken},
      }),
    ),
    rpc(5, 'ping', {_meta: {progressToken: 0}}),
    rpc(6, 'ping', {_meta: {progressToken: 'token', extra: {}}}),
  ]).map(line => JSON.parse(line));
  assert.equal(existsSync(join(cwd, out)), false);
  assert.equal(replies.length, invalid.length + 2);
  for (const [id, reply] of replies.slice(0, invalid.length).entries()) {
    assert.equal(reply.id, id);
    assert.equal(reply.error.code, -32602);
  }
  assert.deepEqual(replies.slice(-2), [
    {jsonrpc: '2.0', id: 5, result: {}},
    {jsonrpc: '2.0', id: 6, result: {}},
  ]);
});

test('notifications and malformed requests cannot run file tools', () => {
  const cwd = tempDir('qaf-notify-');
  const spec = resolve('fixtures/price-calculation.spec.json');
  const out = 'generated/cases.json';
  const params = {name: 'pairwise', arguments: {cwd, spec, out}};
  const call = {jsonrpc: '2.0', method: 'tools/call', params};
  const replies = exchange([
    JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
    JSON.stringify(call),
    JSON.stringify({...call, jsonrpc: '1.0', id: 1}),
    rpc(2, 'tools/call', {...params, _meta: {progressToken: 'write'}}),
  ]).map(line => JSON.parse(line));
  assert.equal(replies.length, 2);
  assert.equal(replies[0].error.code, -32600);
  // The valid call can write the same path only if it is still unused.
  assert.equal(replies[1].id, 2);
  assert.equal(replies[1].result.isError, false);
  assert.ok(existsSync(join(cwd, out)));
});
