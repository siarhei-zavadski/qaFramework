/** @fileoverview Check the single QA entry and its references. */

import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {sectionNames, workflowGuide} from '../../src/guide.ts';
import {TOOLS} from '../../src/mcp/tools.ts';
import {qaRoot, refFiles} from '../plugin.ts';

// The single native skill and MCP entry share one source. A section cannot
// select arbitrary files or include unrelated modeling instructions.
assert.deepEqual(
  readdirSync('.cursor/skills').filter(name => !name.startsWith('.')),
  ['qa'],
);
const native = readFileSync(`${qaRoot}/SKILL.md`, 'utf8');
assert.match(native, /^---\r?\nname: qa\r?\n/);
assert.equal(
  workflowGuide(),
  native.replace(/^---[\s\S]*?\n---\r?\n/, '').trim(),
);
for (const file of refFiles) {
  const section = file.slice(0, -3);
  assert.ok(sectionNames.includes(section));
  assert.ok(native.includes(`(references/${file})`));
  assert.ok(
    workflowGuide('auto', section).endsWith(
      readFileSync(`${qaRoot}/references/${file}`, 'utf8').trim(),
    ),
  );
}
for (const name of ['../package.json', '__proto__', null, 2, '']) {
  assert.throws(() => workflowGuide('auto', name), /section:/);
}
assert.throws(() => workflowGuide('repo', 'change'), /omit mode/);
const designGuide = workflowGuide('design');
assert.match(designGuide, /test-spec-reviewer\.md/);
assert.match(designGuide, /price-calculation\.spec\.json/);
assert.doesNotMatch(
  designGuide,
  /## \.cursor\/skills\/qa\/references\/(repo|change)\.md/,
);
assert.match(workflowGuide('repo'), /# Analyzing a system repository/);
assert.match(workflowGuide('auto', 'review'), /ISTQB Advanced Test Analyst/);
assert.doesNotMatch(workflowGuide(), /# Generate, verify, review and report/);
assert.match(workflowGuide('auto', 'sources'), /TestRail/);
assert.match(workflowGuide('auto', 'strategy'), /Choose tools by capability/);

const readme = readFileSync('README.md', 'utf8');
const layoutPath = readme.match(
  /\]\((?:\.\/)?(docs\/project-layout\.md)\)/,
)?.[1];
assert.ok(layoutPath, 'README.md must link to docs/project-layout.md');
assert.doesNotMatch(readme, /AGENTS\.md#layout\)/);

const layout = readFileSync(layoutPath, 'utf8').split('\n');
function checkLayoutRow(entry: string, names: string[]) {
  const row = layout.find(line => line.includes(`\`${entry}\``));
  assert.ok(row, `${layoutPath} is missing ${entry}`);
  for (const name of names) {
    assert.ok(row.includes(`\`${name}\``), `${entry} row is missing ${name}`);
  }
}

checkLayoutRow(
  'src/mcp.ts',
  TOOLS.map(tool => tool.name),
);
// The executable entry point dispatches these commands without exporting them.
checkLayoutRow('portable.mjs', [
  'mcp',
  'guide',
  'review',
  'check',
  'plan',
  'knowledge',
  'handoff',
]);
