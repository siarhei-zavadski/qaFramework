/**
 * @fileoverview MCP server (stdio, newline-delimited JSON-RPC 2.0) that runs
 * the technique CLIs, so agents in other projects can use them without a
 * checkout of this repo. The QA prompt and inline tools need no workspace.
 */

import {createInterface} from 'node:readline';
import {workflowGuide} from './guide.ts';
import {QA_PROMPT, TOOLS} from './mcp/tools.ts';
import {callTool} from './mcp/worker.ts';
import {isRecord} from './model/values.ts';
import {VERSION} from './version.ts';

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
        serverInfo: {name: 'qa-framework', version: VERSION},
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
