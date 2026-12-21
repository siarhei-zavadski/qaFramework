/** @fileoverview Exercise the portable runtime as an installed package. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdirSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {hasRuntime} from '../../installer/portable.mjs';
import {handshake} from '../../installer/verify.mjs';
import {tempDir} from '../helpers.ts';
import {rpc} from '../mcp/rpc.ts';
import {entry, pkg} from '../plugin.ts';
import {inlineSpec} from '../requests.ts';

const root = tempDir('qaf-portable-');
const installed = join(root, 'node_modules', 'qa-framework');
const caller = join(root, 'caller');
mkdirSync(caller);
for (const path of [
  'installer',
  'src',
  '.cursor',
  'fixtures',
  'package.json',
]) {
  cpSync(path, join(installed, path), {recursive: true});
}
assert.ok(hasRuntime(installed));

// Also exercise the actual copy filter. A complete checkout can hide a missing file.
const requests = [
  rpc(1, 'tools/call', {
    name: 'qa_workflow',
    arguments: {section: 'requirements'},
  }),
  rpc(2, 'tools/call', {name: 'qa_check', arguments: {spec: inlineSpec}}),
  rpc(3, 'tools/call', {
    name: 'pairwise',
    arguments: {cwd: caller, name: 'plan', values: 'free,pro'},
  }),
  rpc(4, 'tools/call', {name: 'qa_workflow', arguments: {step: 'start'}}),
];
const child = spawnSync(process.execPath, [join(installed, entry), 'mcp'], {
  cwd: caller,
  encoding: 'utf8',
  input: requests.join('\n') + '\n',
});
assert.equal(child.status, 0, child.stderr);
const replies = child.stdout
  .trim()
  .split('\n')
  .map(line => JSON.parse(line).result);
assert.equal(replies.length, requests.length);
for (const reply of replies)
  assert.equal(reply.isError, false, reply.content[0].text);
assert.equal(JSON.parse(replies[1].content[0].text).summary.unobserved, 3);
assert.equal(JSON.parse(replies[3].content[0].text).next, 'sources');
assert.deepEqual(readdirSync(caller), []);

rmSync(join(installed, 'src', 'qa', 'audit.ts'));
assert.equal(hasRuntime(installed), false);

// A new package with every nested module missing is still incomplete.
const src = join(installed, 'src');
for (const file of readdirSync(src, {withFileTypes: true})) {
  if (file.isDirectory() || file.name === 'version.ts') {
    rmSync(join(src, file.name), {recursive: true});
  }
}
assert.equal(hasRuntime(installed), false);

// Both 0.5.4 layouts need a refresh before verifying the new workers.
const manifest = join(installed, 'package.json');
assert.equal(pkg.qaRuntimeLayout, 2);
writeFileSync(
  manifest,
  JSON.stringify({name: 'qa-framework', version: '0.5.4'}),
);
assert.ok(hasRuntime(installed));
for (const layout of [{}, {qaRuntimeLayout: 2}]) {
  writeFileSync(
    manifest,
    JSON.stringify({name: 'qa-framework', version: '0.5.4', ...layout}),
  );
  const result = handshake(installed, 'claude');
  assert.equal(result.ok, false);
  assert.match(result.message, /0\.5\.4.*refresh/i);
}
writeFileSync(
  manifest,
  JSON.stringify({name: 'qa-framework', version: '0.5.4'}),
);
mkdirSync(join(src, 'qa'));
assert.equal(hasRuntime(installed), false);
rmSync(join(src, 'qa'), {recursive: true});
rmSync(join(src, 'plan.ts'));
assert.equal(hasRuntime(installed), false);
