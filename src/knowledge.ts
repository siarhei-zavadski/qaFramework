/** @fileoverview Measure bundled QA sources and equivalent guide requests. */

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {
  guideModes,
  knowledgePaths,
  sectionNames,
  workflowGuide,
} from './guide.ts';
import {QA_PROMPT, SERVER_INSTRUCTIONS, TOOLS} from './mcp/tools.ts';

function measure(text: string) {
  const characters = Array.from(text).length;
  return {
    characters,
    utf8Bytes: Buffer.byteLength(text),
    estimatedTokens: Math.ceil(characters / 4),
  };
}

function compare(
  args: {mode?: string; section?: string},
  sources: ReadonlyMap<string, string>,
) {
  const body = workflowGuide(args.mode, args.section, sources);
  const target = args.section ? `section ${args.section}` : args.mode;
  const command = `qa-framework guide ${target}`;
  const call = {name: 'qa_workflow', arguments: args};
  const result = {content: [{type: 'text', text: body}], isError: false};
  return {
    ...args,
    sharedText: measure(body),
    cli: {
      command: measure(command),
      stdout: measure(body + '\n'),
    },
    mcp: {
      callParams: measure(JSON.stringify(call)),
      result: measure(JSON.stringify(result)),
    },
  };
}

/** Report raw inventory separately from per-request text and discovery. */
export function knowledgeStats() {
  const sources = new Map(
    knowledgePaths().map(path => [
      path,
      readFileSync(join(import.meta.dirname, '..', path), 'utf8'),
    ]),
  );
  return {
    scope: 'Bundled QA skill, references, agents and guide example',
    units:
      'Unicode code points, UTF-8 bytes, estimated tokens = ceil(characters / 4)',
    limits: [
      'Compare explicit modes. Both interfaces return the same guide text.',
      'MCP values use compact JSON without JSON-RPC envelopes.',
      'Clients can omit discovery or unwrap results. Do not add these to sharedText.',
      'Excludes host tools, shell wrappers, project data, history and billing.',
    ],
    inventory: {
      count: sources.size,
      total: measure([...sources.values()].join('')),
      files: [...sources].map(([path, text]) => ({path, ...measure(text)})),
    },
    discovery: {
      instructions: measure(SERVER_INSTRUCTIONS),
      toolsList: measure(JSON.stringify({tools: TOOLS})),
      promptsList: measure(JSON.stringify({prompts: [QA_PROMPT]})),
      tools: TOOLS.map(tool => ({
        name: tool.name,
        ...measure(JSON.stringify(tool)),
      })),
    },
    defaults: {cli: 'auto', mcp: 'auto'},
    modes: guideModes.map(mode => compare({mode}, sources)),
    sections: sectionNames.map(section => compare({section}, sources)),
  };
}
