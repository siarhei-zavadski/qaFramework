/** @fileoverview Plugin manifests, package and startup. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {readJson} from '../../src/spec.ts';
import {VERSION} from '../../src/version.ts';
import {handshake} from '../../installer/setup.mjs';
import {record, pkg, entry, agentFiles} from '../plugin.ts';

// Plugin manifests: Claude Code and Cursor ship the same skills, agents and
// version; Claude Code needs every agent listed by file.
const claudePlugin = record(readJson('.claude-plugin/plugin.json'));
const cursorPlugin = record(readJson('.cursor-plugin/plugin.json'));
const marketplace = record(readJson('.claude-plugin/marketplace.json'));
for (const key of ['name', 'description', 'version', 'repository']) {
  assert.equal(claudePlugin[key], cursorPlugin[key], key);
}
assert.equal(claudePlugin.homepage, cursorPlugin.homepage);
// The marketplace has its own name; its single entry is the plugin, and the
// version lives only in the plugin manifests (Claude Code warns otherwise).
assert.equal(marketplace.name, 'siarhei-zavadski');
assert.equal(marketplace.description, claudePlugin.description);
assert.ok(Array.isArray(marketplace.plugins));
assert.equal(marketplace.plugins.length, 1);
const listing = record(marketplace.plugins[0]);
assert.equal(listing.name, claudePlugin.name);
assert.equal(listing.description, claudePlugin.description);
assert.equal(listing.source, './');
assert.ok(!Object.hasOwn(listing, 'version'));
assert.deepEqual(claudePlugin.agents, agentFiles);
for (const path of [claudePlugin.skills, ...agentFiles]) {
  assert.ok(typeof path === 'string' && path.startsWith('./'), String(path));
  assert.ok(existsSync(path), path);
}
const mcpServers = record(claudePlugin.mcpServers);
assert.deepEqual(record(mcpServers['qa-framework']).args, [
  '${CLAUDE_PLUGIN_ROOT}/src/mcp.ts',
]);
// Cursor reads its own manifest (component paths replace folder discovery)
// and the root mcp.json.
for (const path of [cursorPlugin.skills, cursorPlugin.agents]) {
  assert.ok(typeof path === 'string' && existsSync(path), String(path));
}
const cursorMcp = record(record(readJson('mcp.json')).mcpServers);
assert.deepEqual(record(cursorMcp['qa-framework']).args, [
  '${CURSOR_PLUGIN_ROOT}/src/mcp.ts',
]);

// Installer: package rules npx depends on, both manifests' MCP commands, and
// the step planner against fake machines.
assert.ok(!existsSync('bin'), 'a top-level bin/ goes on the Bash PATH');
assert.equal(pkg.version, claudePlugin.version);
assert.equal(pkg.version, VERSION);
const lock = record(readJson('package-lock.json'));
assert.equal(lock.version, pkg.version);
assert.equal(record(record(lock.packages)['']).version, pkg.version);
const scripts = record(pkg.scripts);
for (const hook of [
  'build',
  'prepare',
  'prepack',
  'preinstall',
  'install',
  'postinstall',
]) {
  assert.ok(!Object.hasOwn(scripts, hook), `package.json script ${hook}`);
}
assert.ok(!Object.hasOwn(pkg, 'dependencies'));
const entryText = readFileSync(entry, 'utf8');
assert.ok(entryText.startsWith('#!/usr/bin/env node\n'));
assert.doesNotMatch(entryText, /^import\b/m);
assert.match(entryText, /await import\('\.\/setup\.mjs'\)/);
const help = spawnSync(process.execPath, [entry, '--help'], {encoding: 'utf8'});
assert.equal(help.status, 0);
assert.match(help.stdout, /^Usage: npx github:siarhei-zavadski\/qaFramework/);
for (const harness of ['claude', 'cursor'] as const) {
  const shake = handshake(process.cwd(), harness);
  assert.ok(shake.ok, `${harness}: ${shake.message}`);
}
