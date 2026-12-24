/**
 * @fileoverview MCP server (stdio, newline-delimited JSON-RPC 2.0) that runs
 * the technique CLIs, so agents in other projects can use them without a
 * checkout of this repo. The QA prompt and inline tools need no workspace.
 */

import {createInterface} from 'node:readline';
import {workflowGuide} from './guide.ts';
import {QA_PROMPT, SERVER_INSTRUCTIONS, TOOLS} from './mcp/tools.ts';
import {callTool} from './mcp/worker.ts';
import {decimalParts, isRecord, parseJson} from './model/values.ts';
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
function handle(method: string, params: Record<string, unknown>): unknown {
  switch (method) {
    case 'initialize':
      // Our only supported version is also the fallback for other clients.
      return {
        protocolVersion: '2025-06-18',
        capabilities: {tools: {}, prompts: {}},
        instructions: SERVER_INSTRUCTIONS,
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

/** Only the number error handler can create a raw JSON value. */
function isRawNumber(value: unknown): value is {rawJSON: string} {
  return (
    'isRawJSON' in JSON &&
    typeof JSON.isRawJSON === 'function' &&
    JSON.isRawJSON(value)
  );
}

function validId(id: unknown): boolean {
  if (typeof id === 'string' || Number.isInteger(id)) return true;
  return isRawNumber(id) && decimalParts(id.rawJSON).power >= 0;
}

function validMetadata(meta: unknown): boolean {
  if (!isRecord(meta) || isRawNumber(meta)) return false;
  const {progressToken} = meta;
  return (
    progressToken === undefined ||
    typeof progressToken === 'string' ||
    Number.isInteger(progressToken)
  );
}

function validClientInfo(info: unknown): boolean {
  return (
    isRecord(info) &&
    typeof info.name === 'string' &&
    typeof info.version === 'string' &&
    (info.title === undefined || typeof info.title === 'string')
  );
}

function validInitialize(params: Record<string, unknown>): boolean {
  // The installer probes with protocolVersion alone.
  const {protocolVersion, capabilities, clientInfo} = params;
  return (
    (protocolVersion === undefined || typeof protocolVersion === 'string') &&
    (capabilities === undefined || isRecord(capabilities)) &&
    (clientInfo === undefined || validClientInfo(clientInfo))
  );
}

function validParams(
  method: string,
  params: unknown,
): params is Record<string, unknown> {
  if (!isRecord(params) || isRawNumber(params)) return false;
  if (params._meta !== undefined && !validMetadata(params._meta)) return false;
  switch (method) {
    case 'initialize':
      return validInitialize(params);
    case 'tools/list':
    case 'prompts/list':
      return params.cursor === undefined || typeof params.cursor === 'string';
    case 'tools/call':
    case 'prompts/get':
      return (
        typeof params.name === 'string' &&
        (params.arguments === undefined || isRecord(params.arguments))
      );
    default:
      return true;
  }
}

function respond(line: string): void {
  let message: unknown;
  let inputError: string | undefined;
  try {
    message = parseJson(line, (error, source) => {
      inputError ??= error;
      // Even an unrepresentable numeric request ID must be echoed unchanged.
      if ('rawJSON' in JSON && typeof JSON.rawJSON === 'function')
        return JSON.rawJSON(source);
      return null;
    });
  } catch {
    send({id: null, error: {code: -32700, message: 'parse error'}});
    return;
  }
  if (
    !isRecord(message) ||
    message.jsonrpc !== '2.0' ||
    typeof message.method !== 'string' ||
    !message.method.trim() ||
    'result' in message ||
    'error' in message ||
    (message.id !== undefined && !validId(message.id))
  ) {
    send({id: null, error: {code: -32600, message: 'invalid request'}});
    return;
  }
  const {id, method, params = {}} = message;
  // Notifications have no reply and must never invoke a request handler.
  if (id === undefined) return;
  if (!validParams(method, params)) {
    send({id, error: {code: -32602, message: 'invalid params'}});
    return;
  }
  if (inputError) {
    if (method === 'tools/call') {
      const content = [{type: 'text', text: `error: ${inputError}`}];
      send({id, result: {isError: true, content}});
    } else send({id, error: {code: -32602, message: inputError}});
    return;
  }
  try {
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
