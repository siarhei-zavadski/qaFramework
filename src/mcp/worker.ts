/** @fileoverview Dispatch validated tools and run bounded CLI and inline workers. */

import {spawnSync} from 'node:child_process';
import {existsSync, realpathSync} from 'node:fs';
import {isAbsolute, resolve} from 'node:path';
import {workflowGuide} from '../guide.ts';
import {Reviews} from '../qa/review.ts';
import {isRecord, isValue} from '../model/values.ts';
import {SRC, preparePaths} from './paths.ts';
import {MAX_RESPONSE_CHARS, TIMEOUT_MS, TOOLS} from './tools.ts';

interface ToolResult {
  content: Array<{type: 'text'; text: string}>;
  isError: boolean;
}

// Output over MAX_BUFFER_BYTES still fails with ENOBUFS. spawnSync blocks the
// server, so a stuck CLI is killed after TIMEOUT_MS. stdout and stderr each
// stop at MAX_RESPONSE_CHARS to keep an agent's context small; `out` writes
// the full JSON to a file.
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

function textResult(text: string, isError: boolean): ToolResult {
  return {content: [{type: 'text', text}], isError};
}

/** Check file tool inputs before path resolution or CLI argument conversion. */
function flagError(flags: Record<string, unknown>): string {
  for (const [flag, value] of Object.entries(flags)) {
    if (flag === 'debug') {
      if (typeof value !== 'boolean') return 'debug must be a boolean';
    } else if (typeof value !== 'string' && !Number.isFinite(value)) {
      return `${flag} must be a string or number`;
    } else if (typeof value === 'string' && value.includes('\0')) {
      return `${flag} must not contain NUL`;
    }
  }
  return '';
}

/** `--flag=value` keeps a value that starts with `--` from becoming a flag. */
function toArgv(flags: Record<string, unknown>): string[] {
  return Object.entries(flags).flatMap(([flag, value]) => {
    if (value === false) return [];
    if (value === true) return [`--${flag}`];
    return [`--${flag}=${String(value)}`];
  });
}

/** Only file tools append the marker outside each stream's payload budget. */
function truncate(text: string, stream?: 'stdout' | 'stderr'): string {
  if (text.length <= MAX_RESPONSE_CHARS) return text;
  const marker = '\n... truncated';
  const limit = stream
    ? MAX_RESPONSE_CHARS
    : MAX_RESPONSE_CHARS - marker.length;
  const hint = stream === 'stdout' ? '; pass out to write a file' : '';
  // Leave the entire code point out if its surrogate pair crosses the limit.
  const end = (text.codePointAt(limit - 1) ?? 0) > 0xffff ? limit - 1 : limit;
  return text.slice(0, end) + marker + hint;
}

/** Pass only JSON to the check process. It can read the module directory. */
function checkInline(
  args: Record<string, unknown>,
  mode: 'mcp-plan' | 'mcp-check' | 'mcp-handoff',
  limit = MAX_RESPONSE_CHARS,
): ToolResult {
  if (mode !== 'mcp-plan' && !isRecord(args.spec)) {
    return textResult('error: spec must be an inline object', true);
  }
  if (
    args.actual !== undefined &&
    (!isRecord(args.actual) || !Object.values(args.actual).every(isValue))
  ) {
    return textResult('error: actual must map case IDs to JSON scalars', true);
  }
  // JSON.stringify would silently replace a nested overflow with null.
  let overflow = false;
  const input = JSON.stringify(args, (_key: string, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) overflow = true;
    return value;
  });
  if (overflow) return textResult('error: non-finite number in input', true);
  const child = spawnSync(
    process.execPath,
    [
      '--permission',
      `--allow-fs-read=${SRC}`,
      resolve(SRC, 'workflow.ts'),
      mode,
      String(limit),
    ],
    {
      cwd: SRC,
      input,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      timeout: TIMEOUT_MS,
    },
  );
  if (child.error) return textResult(`error: ${child.error.message}`, true);
  if (child.status !== 0) {
    return textResult(truncate(child.stderr) || 'error: check failed', true);
  }
  return textResult(child.stdout, false);
}

const sessions = new Reviews();

/** Never cut a token, an ID or a gap. Calculations already reserve header space. */
function boundedReview(reply: Record<string, unknown>) {
  const full = JSON.stringify(reply);
  if (full.length <= MAX_RESPONSE_CHARS) return full;
  const short = {...reply, truncated: true};
  const field = Array.isArray(reply.remaining) ? 'remaining' : 'result';
  const rows = reply[field];
  if (!Array.isArray(rows)) {
    // The remaining unbounded values are blocked and direct-check reasons.
    const omit = {reason: undefined, omittedReason: true};
    if (isRecord(rows))
      return JSON.stringify({...short, result: {...rows, ...omit}});
    return JSON.stringify({...short, ...omit});
  }
  const count = field === 'remaining' ? 'omittedRemaining' : 'omittedResult';
  const total = rows.length + Number(reply[count] ?? 0);
  const kept: string[] = [];
  const compact: Record<string, unknown> = {
    ...short,
    [field]: kept,
    [count]: total,
  };
  if (JSON.stringify(compact).length > MAX_RESPONSE_CHARS) {
    delete compact.revision;
    compact.omittedRevision = true;
  }
  let room = MAX_RESPONSE_CHARS - JSON.stringify(compact).length;
  for (const row of rows) {
    const cost = JSON.stringify(row).length + (kept.length ? 1 : 0);
    if (cost > room) continue;
    kept.push(row);
    room -= cost;
  }
  compact[count] = total - kept.length;
  return JSON.stringify(compact);
}

/** Isolate review calculations like standalone plan and handoff requests. */
export function reviewCalculation(request: Record<string, unknown>) {
  // Reserve space for the next instruction and the single-use token.
  const reply = checkInline(
    request,
    Object.hasOwn(request, 'spec') ? 'mcp-handoff' : 'mcp-plan',
    MAX_RESPONSE_CHARS - 1024,
  );
  const text = reply.content[0].text;
  if (reply.isError) throw new Error(text);
  const result: unknown = JSON.parse(text);
  if (!isRecord(result)) throw new Error('Invalid review calculation');
  // The host already has the source text, claims, spec and observations.
  const {snapshot, observations, ...evidence} = result;
  return evidence;
}

export function callTool(params: Record<string, unknown>): ToolResult {
  const tool = TOOLS.find(t => t.name === params.name);
  if (!tool) {
    const name = typeof params.name === 'string' ? params.name : '';
    return textResult(truncate(`error: unknown tool ${name}`), true);
  }
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!isRecord(args)) {
    return textResult('error: arguments must be an object', true);
  }
  const unknown = Object.keys(args).find(
    f => !Object.hasOwn(tool.inputSchema.properties, f),
  );
  if (unknown !== undefined) {
    return textResult(truncate(`error: unknown argument ${unknown}`), true);
  }
  if (tool.name === 'qa_workflow') {
    try {
      if (['step', 'token', 'data'].some(key => Object.hasOwn(args, key)))
        return textResult(
          boundedReview(sessions.submit(args, reviewCalculation)),
          false,
        );
      return textResult(
        truncate(workflowGuide(args.mode, args.section)),
        false,
      );
    } catch (e) {
      return textResult(
        truncate(`error: ${e instanceof Error ? e.message : String(e)}`),
        true,
      );
    }
  }
  if (tool.name === 'qa_handoff') return checkInline(args, 'mcp-handoff');
  if (tool.name === 'qa_check') return checkInline(args, 'mcp-check');
  if (tool.name === 'qa_plan') return checkInline(args, 'mcp-plan');
  const {cwd, ...flags} = args;
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || !existsSync(cwd)) {
    return textResult('error: cwd must be an existing absolute path', true);
  }
  const root = realpathSync(cwd);
  const error = flagError(flags) || preparePaths(flags, root);
  if (error) return textResult(`error: ${error}`, true);
  // ponytail: one node process per call (~50 ms) keeps the CLI's exit codes
  // and messages; import the modules directly if latency ever matters.
  const child = spawnSync(
    process.execPath,
    [resolve(SRC, `${tool.name}.ts`), ...toArgv(flags)],
    {
      cwd: root,
      env: {...process.env, QA_MCP_OUTPUT: '1'},
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      timeout: TIMEOUT_MS,
    },
  );
  if (child.error) return textResult(`error: ${child.error.message}`, true);
  const text = [
    truncate(child.stdout, 'stdout'),
    truncate(child.stderr, 'stderr'),
  ]
    .filter(Boolean)
    .join('\n');
  // Status 2 is private to the MCP worker. Report the public CLI exit code.
  if (flags.verify !== undefined && child.status === 2)
    return textResult(`uncovered (exit 1)\n${text}`, false);
  return textResult(text || 'done', child.status !== 0);
}
