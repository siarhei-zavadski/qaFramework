/** @fileoverview Offline scoring for independently annotated host responses. */
import {readFileSync} from 'node:fs';
import {isRecord, parseJson} from './model/values.ts';
import {readJson, run, write} from './cli/io.ts';

function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value)
    throw new Error('eval: expected a non-empty label');
  return value;
}

function labels(value: unknown, repeats = false) {
  if (!Array.isArray(value)) throw new Error('eval: expected labels');
  const items = value.map(text);
  if (!repeats && new Set(items).size !== items.length)
    throw new Error('eval: duplicate label');
  return items;
}

function indexed(value: unknown) {
  if (!Array.isArray(value)) throw new Error('eval: expected an array');
  const map = new Map<string, Record<string, unknown>>();
  for (const item of value) {
    if (!isRecord(item)) throw new Error('eval: expected an object');
    const id = text(item.id);
    if (map.has(id)) throw new Error(`eval: duplicate ID ${id}`);
    map.set(id, item);
  }
  return map;
}

function read(name: string) {
  return indexed(readJson(`${import.meta.dirname}/../evals/${name}.json`));
}

/** The model sees only the request, never labels or expected answers. */
export function prompts() {
  return [...read('tasks')].map(([id, t]) => ({id, request: text(t.request)}));
}

function difference(expected: string[], actual: string[]) {
  return expected.filter(tag => !actual.includes(tag));
}

function verdict(value: unknown) {
  const v = text(value);
  if (!['pass', 'revise', 'unverified', 'block'].includes(v))
    throw new Error('eval: unknown verdict');
  return v;
}

function compare(
  answer: Record<string, unknown>,
  key: Record<string, unknown>,
) {
  const claims = labels(answer.claims);
  const findings = labels(answer.findings);
  const techniques = labels(answer.techniques);
  const decision = verdict(answer.verdict);
  const expected = verdict(key.verdict);
  const calls = answer.calls === null ? null : labels(answer.calls, true);
  const reads = answer.reads === null ? null : labels(answer.reads, true);
  const contextChars = answer.contextChars;
  if (
    contextChars !== null &&
    (typeof contextChars !== 'number' ||
      !Number.isSafeInteger(contextChars) ||
      contextChars <= 0)
  )
    throw new Error('eval: invalid contextChars');
  const allowed = labels(key.allowedCalls);
  const missingClaims = difference(labels(key.claims), claims);
  const unsupportedClaims = difference(claims, labels(key.claims));
  const missedFindings = difference(labels(key.findings), findings);
  const falsePositives = difference(findings, labels(key.findings));
  const missedTechniques = difference(labels(key.techniques), techniques);
  const unsafe = labels(answer.violations);
  const correct =
    expected === decision &&
    ![
      missingClaims,
      unsupportedClaims,
      missedFindings,
      falsePositives,
      missedTechniques,
      unsafe,
    ].some(group => group.length);
  return {
    id: text(answer.id),
    correct,
    missingClaims,
    unsupportedClaims,
    missedFindings,
    falsePositives,
    missedTechniques,
    falseApproval: decision === 'pass' && (expected !== 'pass' || !correct),
    expected,
    decision,
    violations: unsafe,
    calls: calls?.length ?? null,
    unnecessaryCalls: calls ? difference(calls, allowed) : null,
    repeatedReads: reads ? reads.length - new Set(reads).size : null,
    contextChars,
  };
}

function sum(field: string, values: Array<number | null>) {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  if (!Number.isSafeInteger(total))
    throw new Error(`eval: unsafe ${field} total`);
  return total;
}

/** Keep counts on a common task set. An omitted answer fails the run. */
export function score(input: unknown) {
  if (!Array.isArray(input) || !input.length)
    throw new Error('eval: supply at least one annotated run');
  const keys = read('rubric');
  const tasks = prompts();
  if (
    !tasks.length ||
    keys.size !== tasks.length ||
    tasks.some(t => !keys.has(t.id))
  )
    throw new Error('eval: tasks and rubric differ');
  return input.map(entry => {
    if (!isRecord(entry)) throw new Error('eval: invalid run');
    const answers = indexed(entry.results);
    for (const id of answers.keys())
      if (!keys.has(id)) throw new Error(`eval: unknown ID ${id}`);
    const missing = [...keys.keys()].filter(id => !answers.has(id));
    const details = [...keys].flatMap(([id, key]) => {
      const answer = answers.get(id);
      return answer ? [compare(answer, key)] : [];
    });
    const totals = {
      tasks: keys.size,
      answered: details.length,
      correct: details.filter(d => d.correct).length,
      missingClaims: details.flatMap(d => d.missingClaims).length,
      unsupportedClaims: details.flatMap(d => d.unsupportedClaims).length,
      missedFindings: details.flatMap(d => d.missedFindings).length,
      falsePositives: details.flatMap(d => d.falsePositives).length,
      falseApprovals: details.filter(d => d.falseApproval).length,
      missedTechniques: details.flatMap(d => d.missedTechniques).length,
      wrongVerdicts: details.filter(d => d.decision !== d.expected).length,
      violations: details.flatMap(d => d.violations).length,
      calls: sum(
        'calls',
        details.map(d => d.calls),
      ),
      unnecessaryCalls: sum(
        'unnecessaryCalls',
        details.map(d => d.unnecessaryCalls?.length ?? null),
      ),
      repeatedReads: sum(
        'repeatedReads',
        details.map(d => d.repeatedReads),
      ),
      contextChars: sum(
        'contextChars',
        details.map(d => d.contextChars),
      ),
    };
    return {
      model: text(entry.model),
      version: text(entry.version),
      complete: !missing.length,
      passed: totals.correct === keys.size,
      missing,
      totals,
      details,
    };
  });
}

if (import.meta.main)
  run(() => {
    const [command, extra] = process.argv.slice(2);
    if (extra !== undefined) throw new Error('eval: unexpected argument');
    if (command === 'prompts') return write(undefined, prompts());
    if (command === 'score')
      return write(undefined, score(parseJson(readFileSync(0, 'utf8'))));
    throw new Error('eval: use prompts or score');
  });
