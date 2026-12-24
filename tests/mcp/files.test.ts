/** @fileoverview File access, tool discovery and output limits. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {join, resolve} from 'node:path';
import {test} from 'node:test';
import {callTool} from '../../src/mcp/worker.ts';
import {readJson} from '../../src/spec.ts';
import {tempDir} from '../helpers.ts';
import {record} from '../plugin.ts';
import {rpc} from './rpc.ts';

// MCP server: lists the tools, runs the CLI in `cwd`, reports a bad `cwd` as
// a tool error; notifications get no response.
const pairwiseCall = (id: number, args: object) =>
  rpc(id, 'tools/call', {name: 'pairwise', arguments: args});
const mcpDir = tempDir('qaf-mcp-');
writeFileSync(join(mcpDir, 'empty-suite.json'), '[]');
writeFileSync(join(mcpDir, 'spec.json'), readFileSync('spec.example.json'));
mkdirSync(join(mcpDir, 'generated'));
const outside = tempDir('qaf-outside-');
let escape = 'generated/escape/cases.json';
try {
  symlinkSync(outside, join(mcpDir, 'generated', 'escape'), 'junction');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
  console.warn('Directory links unavailable. Checking traversal instead.');
  escape = 'generated/../cases.json';
}
const mcp = spawnSync(process.execPath, ['src/mcp.ts'], {
  encoding: 'utf8',
  input: [
    rpc(1, 'initialize', {protocolVersion: '2025-06-18'}),
    JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
    rpc(2, 'tools/list', {}),
    pairwiseCall(3, {cwd: process.cwd(), spec: 'spec.example.json'}),
    pairwiseCall(4, {spec: 'spec.example.json'}),
    pairwiseCall(5, {
      cwd: process.cwd(),
      name: 'body',
      type: 'string',
      min: 1,
      max: 1024 * 1024,
      debug: true,
    }),
    pairwiseCall(6, {
      cwd: process.cwd(),
      spec: 'spec.example.json',
      adapter: 'x.mjs',
    }),
    pairwiseCall(7, {
      cwd: mcpDir,
      spec: 'spec.json',
      verify: 'empty-suite.json',
    }),
    pairwiseCall(8, {
      cwd: process.cwd(),
      spec: 'spec.example.json',
      verify: 'spec.example.json',
    }),
    ...[
      {spec: 'spec.json', out: '/tmp/qaf-escape.json'},
      {spec: 'spec.json', out: '../escape.json'},
      {spec: 'spec.json', out: 'generated/cases.txt'},
      {spec: 'spec.json', out: escape},
      {spec: '/etc/hosts'},
      {spec: 'spec.json', verify: '../../etc/hosts'},
      {spec: 'spec.json', out: 'generated/cases.json'},
      {spec: resolve('fixtures/price-calculation.spec.json')},
    ].map((args, i) => pairwiseCall(9 + i, {cwd: mcpDir, ...args})),
  ].join('\n'),
});
const [
  init,
  list,
  call,
  noCwd,
  big,
  mcpAdapter,
  gaps,
  mcpBadSuite,
  ...confined
] = mcp.stdout
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
assert.equal(init.result.serverInfo.name, 'qa-framework');
assert.deepEqual(
  list.result.tools.map((t: {name: string}) => t.name),
  ['qa_handoff', 'bva', 'ep', 'pairwise', 'qa_workflow', 'qa_check', 'qa_plan'],
);
assert.equal(call.result.isError, false, call.result.content[0].text);
assert.match(call.result.content[0].text, /"cases"/);
assert.equal(noCwd.result.isError, true);
assert.equal(mcpAdapter.result.isError, true);
assert.match(mcpAdapter.result.content[0].text, /unknown argument adapter/);
// Coverage gaps from `verify` are a report, not an error; a bad suite still is.
assert.equal(gaps.result.isError, false);
assert.match(gaps.result.content[0].text, /^uncovered \(exit 1\)\n2-tuples/);
assert.equal(mcpBadSuite.result.isError, true);
assert.match(mcpBadSuite.result.content[0].text, /^error: /m);
// Prompt-injected arguments can't write outside <cwd>/generated or read
// outside cwd; the reference spec in fixtures/ stays readable.
const confinedText = confined.map(r => r.result.content[0].text);
assert.deepEqual(confinedText.slice(0, 6), [
  'error: out must be a .json file under generated/ in cwd',
  'error: out must be a .json file under generated/ in cwd',
  'error: out must be a .json file under generated/ in cwd',
  'error: out must be a .json file under generated/ in cwd',
  'error: spec must be inside cwd',
  'error: verify must be inside cwd',
]);
assert.equal(confined[6].result.isError, false, confinedText[6]);
assert.ok(existsSync(join(mcpDir, 'generated', 'cases.json')));
assert.equal(confined[7].result.isError, false, confinedText[7]);
assert.ok(!existsSync('/tmp/qaf-escape.json'));
assert.ok(!existsSync(join(outside, 'cases.json')));
// Cases on stdout and the debug report on stderr each pass spawnSync's default
// 1 MiB buffer; each is cut to 100k, only the stdout cut hints at `out`
// (which redirects stdout alone), and the two are joined by '\n'.
const bigText = big.result.content[0].text;
const cut = '\n... truncated';
const hint = '; pass out to write a file';
assert.equal(big.result.isError, false, bigText.slice(0, 200));
assert.match(bigText, /tuples covered/);
assert.equal(bigText.indexOf(`${cut}${hint}\n`), 100_000);
assert.ok(bigText.endsWith(cut), bigText.slice(-80));
assert.equal(bigText.length, 2 * (100_000 + cut.length) + hint.length + 1);
const claudePlugin = record(readJson('.claude-plugin/plugin.json'));
assert.equal(init.result.serverInfo.version, claudePlugin.version);

test('verification reports gaps even when a field name looks like an error', () => {
  const reply = callTool({
    name: 'pairwise',
    arguments: {
      cwd: mcpDir,
      name: 'line\nerror: x',
      values: 'x,y',
      verify: 'empty-suite.json',
    },
  });
  const text = reply.content[0].text;
  assert.equal(reply.isError, false, text);
  assert.match(text, /^uncovered \(exit 1\)\n1-tuples covered: 0\/2/);
  assert.ok(text.includes('"line\\nerror: x"="x"'));
  // Rule outcomes are still rendered literally and must not affect status.
  writeFileSync(
    join(mcpDir, 'multiline.json'),
    JSON.stringify({
      fields: [{name: 'account', type: 'enum', values: ['A', 'B']}],
      rules: [{expected: 'outcome\nerror: retry'}],
    }),
  );
  const rule = callTool({
    name: 'pairwise',
    arguments: {
      cwd: mcpDir,
      spec: 'multiline.json',
      verify: 'empty-suite.json',
    },
  });
  assert.equal(rule.isError, false);
  assert.match(rule.content[0].text, /^error: retry/m);
  assert.match(rule.content[0].text, /rules covered: 0\/1/);
});

test('truncation keeps whole Unicode code points at both adjacent limits', () => {
  const lengths = [];
  for (const size of [99_900, 99_901]) {
    const values = ['a'.repeat(size) + '💿'.repeat(100)];
    const fields = [{name: 'letter', type: 'enum', values}];
    const spec = 'unicode.json';
    writeFileSync(join(mcpDir, spec), JSON.stringify({fields}));
    const reply = callTool({name: 'ep', arguments: {cwd: mcpDir, spec}});
    const text = reply.content[0].text;
    assert.equal(reply.isError, false, text.slice(0, 100));
    assert.ok(text.isWellFormed());
    assert.ok(text.endsWith(`💿${cut}${hint}`));
    lengths.push(text.indexOf(cut));
  }
  assert.deepEqual(
    lengths.sort((a, b) => a - b),
    [99_999, 100_000],
  );
});

test('file tools reject NUL in command arguments as a tool error', () => {
  for (const flag of ['values', 'spec', 'out']) {
    const reply = callTool({
      name: 'ep',
      arguments: {cwd: mcpDir, [flag]: 'one\0two'},
    });
    assert.ok(reply.isError);
    assert.equal(reply.content[0].text, `error: ${flag} must not contain NUL`);
  }
});

test('file tools allow names starting with two dots but reject parent paths', () => {
  const spec = '..spec.json';
  writeFileSync(join(mcpDir, spec), readFileSync('spec.example.json'));
  const reply = callTool({name: 'ep', arguments: {cwd: mcpDir, spec}});
  assert.equal(reply.isError, false, reply.content[0].text);
  for (const path of ['..', '../..spec.json']) {
    const error = callTool({name: 'ep', arguments: {cwd: mcpDir, spec: path}});
    assert.ok(error.isError);
    assert.equal(error.content[0].text, 'error: spec must be inside cwd');
  }
});

test('the CLI reads the normalized path checked by MCP', t => {
  const nested = join(outside, 'nested');
  mkdirSync(nested);
  writeFileSync(join(outside, 'spec.json'), 'invalid');
  try {
    symlinkSync(nested, join(mcpDir, 'linked'), 'junction');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    return t.skip('Directory links unavailable');
  }
  const reply = callTool({
    name: 'ep',
    arguments: {cwd: mcpDir, spec: 'linked/../spec.json'},
  });
  assert.equal(reply.isError, false, reply.content[0].text);
});

test('file tools reject invalid flag types before converting them to CLI arguments', () => {
  const field = {cwd: mcpDir, name: 'score'};
  for (const values of [{}, null, false, true]) {
    const reply = callTool({name: 'ep', arguments: {...field, values}});
    assert.ok(reply.isError);
    assert.match(reply.content[0].text, /values must be a string or number/);
  }
  const bounds = callTool({
    name: 'bva',
    arguments: {...field, min: [0], max: 2},
  });
  assert.ok(bounds.isError);
  assert.match(bounds.content[0].text, /min must be a string or number/);
  for (const debug of ['false', 0, null, [], {}]) {
    const reply = callTool({
      name: 'pairwise',
      arguments: {cwd: mcpDir, spec: 'spec.json', debug},
    });
    assert.ok(reply.isError);
    assert.match(reply.content[0].text, /debug must be a boolean/);
  }
});

test('file tools reject invalid paths before string conversion or writing', () => {
  const out = 'generated/invalid.json';
  const reply = callTool({
    name: 'pairwise',
    arguments: {cwd: mcpDir, spec: ['spec.json'], out},
  });
  assert.ok(reply.isError);
  assert.match(reply.content[0].text, /spec must be a string or number/);
  assert.ok(!existsSync(join(mcpDir, out)));
});

test('pairwise keeps a zero bound and disables the debug report for false', () => {
  const reply = callTool({
    name: 'pairwise',
    arguments: {cwd: mcpDir, name: 'score', min: 0, max: 2, debug: false},
  });
  const text = reply.content[0].text;
  assert.equal(reply.isError, false, text);
  assert.match(text, /"score": 0/);
  assert.doesNotMatch(text, /tuples covered/);
});
