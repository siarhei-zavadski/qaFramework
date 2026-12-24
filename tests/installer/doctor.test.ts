/** @fileoverview Diagnose Cursor configuration before any QA links exist. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {test} from 'node:test';
import {tempDir} from '../helpers.ts';

const installer = resolve(
  import.meta.dirname,
  '../../installer/qa-framework.mjs',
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
