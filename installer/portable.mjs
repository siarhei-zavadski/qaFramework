/**
 * @fileoverview Run the portable commands in the caller's working directory.
 * Node cannot strip TypeScript under node_modules, so npx needs a private
 * copy of the runtime for the lifetime of the child process.
 */

import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cpSync, lstatSync, mkdtempSync, rmSync} from 'node:fs';
import {constants, tmpdir} from 'node:os';
import {join, relative, resolve, sep} from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const RUNTIME = [
  'package.json',
  'src/bva.ts',
  'src/cli/adapter.ts',
  'src/cli/io.ts',
  'src/cli/pairwise.ts',
  'src/design/bva.ts',
  'src/design/ep.ts',
  'src/design/generate.ts',
  'src/design/inputs.ts',
  'src/design/rules.ts',
  'src/design/tuples.ts',
  'src/ep.ts',
  'src/formula.ts',
  'src/guide.ts',
  'src/mcp.ts',
  'src/mcp/paths.ts',
  'src/mcp/report.ts',
  'src/mcp/tools.ts',
  'src/mcp/worker.ts',
  'src/model/formula.ts',
  'src/model/spec.ts',
  'src/model/values.ts',
  'src/pairwise.ts',
  'src/plan.ts',
  'src/qa/audit.ts',
  'src/qa/compare.ts',
  'src/qa/coverage.ts',
  'src/qa/plan.ts',
  'src/rules.ts',
  'src/spec.ts',
  'src/tuples.ts',
  'src/version.ts',
  'src/workflow.ts',
  '.cursor/skills/qa/SKILL.md',
  '.cursor/skills/qa/references/sources.md',
  '.cursor/skills/qa/references/plan.md',
  '.cursor/skills/qa/references/brief.md',
  '.cursor/skills/qa/references/requirements.md',
  '.cursor/skills/qa/references/strategy.md',
  '.cursor/skills/qa/references/design.md',
  '.cursor/skills/qa/references/fields.md',
  '.cursor/skills/qa/references/outcomes.md',
  '.cursor/skills/qa/references/relations.md',
  '.cursor/skills/qa/references/checks.md',
  '.cursor/skills/qa/references/repo.md',
  '.cursor/skills/qa/references/change.md',
  '.cursor/agents/change-judge.md',
  '.cursor/agents/test-case-designer.md',
  '.cursor/agents/test-spec-reviewer.md',
  'fixtures/circuit-breaker.spec.json',
  'fixtures/config-testing.diffpair.json',
  'fixtures/config-testing.reference.json',
  'fixtures/config-testing.spec.json',
  'fixtures/price-calculation.spec.json',
  'fixtures/usage-limit.spec.json',
];

/** Use the same inventory for migration and for the npx runtime. @param {string} root */
export function hasRuntime(root) {
  try {
    return RUNTIME.every(file => {
      const info = lstatSync(join(root, file));
      return info.isFile() && info.size > 0;
    });
  } catch {
    return false;
  }
}

/** @param {string} source */
function runtimeFile(source) {
  const path = relative(ROOT, source).split(sep).join('/');
  if (!path) return true;
  const info = lstatSync(source);
  if (info.isDirectory()) {
    return RUNTIME.some(file => file.startsWith(`${path}/`));
  }
  return info.isFile() && RUNTIME.includes(path);
}

/** Run one portable command with inherited streams. @param {string[]} args */
export async function main(args) {
  let temp;
  try {
    const server = args[0] === 'mcp';
    if (server && args.length > 1) throw new Error('mcp takes no arguments');
    let root = ROOT;
    if (ROOT.toLowerCase().split(sep).includes('node_modules')) {
      temp = mkdtempSync(join(tmpdir(), 'qa-framework-'));
      root = join(temp, 'runtime');
      cpSync(ROOT, root, {recursive: true, filter: runtimeFile});
    }
    const entry = join(root, 'src', server ? 'mcp.ts' : 'workflow.ts');
    const child = spawn(process.execPath, server ? [entry] : [entry, ...args], {
      stdio: 'inherit',
    });
    /** @param {NodeJS.Signals} signal */
    const forward = signal => child.kill(signal);
    process.on('SIGINT', forward);
    process.on('SIGTERM', forward);
    try {
      await once(child, 'close');
      process.exitCode = child.signalCode
        ? 128 + constants.signals[child.signalCode]
        : (child.exitCode ?? 1);
    } finally {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
    }
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  } finally {
    if (temp) rmSync(temp, {recursive: true, force: true});
  }
}
