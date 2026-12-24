/** @fileoverview Test doctor previews, smoke prompts and Cursor diagnostics. */
import assert from 'node:assert/strict';
import childProcess, {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import os from 'node:os';
import {join, resolve} from 'node:path';
import {test, type TestContext} from 'node:test';
import {
  detect,
  doctor,
  main,
  parseArgs,
  PLUGIN_ID,
  probe,
  type ClaudePlugin,
} from '../../installer/setup.mjs';
import {TOOLS, verifyResult} from '../../installer/verify.mjs';
import {VERSION} from '../../src/version.ts';
import {tempDir} from '../helpers.ts';

const installer = resolve(
  import.meta.dirname,
  '../../installer/qa-framework.mjs',
);

const userPlugin: ClaudePlugin = {
  id: PLUGIN_ID,
  scope: 'user',
  enabled: true,
  installPath: resolve(import.meta.dirname, '../..'),
  readFromFolder: undefined,
  projectPath: undefined,
};

function workerReplies(snapshotId: string | undefined) {
  const content = (text: string) => ({content: [{type: 'text', text}]});
  return [
    {
      protocolVersion: '2025-06-18',
      capabilities: {tools: {}},
      serverInfo: {name: 'qa-framework', version: VERSION},
    },
    {tools: TOOLS.map(name => ({name}))},
    content('qa_check'),
    content(JSON.stringify({summary: {positive: 1, negative: 0}})),
    content(JSON.stringify({summary: {claims: 1}, verdict: 'unverified'})),
    content(
      JSON.stringify({
        generatorVersion: VERSION,
        snapshotId,
        summary: {positive: 1},
      }),
    ),
  ]
    .map((result, i) => JSON.stringify({jsonrpc: '2.0', id: i + 1, result}))
    .join('\n');
}

const smokeResult = {
  technique: 'bva',
  fields: {
    price: [
      {value: 0, valid: false},
      {value: 0.01, valid: true},
      {value: 999.99, valid: true},
      {value: 1000, valid: false},
    ],
  },
};

function mockHosts(t: TestContext) {
  const home = tempDir('qaf-doctor-');
  const output: string[] = [];
  t.mock.method(console, 'log', (line: string) => output.push(line));
  t.mock.method(os, 'homedir', () => home);
  const calls: string[][] = [];
  const host = {
    plugins: [userPlugin],
    worker: workerReplies('a1'.repeat(32)),
    smoke: JSON.stringify(smokeResult),
    smokeError: '',
  };
  const spawn = t.mock.method(
    childProcess,
    'spawnSync',
    (cmd: string, args: string[], options: {cwd: string}) => {
      calls.push([cmd, ...args]);
      const ok = (stdout: string) => ({status: 0, stdout, stderr: ''});
      if (cmd === 'node') return ok(host.worker);
      if (cmd === 'claude') {
        if (args[0] === '--version') return ok('2.1.317');
        if (args[1] === 'list') return ok(JSON.stringify(host.plugins));
        if (args[1] === 'marketplace') return ok('[]');
        if (args[1] === 'details') return ok('Skills (1) MCP servers (1)');
        if (args[0] === '-p') {
          assert.ok(args[1].includes('out=generated/smoke.json'));
          if (!host.smoke)
            return ok('No tool available for 0.01 to 999.99 or 1000');
          mkdirSync(join(options.cwd, 'generated'));
          writeFileSync(
            join(options.cwd, 'generated', 'smoke.json'),
            host.smoke,
          );
          if (host.smokeError)
            return {status: 1, stdout: '', stderr: host.smokeError};
          return ok('done');
        }
      }
      return {status: 1, stdout: '', stderr: 'mocked'};
    },
  );
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  assert.equal(spawnSync, spawn);
  return {calls, output, host};
}

test('doctor previews only selected hosts before any detection', async t => {
  const {calls, output} = mockHosts(t);
  await main(['doctor', '--dry-run', '--smoke']);
  assert.match(output.join('\n'), /Dry run.*Claude Code.*smoke.*Cursor/s);
  output.length = 0;
  await main(['doctor', '--cursor', '--dry-run', '--smoke']);
  assert.match(output.join('\n'), /Cursor/);
  assert.doesNotMatch(output.join('\n'), /Claude Code|smoke/);
  output.length = 0;
  await main(['doctor', '--claude', '--dry-run']);
  assert.match(output.join('\n'), /Claude Code/);
  assert.doesNotMatch(output.join('\n'), /Cursor|smoke/);
  output.length = 0;
  await main(['doctor', '--claude', '--cursor', '--cli-only', '--dry-run']);
  assert.match(output.join('\n'), /Claude Code CLI-only.*Cursor CLI-only/s);
  assert.doesNotMatch(output.join('\n'), /MCP|smoke/);
  assert.deepEqual(calls, []);
});

test('CLI-only doctor rejects incompatible options before any host calls', async t => {
  const {calls, output} = mockHosts(t);
  const errors: string[] = [];
  t.mock.method(console, 'error', (line: string) => errors.push(line));
  const saved = process.exitCode;
  t.after(() => {
    process.exitCode = saved;
  });
  const base = ['doctor', '--claude', '--cli-only'];
  for (const flags of [
    ['--smoke'],
    ['--scope', 'local'],
    ['--scope', 'project'],
    ['--source', 'siarhei-zavadski/qaFramework'],
    ['--cursor-mode', 'config'],
  ]) {
    for (const preview of [[], ['--dry-run']]) {
      process.exitCode = 0;
      await main([...base, ...flags, ...preview]);
      assert.equal(process.exitCode, 1, flags.join(' '));
      assert.match(errors.pop() ?? '', /CLI-only.*user scope/);
    }
  }
  assert.deepEqual(output, []);
  process.exitCode = 0;
  await main([...base, '--scope', 'user', '--dry-run']);
  assert.equal(process.exitCode, 0);
  assert.match(output.join('\n'), /Dry run.*CLI-only/s);
  assert.deepEqual(calls, []);
});

test('Claude verification requires a fresh, enabled install at the exact scope', t => {
  const {host, calls} = mockHosts(t);
  const env = detect(parseArgs(['install', '--claude']));
  const verify = (scope: string) =>
    verifyResult({kind: 'verify', harness: 'claude', scope}, env);
  assert.equal(verify('project').ok, false);
  host.plugins = [{...userPlugin, enabled: false}];
  assert.equal(verify('user').ok, false);
  host.plugins = [{...userPlugin, installPath: undefined}];
  assert.equal(verify('user').ok, false);
  assert.ok(!calls.some(([cmd]) => cmd === 'node'));
  host.plugins = [
    userPlugin,
    {...userPlugin, scope: 'project', readFromFolder: env.root},
  ];
  const verified = verify('project');
  assert.ok(verified.ok, verified.message);
  assert.match(verified.message, /project scope enabled.*MCP server answers/);
});

test('MCP probe requires a complete handoff snapshot digest', t => {
  const {host} = mockHosts(t);
  const server = {command: 'node', args: []};
  assert.ok(probe(server).ok);
  for (const id of [
    undefined,
    '',
    'bogus',
    'g'.repeat(64),
    '1'.repeat(63),
    'a'.repeat(65),
  ]) {
    host.worker = workerReplies(id);
    const result = probe(server);
    assert.equal(result.ok, false);
    assert.match(result.message, /qa_handoff response/);
  }
});

test('doctor checks an enabled worker once and sends at most one prompt', t => {
  const {calls, output, host} = mockHosts(t);
  host.plugins.push(userPlugin);
  const options = parseArgs(['doctor', '--claude', '--smoke']);
  const env = detect(options);
  env.cursor.home = true;
  env.cursor.mcpState = 'ours';
  env.cursor.mcpServer = {command: env.node, args: ['src/mcp.ts']};
  calls.length = 0;
  for (const smoke of [true, false]) {
    assert.ok(doctor({...options, cursor: true, dryRun: true, smoke}, env));
  }
  assert.equal(calls.length, 0);
  assert.ok(doctor(options, env), output.join('\n'));
  assert.equal(calls.filter(([cmd]) => cmd === 'node').length, 1);
  const prompts = calls.filter(
    ([cmd, arg]) => cmd === 'claude' && arg === '-p',
  );
  assert.equal(prompts.length, process.platform === 'win32' ? 0 : 1);
  if (process.platform !== 'win32')
    assert.match(output.join('\n'), /smoke: verified bva/);
});

test('doctor skips unavailable workers and honors the requested scope', t => {
  const {calls, output} = mockHosts(t);
  const options = parseArgs(['doctor', '--claude', '--smoke']);
  const env = detect(options);
  calls.length = 0;
  assert.ok(doctor({...options, scope: 'local', dryRun: true}, env));
  assert.match(output.join('\n'), /local scope.*smoke skipped/s);
  output.length = 0;
  assert.equal(doctor({...options, scope: 'local'}, env), false);
  assert.match(
    output.join('\n'),
    /not installed at local scope.*smoke skipped/s,
  );
  env.claude.plugins = [{...userPlugin, enabled: false}];
  output.length = 0;
  doctor(options, env);
  assert.match(
    output.join('\n'),
    /disabled, worker check skipped.*smoke skipped/s,
  );
  env.claude.plugins = [{...userPlugin, installPath: undefined}];
  output.length = 0;
  assert.equal(doctor(options, env), false);
  assert.match(output.join('\n'), /missing installation root.*skipped/);
  assert.equal(calls.length, 0);
  env.claude.plugins = [userPlugin, {...userPlugin, scope: 'local'}];
  output.length = 0;
  assert.ok(doctor({...options, scope: 'local'}, env));
  assert.match(output.join('\n'), /local scope, enabled.*smoke skipped/s);
  assert.doesNotMatch(output.join('\n'), /user scope, enabled/);
  assert.equal(calls.filter(([cmd]) => cmd === 'node').length, 1);
  assert.ok(!calls.some(([, arg]) => arg === '-p'));
});

test('doctor withholds smoke when the inventory or worker cannot be verified', t => {
  const {calls, host, output} = mockHosts(t);
  const options = parseArgs(['doctor', '--claude', '--smoke']);
  const env = detect(options);
  calls.length = 0;
  env.claude.pluginListFailed = true;
  assert.equal(doctor(options, env), false);
  assert.match(output.join('\n'), /Cannot verify the Claude Code plugin list/);
  assert.equal(calls.length, 0);
  env.claude.pluginListFailed = false;
  host.worker = workerReplies('');
  assert.equal(doctor(options, env), false);
  assert.match(output.join('\n'), /qa_handoff response.*smoke skipped/s);
  assert.ok(!calls.some(([, arg]) => arg === '-p'));
});

test(
  'smoke requires structured bva output, even when the reply contains the numbers',
  {
    skip:
      process.platform === 'win32' && 'Claude smoke is unavailable on Windows',
  },
  t => {
    const {host, output} = mockHosts(t);
    const options = parseArgs([
      'doctor',
      '--claude',
      '--scope',
      'user',
      '--smoke',
    ]);
    const env = detect(options);
    for (const smoke of [
      '',
      '{',
      JSON.stringify(smokeResult).replace('999.99', '99.99'),
    ]) {
      host.smoke = smoke;
      output.length = 0;
      assert.equal(doctor(options, env), false);
      assert.match(
        output.join('\n'),
        /smoke failed: missing or invalid bva output/,
      );
    }
    // A valid artifact cannot turn a failed host invocation into success.
    host.smoke = JSON.stringify(smokeResult);
    host.smokeError = 'host exited after writing';
    output.length = 0;
    assert.equal(doctor(options, env), false);
    assert.match(output.join('\n'), /smoke failed: host exited after writing/);
  },
);

function diagnose(config: string, ...args: string[]) {
  const home = tempDir('qaf-doctor-');
  const cursor = join(home, '.cursor');
  mkdirSync(cursor);
  if (args.includes('config'))
    mkdirSync(join(cursor, 'plugins', 'local', 'qa-framework'), {
      recursive: true,
    });
  const file = join(cursor, 'mcp.json');
  writeFileSync(file, config);
  const result = spawnSync(
    process.execPath,
    [installer, 'doctor', '--cursor', ...args],
    {
      cwd: home,
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        APPDATA: home,
        PATH: home,
      },
      timeout: 30000,
    },
  );
  assert.equal(readFileSync(file, 'utf8'), config);
  return result;
}

test('doctor reports malformed Cursor config even without QA links', () => {
  const result = diagnose('{"mcpServers":{');
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /mcp\.json is not valid JSON/);
  assert.doesNotMatch(result.stdout, /not installed|links to fix/);
});

test('config mode checks MCP even when an old plugin directory exists', () => {
  const result = diagnose('{', '--cursor-mode', 'config');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /mcp\.json is not valid JSON/);
});

test('doctor distinguishes malformed MCP entries from missing entries', () => {
  for (const [config, expected] of [
    ['[]', 'expected an object'],
    ['{"mcpServers":[]}', 'mcpServers must be an object'],
    ['{"mcpServers":{"qa-framework":null}}', 'qa-framework must be an object'],
  ]) {
    const result = diagnose(config);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(expected), result.stdout);
  }
});

test('doctor skips unrelated Cursor servers', () => {
  const result = diagnose('{"mcpServers":{"other":{"command":"node"}},}');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Cursor: not installed/);
});

test('plugin-only checks do not require a valid Cursor user config', () => {
  const result = diagnose('{', '--cursor-mode', 'plugin');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Cursor: not installed/);
});
