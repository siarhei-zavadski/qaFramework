/** @fileoverview Portable QA workflow for clients without a local checkout. */

import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const START = {
  design: 'Start with the requirement and the system model in step 0.',
  repo: 'Inventory the repo from source. Design cases for each component that the evidence identifies.',
  change:
    'Build the oracle from the requirement and base contracts before you assess the diff. End with the change-judge review.',
};

function readBundled(path: string): string {
  return readFileSync(join(import.meta.dirname, '..', path), 'utf8').trimEnd();
}

function reference(path: string): string {
  // The host needs the instructions, without the plugin metadata.
  const body = readBundled(path).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  return `## ${path}\n\n${body.trimStart()}`;
}

/** Return the workflow and its source checklists without reading the target repo. */
export function workflowGuide(mode: unknown = 'design'): string {
  if (mode !== 'design' && mode !== 'repo' && mode !== 'change') {
    throw new Error('mode: expected design, repo or change');
  }
  const sections = [
    `# qaFramework workflow (${mode})

1. Before analysis, ask the host for the project rules. Check root and scoped files such as AGENTS.md, CLAUDE.md and .cursor/rules. List each applicable repo rule with its source and scope. Apply these rules as work policy. Derive expected product behavior from requirements and contracts. State which sources are unavailable.
2. Read sources only. Never run target code, tests, builds or installs without explicit consent. Keep secrets out of requests and reports.
3. ${START[mode]} Map each quoted claim to its source, partition, rule, expected outcome and case IDs or gap. Label assumptions.
4. Choose EP for classes, BVA for boundaries, pairwise or t-wise for interactions, and decision tables for outcomes.
5. Call \`qa_check\` with \`{spec, actual?}\` to validate the inline spec and generate cases. Alternatively, send the same JSON on stdin to \`npx --yes github:siarhei-zavadski/qaFramework check\`. Supply \`actual\` only for observed results. Map each case ID to one scalar outcome, for example \`{"TC-001":"accepted"}\`.
6. Review the spec with test-spec-reviewer. Fix issues and regenerate. Report issues first, by severity, with evidence and case IDs. Give model coverage, assumptions and gaps. If you only generated cases, mark system tests as \`not run\`.

The references below describe file operations for hosts with file access only. With files, you can also use the MCP tools \`bva\`, \`ep\` and \`pairwise\`. Without files, keep the context, spec and results inline. Without subagents, apply the checklists yourself and disclose the lack of independent review. Without a generator, return an unvalidated spec and gaps. Never invent cases or results.`,
  ];
  if (mode === 'change') {
    sections.push(
      reference('.cursor/skills/validating-agent-changes/SKILL.md'),
    );
  }
  if (mode !== 'design') {
    sections.push(reference('.cursor/skills/analysing-system-repo/SKILL.md'));
  }
  const example = 'fixtures/price-calculation.spec.json';
  sections.push(
    reference('.cursor/skills/generating-test-cases/SKILL.md'),
    `## ${example}\n\n\`\`\`json\n${readBundled(example)}\n\`\`\``,
    reference('.cursor/agents/test-spec-reviewer.md'),
  );
  if (mode === 'change') {
    sections.push(reference('.cursor/agents/change-judge.md'));
  }
  return sections.join('\n\n');
}
