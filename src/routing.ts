/** @fileoverview Advisory routes only. Never run checks or alter a session. */
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {inventory, workflowGuide} from './guide.ts';
import {isRecord} from './model/values.ts';

const deps: Record<string, string[]> = {
  strategy: ['requirements'],
  plan: ['strategy'],
  change: ['plan'],
  repo: ['strategy'],
  design: ['strategy'],
  fields: ['design'],
  outcomes: ['design'],
  relations: ['design'],
  checks: ['fields', 'outcomes'],
};
const tasks = ['analysis', 'audit', 'design', 'change', 'repo', 'unknown'];

function label(value: unknown): string {
  if (typeof value !== 'string' || !value || value.trim() !== value)
    throw new Error('Expected a nonempty label without surrounding spaces');
  return value;
}

/** Match explicit topic and kind pairs in a caller-supplied snapshot. */
export function selectKnowledge(input: unknown) {
  if (
    !isRecord(input) ||
    !Array.isArray(input.requests) ||
    !input.requests.length ||
    !Array.isArray(input.documents)
  )
    throw new Error('Expected nonempty requests and a documents array');
  const wanted = new Map<string, {topic: string; kind: string}>();
  const key = (topic: string, kind: string) => JSON.stringify([topic, kind]);
  for (const request of input.requests) {
    if (!isRecord(request)) throw new Error('Invalid request');
    const topic = label(request.topic);
    const kind = label(request.kind);
    wanted.set(key(topic, kind), {topic, kind});
  }
  const missing = new Map(wanted);
  const seen = new Set<string>();
  const documents = [];
  for (const doc of input.documents) {
    if (!isRecord(doc)) throw new Error('Invalid document');
    const id = label(doc.id);
    if (seen.has(id)) throw new Error('Duplicate document id: ' + id);
    seen.add(id);
    const topic = label(doc.topic);
    const kind = label(doc.kind);
    if (doc.status !== 'active' && doc.status !== 'retired')
      throw new Error('Expected active or retired status');
    const pair = key(topic, kind);
    if (doc.status !== 'active' || !wanted.has(pair)) continue;
    if (typeof doc.text !== 'string' || !doc.text.trim())
      throw new Error('Missing document text: ' + id);
    documents.push({id, topic, kind, text: doc.text});
    missing.delete(pair);
  }
  return {documents, missing: [...missing.values()]};
}
const phases = ['analysis', 'inspection', 'design', 'final'];
const flags = [
  'highRisk',
  'multiple',
  'stateful',
  'specChanged',
  'inventory',
  'independentContract',
];

/** Visit prerequisites in order and reject incomplete or cyclic graphs. */
export function expand(
  names: string[],
  edges: Record<string, string[]>,
  known: Set<string>,
) {
  const active = new Set<string>();
  const done = new Set<string>();
  function visit(name: string) {
    if (!known.has(name)) throw new Error('Unknown reference: ' + name);
    if (active.has(name)) throw new Error('Cycle at ' + name);
    if (done.has(name)) return;
    active.add(name);
    if (Object.hasOwn(edges, name)) {
      const links = edges[name];
      if (new Set(links).size !== links.length)
        throw new Error('Duplicate dependency');
      links.forEach(visit);
    }
    active.delete(name);
    done.add(name);
  }
  names.forEach(visit);
  return [...done];
}

const conditions = [
  {when: 'external or unknown evidence', name: 'sources'},
  {when: 'high risk or multiple claims', name: 'plan'},
  {when: 'repo inventory', name: 'repo'},
  {when: 'stateful design', name: 'relations'},
];
const reviews = [
  {when: 'new or changed spec', name: 'review'},
  {when: 'change', name: 'judge'},
];

/** List all bundled files or show the graph with activation conditions. */
export function manifest(graph: boolean) {
  const files = inventory();
  const known = new Set(files.map(item => item.name));
  if (
    known.size !== files.length ||
    new Set(files.map(f => f.path)).size !== files.length
  )
    throw new Error('Duplicate knowledge source');
  for (const file of files) {
    if (
      !readFileSync(
        resolve(import.meta.dirname, '..', file.path),
        'utf8',
      ).trim()
    )
      throw new Error('Empty reference: ' + file.name);
  }
  expand(
    [
      ...Object.keys(deps),
      ...conditions.map(c => c.name),
      ...reviews.map(c => c.name),
    ],
    deps,
    known,
  );
  return graph ? {files, deps, conditions, reviews} : {files};
}

/** Predict a conservative route without loading it into the host. */
export function route(input: unknown) {
  if (!isRecord(input)) throw new Error('Expected a JSON object');
  const {task, phase, evidence, budget} = input;
  if (
    typeof task !== 'string' ||
    !tasks.includes(task) ||
    typeof phase !== 'string' ||
    !phases.includes(phase) ||
    typeof evidence !== 'string' ||
    !['local', 'external', 'unknown'].includes(evidence)
  )
    throw new Error('Invalid task, phase or evidence');
  if (
    budget !== undefined &&
    (typeof budget !== 'number' || !Number.isSafeInteger(budget) || budget < 0)
  )
    throw new Error('Invalid budget');
  for (const key of Object.keys(input)) {
    if (['task', 'phase', 'evidence', 'budget'].includes(key)) continue;
    if (!flags.includes(key) || typeof input[key] !== 'boolean')
      throw new Error('Invalid flag: ' + key);
  }
  if (task === 'analysis' && (phase !== 'analysis' || input.specChanged))
    throw new Error(
      'Analysis only accepts the analysis phase without spec changes',
    );
  const audit = task === 'audit';
  const qualityOnly = audit && input.independentContract !== true;
  if (!audit && input.independentContract !== undefined)
    throw new Error('independentContract is only valid for audit');
  if (qualityOnly && input.specChanged)
    throw new Error('A spec review needs an independent contract');
  const roots: string[] = [];
  const final: string[] = [];
  const optional: string[] = [];
  const reasons: Record<string, string> = {
    auto: 'permissions and evidence rules',
  };
  function add(name: string, reason: string) {
    roots.push(name);
    reasons[name] = reason;
  }
  const unknown = task === 'unknown';
  if (qualityOnly)
    add('sources', 'seek the independent contract before the audit');
  else if (evidence !== 'local' || unknown) add('sources', conditions[0].when);
  add('requirements', 'find the governing sources and map claims');
  if (task !== 'analysis' && !qualityOnly) {
    add(
      'strategy',
      unknown
        ? 'identify the task from evidence and resolve again'
        : 'choose checks',
    );
    if (input.highRisk || input.multiple) add('plan', conditions[1].when);
    if (task === 'change') add('change', 'inspect revisions and derive cases');
    if (task === 'repo' || input.inventory) add('repo', conditions[2].when);
    const modeling =
      !audit &&
      (phase === 'design' || task === 'design' || input.specChanged === true);
    if (audit || modeling) {
      add(
        'checks',
        audit
          ? 'verify supplied cases before generating any replacements'
          : 'input design and validation',
      );
      if (modeling) optional.push('example');
      if (input.stateful) add('relations', conditions[3].when);
      else if (input.stateful === undefined) {
        optional.push('relations');
        reasons.relations = 'load for state or dependent fields';
      }
    }
    if (input.specChanged || (modeling && input.specChanged !== false))
      final.push('review');
    if (task === 'change') final.push('judge');
  }
  for (const rule of reviews) {
    if (final.includes(rule.name)) reasons[rule.name] = rule.when;
  }
  const known = new Set(manifest(false).files.map(item => item.name));
  const required = expand(roots, deps, known);
  for (const name of required) {
    if (!reasons[name])
      reasons[name] =
        'required by ' +
        required.filter(n => deps[n]?.includes(name)).join(', ');
  }
  const text = [
    workflowGuide('auto'),
    ...[...required, ...final].map(name => workflowGuide('auto', name)),
  ].join('\n');
  const estimatedTokens = Math.ceil(Array.from(text).length / 4);
  return {
    advisory: true,
    qualityOnly,
    entry: 'auto',
    task,
    phase,
    required,
    optional,
    final,
    reasons,
    estimatedTokens,
    budgetConflict: budget !== undefined && estimatedTokens > budget,
  };
}
