/** @fileoverview Read the package and plugin files. */

import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {isRecord, readJson} from '../src/spec.ts';

export const record = (x: unknown): Record<string, unknown> => {
  assert.ok(isRecord(x), JSON.stringify(x));
  return x;
};

export const pkg = record(readJson('package.json'));
export const entry = String(record(pkg.bin)['qa-framework']);
export const agentFiles = readdirSync('.cursor/agents')
  .filter(file => file.endsWith('.md'))
  .sort()
  .map(file => `./.cursor/agents/${file}`);
export const qaRoot = '.cursor/skills/qa';
export const refFiles = readdirSync(`${qaRoot}/references`).filter(name =>
  name.endsWith('.md'),
);
