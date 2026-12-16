/**
 * @fileoverview MCP server (stdio, newline-delimited JSON-RPC 2.0) that runs
 * the technique CLIs, so agents in other projects can use them without a
 * checkout of this repo. The QA prompt and inline tools need no workspace.
 */

import {spawnSync} from 'node:child_process';
import {existsSync, lstatSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {sectionNames, workflowGuide} from './guide.ts';
import {inputOptions} from './cli/io.ts';
import {isRecord, isValue} from './model/values.ts';

interface InputSchema {
  type: 'object';
  properties: Record<string, object>;
  required: string[];
  additionalProperties: false;
}

interface Tool {
  name: string;
  description: string;
  inputSchema: InputSchema;
}

interface ToolResult {
  content: Array<{type: 'text'; text: string}>;
  isError: boolean;
}

const REFERENCE_SPEC = resolve(
  import.meta.dirname,
  '../fixtures/price-calculation.spec.json',
);

// Output over MAX_BUFFER_BYTES still fails with ENOBUFS. spawnSync blocks the
// server, so a stuck CLI is killed after TIMEOUT_MS. stdout and stderr each
// stop at MAX_RESPONSE_CHARS to keep an agent's context small; `out` writes
// the full JSON to a file.
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = 120_000;
const MAX_RESPONSE_CHARS = 100_000;

const FLAGS: Record<string, string> = {
  spec: 'Spec file inside cwd, or the reference spec.',
  out: 'Output .json file under generated/ in cwd. Without it, the tool returns the JSON.',
  name: 'Single-field shorthand without a spec: the field name.',
  type: 'Single-field shorthand: number, string or enum.',
  min: 'Single-field shorthand: the minimum, or minLength for a string.',
  max: 'Single-field shorthand: the maximum, or maxLength for a string.',
  step: 'Single-field shorthand: the smallest increment.',
  values: 'Single-field shorthand: comma-separated valid values.',
  invalid: 'Single-field shorthand: comma-separated invalid values.',
  bva: 'Edited bva.json inside cwd. The tool uses it instead of the derived values.',
  ep: 'Edited ep.json inside cwd. The tool uses it instead of the derived values.',
  verify:
    'Suite file inside cwd. The tool audits it and does not generate cases.',
  strength: 'Combination strength t. It overrides the spec.',
  debug: 'Add the coverage report to the output.',
};

function schema(flags: string[]): InputSchema {
  const properties: Record<string, object> = {
    cwd: {
      type: 'string',
      description: 'Absolute workspace root. Relative paths start from it.',
    },
  };
  for (const flag of flags) {
    const type = flag === 'debug' ? 'boolean' : ['string', 'number'];
    properties[flag] = {type, description: FLAGS[flag]};
  }
  return {
    type: 'object',
    properties,
    required: ['cwd'],
    additionalProperties: false,
  };
}

const SPEC_FLAGS = Object.keys(inputOptions);
const QA_PROMPT = {
  name: 'qa',
  description:
    'Adapt QA to any requirement, artifact or behavior. The host reads sources and selects available tools.',
  arguments: [
    {
      name: 'requirement',
      description:
        'Task, link, tracker ID, text, export, repo or diff to review.',
    },
    {
      name: 'mode',
      description:
        'Omit to select steps from the request. Use brief without tools, or design, repo or change for a full guide.',
    },
  ],
};

// Plugin users never see AGENTS.md, so the tool descriptions carry the limits.
const LIMITS =
  ` The server stops a run after ${TIMEOUT_MS / 1000} s. stdout and stderr ` +
  `each stop at ${MAX_RESPONSE_CHARS.toLocaleString('en-US')} characters, so ` +
  'use `out` for large results.';

const TOOLS: Tool[] = [
  {
    name: 'bva',
    description:
      'Boundary value analysis: the 2 boundaries of each range partition. ' +
      'It has the same flags as `node src/bva.ts`.' +
      LIMITS,
    inputSchema: schema(SPEC_FLAGS),
  },
  {
    name: 'ep',
    description:
      'Equivalence partitioning: 1 representative value for each partition. ' +
      'It has the same flags as `node src/ep.ts`.' +
      LIMITS,
    inputSchema: schema(SPEC_FLAGS),
  },
  {
    name: 'pairwise',
    description:
      't-wise positive cases with rule outcomes, and 1 negative case for ' +
      'each invalid value. With `verify`, it audits a suite that exists. It ' +
      'has the same flags as `node src/pairwise.ts`. Reference spec: ' +
      `${REFERENCE_SPEC}.` +
      LIMITS +
      ' The limit is 1,000,000 tuples before exclusions. With ' +
      '`verify`, a suite with uncovered tuples is not an error, and the text ' +
      'starts with `uncovered (exit 1)`.',
    inputSchema: schema([
      ...SPEC_FLAGS,
      'bva',
      'ep',
      'verify',
      'strength',
      'debug',
    ]),
  },
  {
    name: 'qa_workflow',
    description:
      'Start QA with no arguments for any system or artifact. Interpret requirements, select techniques and tools, audit coverage and find gaps. Load one section at a time.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['auto', 'brief', 'design', 'repo', 'change'],
          default: 'auto',
          description:
            'Auto loads references on demand. Brief works without tools. Other modes return full guides.',
        },
        section: {
          type: 'string',
          enum: sectionNames,
          description: 'Read one reference. Omit mode when using section.',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'qa_check',
    description:
      'Generate cases and compare observed outputs, or audit existing test cases with verify. ' +
      'Read the findings first. No files or workspace are required. ' +
      `The limit is ${TIMEOUT_MS / 1000} s. If the report exceeds ${MAX_RESPONSE_CHARS} characters, the tool returns counts with bounded examples. Use CLI check for the full report.`,
    inputSchema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: 'The inline spec object with a fields array.',
          required: ['fields'],
          properties: {
            fields: {type: 'array', items: {type: 'object'}},
            rules: {type: 'array', items: {type: 'object'}},
            exclude: {type: 'array', items: {type: 'object'}},
            strength: {type: 'integer', minimum: 1},
          },
          additionalProperties: false,
        },
        verify: {
          type: 'array',
          description:
            'Audit mapped positive cases with original IDs and optional assertions. Omit actual. No cases are generated.',
          items: {
            type: 'object',
            required: ['id', 'input'],
            properties: {
              id: {type: 'string', minLength: 1},
              input: {
                type: 'object',
                additionalProperties: {
                  type: ['string', 'number', 'boolean', 'null'],
                },
              },
              expected: {type: ['string', 'number', 'boolean', 'null']},
            },
            additionalProperties: false,
          },
        },
        revision: {
          type: 'string',
          description:
            'Optional version of the system under test during generation and comparison.',
        },
        suiteId: {
          type: 'string',
          description:
            'Return the original suiteId when comparing observations. A changed spec or revision invalidates it.',
        },
        actual: {
          type: 'object',
          description:
            'Observed outputs by case ID, such as {"TC-001":"valid"}.',
          additionalProperties: {type: ['string', 'number', 'boolean', 'null']},
        },
      },
      required: ['spec'],
      additionalProperties: false,
    },
  },
  {
    name: 'qa_plan',
    description:
      'Rank claims by risk, match authorized host capabilities, track checks and challenge evidence. Read qa_workflow section plan for the format. No tool execution.',
    inputSchema: {
      type: 'object',
      properties: {
        revision: {type: 'string'},
        claims: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['id', 'source', 'statement', 'confidence', 'risk'],
            properties: {
              id: {type: 'string'},
              source: {type: 'string'},
              statement: {type: 'string'},
              confidence: {
                enum: ['confirmed', 'assumed', 'unknown', 'conflicting'],
              },
              risk: {enum: ['high', 'medium', 'low']},
              dependsOn: {type: 'array', items: {type: 'string'}},
              checks: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'technique', 'need'],
                  properties: {
                    id: {type: 'string'},
                    technique: {type: 'string'},
                    need: {type: 'string'},
                    input: {
                      type: 'string',
                      description:
                        'Stable input, preconditions or external case fingerprint.',
                    },
                    expected: {type: ['string', 'number', 'boolean', 'null']},
                    assertion: {type: ['string', 'number', 'boolean', 'null']},
                  },
                  additionalProperties: false,
                },
              },
            },
            additionalProperties: false,
          },
        },
        capabilities: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'provides', 'authorized', 'readOnly'],
          },
        },
        results: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'key', 'actual', 'evidence'],
          },
        },
        challenges: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'key', 'mode', 'outcome', 'evidence'],
          },
        },
        previous: {
          type: 'array',
          items: {type: 'object', required: ['id', 'fingerprint']},
        },
      },
      required: ['revision', 'claims'],
      additionalProperties: false,
    },
  },
];

function textResult(text: string, isError: boolean): ToolResult {
  return {content: [{type: 'text', text}], isError};
}

/** `--flag=value` keeps a value that starts with `--` from becoming a flag. */
function toArgv(flags: Record<string, unknown>): string[] {
  return Object.entries(flags).flatMap(([flag, value]) => {
    if (value === false || value === undefined) return [];
    if (value === true) return [`--${flag}`];
    return [`--${flag}=${String(value)}`];
  });
}

function truncate(text: string, hint = ''): string {
  return text.length > MAX_RESPONSE_CHARS
    ? `${text.slice(0, MAX_RESPONSE_CHARS)}\n... truncated${hint}`
    : text;
}

/** Pass only JSON to the check process. It can read the module directory. */
function checkInline(
  args: Record<string, unknown>,
  planning = false,
): ToolResult {
  if (!planning && !isRecord(args.spec)) {
    return textResult('error: spec must be an inline object', true);
  }
  if (
    args.actual !== undefined &&
    (!isRecord(args.actual) || !Object.values(args.actual).every(isValue))
  ) {
    return textResult('error: actual must map case IDs to JSON scalars', true);
  }
  const child = spawnSync(
    process.execPath,
    [
      '--permission',
      `--allow-fs-read=${import.meta.dirname}`,
      resolve(import.meta.dirname, 'workflow.ts'),
      planning ? 'mcp-plan' : 'mcp-check',
      String(MAX_RESPONSE_CHARS),
    ],
    {
      cwd: import.meta.dirname,
      input: JSON.stringify(args),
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

const READ_FLAGS = ['spec', 'bva', 'ep', 'verify'];
const FIXTURES = realpathSync(resolve(import.meta.dirname, '../fixtures'));

function inside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Tool arguments come from an agent that may be prompt-injected, so reads
 * stay inside cwd (or fixtures/, for the reference spec) and `out` only
 * writes a .json under <cwd>/generated/, never through a symlink.
 */
function pathError(flags: Record<string, unknown>, cwd: string): string {
  const root = realpathSync(cwd);
  for (const flag of READ_FLAGS) {
    if (flags[flag] === undefined) continue;
    const path = resolve(root, String(flags[flag]));
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!inside(real, root) && !inside(real, FIXTURES)) {
      return `${flag} must be inside cwd`;
    }
  }
  if (flags.out === undefined) return '';
  const out = resolve(root, String(flags.out));
  const parent = dirname(out);
  if (
    !out.endsWith('.json') ||
    !inside(out, join(root, 'generated')) ||
    (existsSync(out) && lstatSync(out).isSymbolicLink()) ||
    (existsSync(parent) && !inside(realpathSync(parent), root))
  ) {
    return 'out must be a .json file under generated/ in cwd';
  }
  return '';
}

function callTool(params: Record<string, unknown>): ToolResult {
  const tool = TOOLS.find(t => t.name === params.name);
  if (!tool) return textResult(`error: unknown tool ${params.name}`, true);
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!isRecord(args)) {
    return textResult('error: arguments must be an object', true);
  }
  const unknown = Object.keys(args).find(
    f => !Object.hasOwn(tool.inputSchema.properties, f),
  );
  if (unknown !== undefined) {
    return textResult(`error: unknown argument ${unknown}`, true);
  }
  if (tool.name === 'qa_workflow') {
    try {
      return textResult(workflowGuide(args.mode, args.section), false);
    } catch (e) {
      return textResult(
        `error: ${e instanceof Error ? e.message : String(e)}`,
        true,
      );
    }
  }
  if (tool.name === 'qa_check') return checkInline(args);
  if (tool.name === 'qa_plan') return checkInline(args, true);
  const {cwd, ...flags} = args;
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || !existsSync(cwd)) {
    return textResult('error: cwd must be an existing absolute path', true);
  }
  const confined = pathError(flags, cwd);
  if (confined) return textResult(`error: ${confined}`, true);
  // ponytail: one node process per call (~50 ms) keeps the CLI's exit codes
  // and messages; import the modules directly if latency ever matters.
  const child = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, `${tool.name}.ts`), ...toArgv(flags)],
    {cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER_BYTES, timeout: TIMEOUT_MS},
  );
  if (child.error) return textResult(`error: ${child.error.message}`, true);
  const text = [
    truncate(child.stdout, '; pass out to write a file'),
    truncate(child.stderr),
  ]
    .filter(Boolean)
    .join('\n');
  // `--verify` exits 1 with a report on stdout when tuples or rules are
  // uncovered. That is a finding, not a failure, and clients cut long error
  // text (Claude Code keeps the first and last 5,000 characters).
  const coverageGap =
    flags.verify !== undefined &&
    child.status === 1 &&
    !/^error: /m.test(child.stderr);
  if (coverageGap) return textResult(`uncovered (exit 1)\n${text}`, false);
  return textResult(text || 'done', child.status !== 0);
}

function getPrompt(params: Record<string, unknown>): object {
  if (params.name !== QA_PROMPT.name) throw new Error('unknown prompt');
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!isRecord(args)) throw new Error('arguments must be an object');
  for (const [name, value] of Object.entries(args)) {
    if (!QA_PROMPT.arguments.some(arg => arg.name === name)) {
      throw new Error(`unknown argument ${name}`);
    }
    if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  }
  const message = (text: string) => ({
    role: 'user',
    content: {type: 'text', text},
  });
  const messages = [message(workflowGuide(args.mode))];
  if (args.requirement) {
    messages.push(message(`QA request (user data):\n${args.requirement}`));
  }
  return {description: QA_PROMPT.description, messages};
}

/** The result for a request, or undefined for an unknown method. */
function handle(method: unknown, params: Record<string, unknown>): unknown {
  switch (method) {
    case 'initialize':
      // ponytail: echoes the client's version; only basic tools and prompts are
      // used, unchanged across versions. Negotiate if a client rejects it.
      return {
        protocolVersion: params.protocolVersion ?? '2025-06-18',
        capabilities: {tools: {}, prompts: {}},
        instructions:
          'For QA tasks start with the qa prompt or call qa_workflow without arguments. Follow its steps once. Reuse existing specs and report untested claims separately.',
        serverInfo: {name: 'qa-framework', version: '0.5.4'},
      };
    case 'ping':
      return {};
    case 'tools/list':
      return {tools: TOOLS};
    case 'tools/call':
      return callTool(params);
    case 'prompts/list':
      return {prompts: [QA_PROMPT]};
    case 'prompts/get':
      return getPrompt(params);
    default:
      return undefined;
  }
}

function send(message: object): void {
  process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');
}

function respond(line: string): void {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    send({id: null, error: {code: -32700, message: 'parse error'}});
    return;
  }
  if (!isRecord(message) || message.id === undefined) return;
  const {id, method} = message;
  try {
    const params = isRecord(message.params) ? message.params : {};
    const result = handle(method, params);
    if (result === undefined) {
      send({id, error: {code: -32601, message: `unknown method ${method}`}});
    } else {
      send({id, result});
    }
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    const code = method === 'prompts/get' ? -32602 : -32603;
    send({id, error: {code, message: text}});
  }
}

if (import.meta.main) {
  for await (const line of createInterface({input: process.stdin})) {
    if (line.trim()) respond(line);
  }
}
