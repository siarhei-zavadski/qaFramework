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
} from '../../installer/setup.mjs';
import {tempDir} from '../helpers.ts';

const installer = resolve(
  import.meta.dirname,
  '../../installer/qa-framework.mjs',
);

function mockHosts(t: TestContext) {
  const home = tempDir('qaf-doctor-');
  const output: string[] = [];
  t.mock.method(console, 'log', (line: string) => output.push(line));
  t.mock.method(os, 'homedir', () => home);
  const calls: string[][] = [];
  const spawn = t.mock.method(
    childProcess,
    'spawnSync',
    (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      if (cmd === 'claude' && args[0] === '-p')
        return {status: 0, stdout: '0.01,999.99,1000', stderr: ''};
      return {status: 1, stdout: '', stderr: 'mocked'};
    },
  );
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  assert.equal(spawnSync, spawn);
  return {calls, output};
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

test('only a live, supported doctor smoke check dispatches a prompt', t => {
  const {calls, output} = mockHosts(t);
  const options = parseArgs(['doctor', '--claude', '--smoke']);
  const env = detect(options);
  env.claude.version = '2.1.317';
  env.claude.plugins.push({
    id: PLUGIN_ID,
    scope: 'user',
    enabled: true,
    installPath: env.root,
    readFromFolder: undefined,
    projectPath: undefined,
  });
  env.cursor.home = true;
  env.cursor.mcpState = 'ours';
  env.cursor.mcpServer = {command: env.node, args: ['src/mcp.ts']};
  calls.length = 0;
  for (const smoke of [true, false]) {
    assert.ok(doctor({...options, cursor: true, dryRun: true, smoke}, env));
  }
  assert.equal(calls.length, 0);
  doctor(options, env);
  const prompts = calls.filter(
    ([cmd, arg]) => cmd === 'claude' && arg === '-p',
  );
  assert.equal(prompts.length, process.platform === 'win32' ? 0 : 1);
  if (process.platform !== 'win32')
    assert.match(output.join('\n'), /smoke: 0\.01,999\.99,1000/);
});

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
