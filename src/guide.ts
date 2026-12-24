/** @fileoverview One QA entry point for native skills, MCP and CLI clients. */

import {readFileSync} from 'node:fs';
import {join} from 'node:path';

export const guideModes = ['auto', 'design', 'repo', 'change'];

const SKILL = '.cursor/skills/qa';
const entries: Array<[string, string]> = [
  ['plan', `${SKILL}/references/plan.md`],
  ['sources', `${SKILL}/references/sources.md`],
  ['requirements', `${SKILL}/references/requirements.md`],
  ['strategy', `${SKILL}/references/strategy.md`],
  ['fields', `${SKILL}/references/fields.md`],
  ['outcomes', `${SKILL}/references/outcomes.md`],
  ['design', `${SKILL}/references/design.md`],
  ['relations', `${SKILL}/references/relations.md`],
  ['checks', `${SKILL}/references/checks.md`],
  ['repo', `${SKILL}/references/repo.md`],
  ['change', `${SKILL}/references/change.md`],
  ['review', '.cursor/agents/test-spec-reviewer.md'],
  ['judge', '.cursor/agents/change-judge.md'],
  ['example', 'fixtures/price-calculation.spec.json'],
];
const SECTIONS = new Map(entries);
if (entries.length !== SECTIONS.size)
  throw new Error('Duplicate guide section');

/** Public sections and separate native instructions. */
export function inventory() {
  return [
    {name: 'entry', path: `${SKILL}/SKILL.md`, section: false},
    ...entries.map(([name, path]) => ({name, path, section: true})),
    {
      name: 'designer',
      path: '.cursor/agents/test-case-designer.md',
      section: false,
    },
  ];
}

/** Count bundled sources once, including agent instructions outside the guide. */
export function knowledgePaths(): string[] {
  return [...new Set(inventory().map(item => item.path))];
}

/** Section names for the MCP schema. Only bundled paths can be read. */
export const sectionNames = [...SECTIONS.keys()];

function readBundled(
  path: string,
  sources?: ReadonlyMap<string, string>,
): string {
  const raw =
    sources?.get(path) ??
    readFileSync(join(import.meta.dirname, '..', path), 'utf8');
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
}

function reference(
  section: unknown,
  sources?: ReadonlyMap<string, string>,
): string {
  const path = typeof section === 'string' && SECTIONS.get(section);
  if (!path)
    throw new Error(`section: expected one of ${sectionNames.join(', ')}`);
  const body = readBundled(path, sources);
  const text = section === 'example' ? `\`\`\`json\n${body}\n\`\`\`` : body;
  return `## ${path}\n\n${text}`;
}

/**
 * Return just the entry or a requested section for tool-capable hosts.
 * Explicit modes still bundle the whole procedure for a single prompt.
 */
export function workflowGuide(
  mode: unknown = 'auto',
  section?: unknown,
  sources?: ReadonlyMap<string, string>,
): string {
  if (section !== undefined) {
    if (mode !== 'auto')
      throw new Error('section: omit mode for a single section');
    return reference(section, sources);
  }
  if (typeof mode !== 'string' || !guideModes.includes(mode))
    throw new Error('mode: expected one of ' + guideModes.join(', '));
  const entry = readBundled(`${SKILL}/SKILL.md`, sources);
  if (mode === 'auto') return entry;
  const sections = ['sources', 'requirements', 'strategy', 'plan'];
  if (mode === 'change') sections.push('change');
  if (mode !== 'design') sections.push('repo');
  sections.push(
    'design',
    'fields',
    'outcomes',
    'relations',
    'example',
    'checks',
    'review',
  );
  if (mode === 'change') sections.push('judge');
  return [
    `# qaFramework workflow (${mode})`,
    'Use the sections below as references. Apply each reviewer checklist only at its review step.',
    entry,
    ...sections.map(name => reference(name, sources)),
  ].join('\n\n');
}
