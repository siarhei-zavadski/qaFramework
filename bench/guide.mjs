/** @fileoverview Measure local guide latency. No model or network required. */
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';

const bin = resolve(import.meta.dirname, '../installer/qa-framework.mjs');
const count = Number(process.argv[2] ?? 20);
assert.ok(Number.isSafeInteger(count) && count > 0);
const modes = ['auto', 'brief', 'design', 'repo', 'change'];
const samples = [];
function start(...args) {
  const child = spawn(process.execPath, [bin, ...args], {
    stdio: ['pipe', 'pipe', 'inherit'], timeout: 120000,
  });
  const closed = once(child, 'close');
  const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
  let id = 0;
  async function send(method, params) {
    id++;
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
    const line = await lines.next();
    assert.ok(!line.done);
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    assert.ok(!reply.error && !reply.result.isError);
    return reply.result;
  }
  async function close() {
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  }
  async function init() {
    await send('initialize', {protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: {name: 'bench', version: '1'}});
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  }
  async function read(mode) {
    if (args[0] === 'mcp') {
      const result = await send('tools/call', {name: 'qa_workflow', arguments: {mode}});
      return result.content[0].text;
    }
    const parts = [];
    for await (const line of lines) parts.push(line);
    return parts.join('\n');
  }
  return {init, read, close};
}
for (const mode of modes) {
  const warm = start('mcp');
  try {
    await warm.init();
    const expected = await warm.read(mode);
    for (let i = 0; i < count; i++) {
      const paths = ['cliNew', 'mcpNew', 'mcpReuse'];
      if (i % 2) paths.reverse();
      for (const path of paths) {
        const before = performance.now();
        let server = warm;
        if (path === 'cliNew') server = start('guide', mode);
        if (path === 'mcpNew') server = start('mcp');
        try {
          if (path === 'mcpNew') await server.init();
          const text = await server.read(mode);
          const ms = performance.now() - before;
          assert.equal(text, expected);
          samples.push({mode, path, ms});
        } finally {
          if (server !== warm) await server.close();
        }
      }
    }
  } finally {
    await warm.close();
  }
}
const summary = [];
for (const mode of modes) {
  for (const path of ['cliNew', 'mcpNew', 'mcpReuse']) {
    const times = samples.filter(s => s.mode === mode && s.path === path)
      .map(s => s.ms).sort((a, b) => a - b);
    const percentile = p => Number(times[Math.ceil(count * p) - 1].toFixed(2));
    summary.push({mode, path, p50: percentile(0.5), p95: percentile(0.95)});
  }
}
console.log(JSON.stringify({node: process.version, os: process.platform, count,
  units: 'ms, new process includes startup, MCP init without discovery, CLI through stdout EOF, existing MCP through reply',
  summary, samples}, null, 2));
