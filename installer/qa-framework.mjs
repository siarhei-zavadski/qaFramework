#!/usr/bin/env node
/**
 * @fileoverview `npx` entry of qaFramework. It checks the Node
 * version before loading anything else, so an old Node gets a clear message:
 * a static import would be parsed and run before this check.
 */

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(
    `error: Node ${process.versions.node} found, qaFramework needs 22.18 or later`,
  );
  process.exit(1);
}

const args = process.argv.slice(2);
const {main} = [
  'mcp',
  'guide',
  'review',
  'check',
  'plan',
  'knowledge',
  'handoff',
].includes(args[0])
  ? await import('./portable.mjs')
  : await import('./setup.mjs');
await main(args);
