/** @fileoverview Simplified Technical English in docs and instructions. */

import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {agentFiles, qaRoot, refFiles} from '../plugin.ts';

interface ProseUnit {
  start: number;
  text: string;
  paragraph: boolean;
}

/**
 * Returns `<line>: <rule>` for each STE rule in `.cursor/rules/writing-ste.mdc`
 * that the markdown breaks and a regex can see: semicolons, `and/or`,
 * contractions, sentences over 25 words and paragraphs over 6 sentences.
 * ponytail: the sentence split is a heuristic, and approved words, verb forms
 * and the 20-word procedure limit are not checked. Use a dedicated STE checker
 * if the docs need them.
 */
function steProblems(markdown: string): string[] {
  const lines = markdown.split('\n');
  let inFront = lines[0] === '---';
  let inFence = false;
  let inDescription = false;
  const prose = lines.map((line, index) => {
    if (inFront) {
      if (index > 0 && line === '---') inFront = false;
      else if (index > 0) {
        if (/^\S/.test(line)) inDescription = line.startsWith('description:');
        if (inDescription) return line.replace(/^description:\s*>?-?/, '');
      }
      return '';
    }
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return '';
    }
    return inFence || /^\s*\|?\s*:?-{3,}/.test(line) ? '' : line;
  });
  const units: ProseUnit[] = [];
  let current: ProseUnit | undefined;
  prose.forEach((line, index) => {
    const blank = line.trim() === '' || line.startsWith('#');
    const item = /^\s*(?:[-*]|\d+\.)\s/.test(line);
    const tableRow = line.trim().startsWith('|');
    if (blank || item || tableRow) current = undefined;
    if (tableRow) {
      for (const cell of line.replace(/`[^`]*`/g, 'CODE').split('|')) {
        units.push({start: index, text: cell, paragraph: false});
      }
    } else if (!blank) {
      if (current) current.text += ' ' + line;
      else {
        current = {start: index, text: line, paragraph: !item};
        units.push(current);
      }
    }
  });
  const problems: string[] = [];
  for (const unit of units) {
    const line = unit.start + 1;
    const text = unit.text
      .replace(/`[^`]*`/g, 'CODE')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    if (text.includes(';')) problems.push(`${line}: semicolon`);
    if (/\band\/or\b/i.test(text)) problems.push(`${line}: and/or`);
    if (
      /\w(?:n't|'re|'ve|'ll|'m|'d)\b|\b(?:it|that|there|what|here|let)'s\b/i.test(
        text,
      )
    ) {
      problems.push(`${line}: contraction`);
    }
    const sentences = text
      .split(/(?<=[.!?])\s+(?=[A-Z0-9"*])/)
      .filter(sentence => /\w/.test(sentence));
    for (const sentence of sentences) {
      const words = sentence
        .split(/\s+/)
        .filter(word => /[A-Za-z0-9]/.test(word)).length;
      if (words > 25) problems.push(`${line}: sentence of ${words} words`);
    }
    if (unit.paragraph && sentences.length > 6) {
      problems.push(`${line}: paragraph of ${sentences.length} sentences`);
    }
  }
  return problems;
}

assert.deepEqual(steProblems("Don't use and/or; use one.\n"), [
  '1: semicolon',
  '1: and/or',
  '1: contraction',
]);
const steFiles = [
  'README.md',
  'docs/handoff.md',
  'docs/coverage.md',
  'docs/project-layout.md',
  'AGENTS.md',
  'evals/qa.md',
  ...readdirSync('.cursor/skills')
    .filter(skill => !skill.startsWith('.'))
    .map(skill => `.cursor/skills/${skill}/SKILL.md`),
  ...refFiles.map(file => `${qaRoot}/references/${file}`),
  ...agentFiles,
  ...readdirSync('.cursor/rules')
    .filter(file => file.endsWith('.mdc'))
    .map(file => `.cursor/rules/${file}`),
];
assert.deepEqual(
  steFiles.flatMap(file =>
    steProblems(readFileSync(file, 'utf8')).map(
      problem => `${file}:${problem}`,
    ),
  ),
  [],
);
