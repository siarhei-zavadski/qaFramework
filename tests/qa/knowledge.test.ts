/** @fileoverview Check inventory and compare real CLI and MCP responses. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs, {cpSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {knowledgeStats} from '../../src/knowledge.ts';
import {selectKnowledge} from '../../src/routing.ts';
import {batch} from '../../examples/knowledge-batch.ts';

test('batch keeps ambiguous and uncovered paths visible', () => {
  const index = [
    {root: 'lib', topic: 'cart', test: 'cart.test.ts'},
    {root: 'lib', topic: 'price', test: 'price.test.ts'},
    {root: 'lib', topic: 'common'},
  ];
  const files = [
    'lib/cart.ts',
    'lib/other.ts',
    'library/cart.ts',
    'lib/cart.ts',
  ];
  const doc = {id: 'x', topic: 'cart', kind: 'policy', text: 'Keep items.'};
  const result = batch({files, index, documents: [{...doc, status: 'active'}]});
  assert.deepEqual(
    result.routes.map(r => r.topics),
    [['cart', 'common'], ['cart', 'price', 'common'], []],
  );
  assert.deepEqual(result.documents, [doc]);
  assert.equal(result.missing.length, 5);
  assert.deepEqual(batch({files: ['unknown'], index, documents: []}).routes, [
    {file: 'unknown', topics: []},
  ]);
  assert.throws(() => batch({files: ['lib/../cart.ts'], index, documents: []}));
});

test('batch checks exact test paths and names before source hints', () => {
  const index = [
    {root: 'lib', topic: 'cart', test: 'lib/cart.test.ts'},
    {root: 'lib', topic: 'price', test: 'price.test.ts'},
    {root: 'lib', topic: 'other', test: 'lib/other/cart.test.ts'},
    {root: 'lib', topic: 'nested', test: 'cart.test.test.ts'},
    {root: 'lib', topic: 'common'},
  ];
  const files = ['lib/cart.test.ts', 'lib/price.test.ts', 'lib/cart.ts'];
  assert.deepEqual(batch({files, index, documents: []}).routes, [
    {file: 'lib/cart.test.ts', topics: ['cart', 'common']},
    {file: 'lib/price.test.ts', topics: ['price', 'common']},
    {file: 'lib/cart.ts', topics: ['cart', 'other', 'nested', 'common']},
  ]);
});

test('batch requires repository-relative paths for supplied test hints', () => {
  for (const hint of [
    '',
    '/cart.test.ts',
    '../cart.test.ts',
    'lib\\cart.test.ts',
  ]) {
    const index = [{root: 'lib', topic: 'cart', test: hint}];
    assert.throws(
      () => batch({files: ['lib/cart.ts'], index, documents: []}),
      /repository-relative paths/,
    );
  }
});

test('knowledge select filters exact active pairs and preserves gaps', () => {
  const pair = {topic: 'cart', kind: 'policy'};
  const gap = {topic: 'Cart', kind: 'limits'};
  const doc = {id: 'a', ...pair, status: 'active', text: 'one'};
  const input = {
    requests: [pair, gap, pair, gap],
    documents: [
      doc,
      {...doc, id: 'b', ...gap, status: 'retired'},
      {...doc, id: 'c', topic: 'Cart'},
      {...doc, id: 'd', kind: 'limits'},
      {...doc, id: 'e', text: 'two', private: true},
    ],
  };
  const result = cli(['knowledge', 'select'], JSON.stringify(input));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    documents: [
      {id: 'a', ...pair, text: 'one'},
      {id: 'e', ...pair, text: 'two'},
    ],
    missing: [gap],
  });
  assert.deepEqual(selectKnowledge({...input, documents: []}), {
    documents: [],
    missing: [pair, gap],
  });
  for (const invalid of [
    null,
    {...input, requests: []},
    {...input, requests: [null]},
    {...input, requests: [{...pair, topic: ' '}]},
    ...[
      [doc, doc],
      [null],
      [{...doc, status: 'unknown'}],
      [{...doc, text: ''}],
    ].map(documents => ({...input, documents})),
  ])
    assert.throws(() => selectKnowledge(invalid));
  assert.notEqual(
    cli(['knowledge', 'select', 'extra'], JSON.stringify(input)).status,
    0,
  );
});

const root = resolve(import.meta.dirname, '../..');

function cli(args: string[], input = '', cwd = root) {
  return spawnSync(
    process.execPath,
    [resolve(root, 'installer/qa-framework.mjs'), ...args],
    {
      cwd,
      encoding: 'utf8',
      input,
    },
  );
}

test('knowledge stats counts every source once', () => {
  const result = cli(['knowledge', 'stats']);
  assert.equal(result.status, 0, result.stderr);
  const stats = knowledgeStats();
  assert.deepEqual(JSON.parse(result.stdout), stats);
  assert.deepEqual(stats.defaults, {cli: 'auto', mcp: 'auto'});
  assert.deepEqual(
    stats.modes.map(row => row.mode),
    ['auto', 'design', 'repo', 'change'],
  );
  const {files, count, total} = stats.inventory;
  assert.equal(count, 16);
  assert.equal(new Set(files.map(file => file.path)).size, count);
  const bytes = files.map(file => readFileSync(resolve(root, file.path)));
  assert.equal(total.utf8Bytes, Buffer.concat(bytes).length);
  assert.equal(stats.sections.length, 14);
  assert.notEqual(cli(['knowledge', 'stats', 'extra']).status, 0);
});

test('knowledge stats reads each inventory path once per call', t => {
  const read = t.mock.method(fs, 'readFileSync');
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  for (let run = 0; run < 2; run++) {
    const {files} = knowledgeStats().inventory;
    const expected = files.map(file => resolve(root, file.path));
    const paths = read.mock.calls.map(call => String(call.arguments[0]));
    assert.deepEqual(paths.sort(), expected.sort());
    read.mock.resetCalls();
  }
});

test('retired guides are unavailable through the CLI and MCP', () => {
  for (const args of [
    ['brief'],
    ['section', 'brief'],
    ['sections', 'requirements', 'brief'],
  ]) {
    const reply = cli(['guide', ...args]);
    assert.equal(reply.status, 1);
    assert.equal(reply.stdout, '');
    assert.match(reply.stderr, /error: (mode|section):/);
  }
  assert.doesNotMatch(cli(['--help']).stdout, /brief/i);
  const calls = [
    {method: 'prompts/list'},
    {method: 'tools/list'},
    {method: 'prompts/get', params: {name: 'qa', arguments: {mode: 'brief'}}},
    ...[{mode: 'brief'}, {section: 'brief'}].map(args => ({
      method: 'tools/call',
      params: {name: 'qa_workflow', arguments: args},
    })),
  ];
  const input = calls
    .map((item, id) => JSON.stringify({id, jsonrpc: '2.0', ...item}))
    .join('\n');
  const server = cli(['mcp'], input + '\n');
  assert.equal(server.status, 0, server.stderr);
  const replies = server.stdout
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  assert.equal(replies.length, calls.length);
  for (const reply of replies) {
    if (reply.id < 2)
      assert.doesNotMatch(JSON.stringify(reply.result), /brief/i);
    else if (reply.id === 2) assert.equal(reply.error.code, -32602);
    else assert.equal(reply.result.isError, true);
  }
});

test('match MCP responses by id and compare every guide with CLI', () => {
  const stats = knowledgeStats();
  const rows = [...stats.modes, ...stats.sections];
  const call = (name: string, args: object) => ({
    method: 'tools/call',
    params: {name, arguments: args},
  });
  const calls = [
    {method: 'initialize'},
    {method: 'tools/list'},
    {method: 'prompts/list'},
    {method: 'prompts/get', params: {name: 'qa'}},
    call('qa_workflow', {}),
    ...rows.map(({mode, section}) => call('qa_workflow', {mode, section})),
    ...['bva', 'ep', 'pairwise'].map(name =>
      call(name, {cwd: root, spec: 'fixtures/price-calculation.spec.json'}),
    ),
    call('qa_check', {
      spec: JSON.parse(
        readFileSync(
          resolve(root, 'fixtures/price-calculation.spec.json'),
          'utf8',
        ),
      ),
    }),
    call('qa_plan', {
      revision: 'r1',
      claims: [
        {
          id: 'C1',
          statement: 'Check the price',
          source: 'fixture',
          confidence: 'confirmed',
          risk: 'low',
        },
      ],
    }),
  ];
  const input = calls
    .map((request, id) => JSON.stringify({jsonrpc: '2.0', id, ...request}))
    .join('\n');
  const server = cli(['mcp'], input + '\n');
  assert.equal(server.status, 0, server.stderr);
  const responses = server.stdout
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  assert.equal(responses.length, calls.length);
  function result(id: number) {
    const response = responses.find(item => item.id === id);
    assert.ok(response, String(id));
    assert.equal(response.error, undefined);
    return response.result;
  }
  assert.equal(result(0).serverInfo.name, 'qa-framework');
  assert.equal(result(1).tools.length, 7);
  assert.equal(
    Buffer.byteLength(JSON.stringify(result(1))),
    stats.discovery.toolsList.utf8Bytes,
  );
  assert.equal(
    Buffer.byteLength(JSON.stringify(result(2))),
    stats.discovery.promptsList.utf8Bytes,
  );
  assert.equal(result(3).messages[0].content.text, result(4).content[0].text);
  assert.deepEqual(result(4), result(5));
  assert.equal(cli(['guide']).stdout, cli(['guide', 'auto']).stdout);
  for (const [index, row] of rows.entries()) {
    const reply = result(index + 5);
    const args = row.section ? ['section', row.section] : [String(row.mode)];
    const guide = cli(['guide', ...args]);
    assert.equal(guide.status, 0, guide.stderr);
    assert.equal(guide.stdout, reply.content[0].text + '\n');
    assert.equal(Buffer.byteLength(guide.stdout), row.cli.stdout.utf8Bytes);
    assert.equal(
      Buffer.byteLength(JSON.stringify(reply)),
      row.mcp.result.utf8Bytes,
    );
  }
  for (let id = 5 + rows.length; id < calls.length; id++) {
    assert.equal(
      result(id).isError,
      false,
      result(id).content[0].text.slice(0, 300),
    );
  }
});

test('portable layout runs from another directory and reports errors', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'qa-stats-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const pkg = resolve(dir, 'node_modules/qa-framework');
  for (const path of [
    'installer',
    'src',
    '.cursor',
    'fixtures',
    'package.json',
  ]) {
    cpSync(resolve(root, path), resolve(pkg, path), {recursive: true});
  }
  const bin = resolve(pkg, 'installer/qa-framework.mjs');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [bin, ...args], {cwd: dir, encoding: 'utf8'});
  const report = run('knowledge', 'stats');
  assert.equal(report.status, 0, report.stderr);
  assert.deepEqual(
    JSON.parse(report.stdout).inventory,
    knowledgeStats().inventory,
  );
  const bad = run('knowledge', 'stats', 'unknown');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /error: use knowledge stats/);
  assert.equal(bad.stdout, '');
});

test('batch preserves first occurrence and never returns partial output', () => {
  const names = ['requirements', 'strategy', 'plan'];
  const expected = names.map(name => cli(['guide', 'section', name]).stdout);
  const batch = cli(['guide', 'sections', ...names, 'strategy']);
  assert.equal(batch.status, 0, batch.stderr);
  assert.equal(batch.stdout, expected.join(''));
  for (const args of [[], ['plan', '../invalid']]) {
    const bad = cli(['guide', 'sections', ...args]);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, '');
    assert.match(bad.stderr, /error:/);
  }
});
