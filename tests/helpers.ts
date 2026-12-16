/** @fileoverview Common CLI calls and independent design checks. */

import {spawnSync} from 'node:child_process';
import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {analyzeBoundaries} from '../src/bva.ts';
import {analyzePartitions} from '../src/ep.ts';
import {merge} from '../src/pairwise.ts';
import {parseSpec, readJson, type Spec} from '../src/spec.ts';
import {after} from 'node:test';

export function load(file: string): Spec {
  return parseSpec(readJson(file));
}

export function valuesOf(spec: Spec) {
  return merge([analyzePartitions(spec), analyzeBoundaries(spec)]);
}

export function cli(script: string, ...args: string[]) {
  return spawnSync(process.execPath, [`src/${script}.ts`, ...args], {
    encoding: 'utf8',
  });
}

export function tempDir(prefix: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}
