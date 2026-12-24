/** @fileoverview Evidence ledger for a host model. No tool execution or persistent state. */

import {createHash} from 'node:crypto';
import {ordered, readiness} from './dependencies.ts';
import {
  isRecord,
  isValue,
  parseConfidence,
  type Value,
} from '../model/values.ts';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function object(value: unknown, keys: string[], path: string) {
  if (!isRecord(value)) throw new Error(`${path}: expected an object`);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`${path}: unknown key ${key}`);
  }
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value)
    throw new Error(
      `${path}: expected a non-empty string without outer spaces`,
    );
  return value;
}

function list(value: unknown, path: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${path}: expected an array`);
  return value;
}

function unique<T extends {id: string}>(
  values: T[],
  path: string,
): Map<string, T> {
  const map = new Map<string, T>();
  for (const value of values) {
    if (map.has(value.id)) throw new Error(`${path}: duplicate ID ${value.id}`);
    map.set(value.id, value);
  }
  return map;
}

/** Do not compare distinct integer IDs that JSON rounded to the same number. */
function scalar(value: unknown, path: string): Value {
  if (!isValue(value)) throw new Error(path + ': expected a scalar');
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new Error(path + ': supply large integers as strings');
  }
  return value;
}

function parseCheck(value: unknown) {
  const c = object(
    value,
    ['id', 'technique', 'need', 'expected', 'assertion', 'input'],
    'check',
  );
  return {
    id: text(c.id, 'check.id'),
    technique: text(c.technique, 'technique'),
    need: text(c.need, 'need'),
    ...(c.input !== undefined && {input: text(c.input, 'check.input')}),
    expected:
      c.expected === undefined
        ? undefined
        : scalar(c.expected, 'check.expected'),
    assertion:
      c.assertion === undefined
        ? undefined
        : scalar(c.assertion, 'check.assertion'),
  };
}

const RISKS = ['high', 'medium', 'low'];

function parseClaim(value: unknown) {
  const c = object(
    value,
    ['id', 'source', 'statement', 'confidence', 'risk', 'dependsOn', 'checks'],
    'claim',
  );
  const risk = text(c.risk, 'risk');
  if (!RISKS.includes(risk))
    throw new Error('risk: expected high, medium or low');
  const dependsOn = list(c.dependsOn, 'dependsOn')
    .map(id => text(id, 'dependency'))
    .sort();
  if (new Set(dependsOn).size !== dependsOn.length)
    throw new Error('dependsOn: duplicate dependency');
  return {
    id: text(c.id, 'claim.id'),
    source: text(c.source, 'claim.source'),
    statement: text(c.statement, 'claim.statement'),
    confidence: parseConfidence(c.confidence, 'claim.confidence'),
    risk,
    dependsOn,
    checks: list(c.checks, 'checks').map(parseCheck),
  };
}

function parseCapability(value: unknown) {
  const c = object(
    value,
    ['id', 'provides', 'authorized', 'readOnly'],
    'capability',
  );
  if (typeof c.authorized !== 'boolean' || typeof c.readOnly !== 'boolean')
    throw new Error('capability: declare authorized and readOnly');
  return {
    id: text(c.id, 'capability.id'),
    provides: list(c.provides, 'provides').map(s => text(s, 'provides')),
    authorized: c.authorized,
    readOnly: c.readOnly,
  };
}

function parseResult(value: unknown) {
  const result = object(value, ['id', 'key', 'actual', 'evidence'], 'result');
  return {
    id: text(result.id, 'result.id'),
    key: text(result.key, 'result.key'),
    actual: scalar(result.actual, 'result.actual'),
    evidence: text(result.evidence, 'result.evidence'),
  };
}

function parseChallenge(value: unknown) {
  const c = object(
    value,
    ['id', 'key', 'mode', 'outcome', 'evidence'],
    'challenge',
  );
  if (c.mode !== 'independent' && c.mode !== 'self-review')
    throw new Error('challenge.mode: expected independent or self-review');
  if (c.outcome !== 'clear' && c.outcome !== 'gap')
    throw new Error('challenge.outcome: expected clear or gap');
  return {
    id: text(c.id, 'challenge.id'),
    key: text(c.key, 'challenge.key'),
    mode: c.mode,
    outcome: c.outcome,
    evidence: text(c.evidence, 'challenge.evidence'),
  };
}

interface Claim extends ReturnType<typeof parseClaim> {}

interface State {
  id: string;
  fingerprint: string;
  status: string;
}

function assertionStatus(
  confirmed: boolean,
  expected: Value | undefined,
  assertion: Value | undefined,
) {
  if (!confirmed || expected === undefined) return 'unresolved';
  if (assertion === undefined) return 'missing';
  return assertion === expected ? 'correct' : 'conflict';
}

function parseSelection(raw: unknown) {
  const value = object(
    raw,
    ['id', 'need', 'identity', 'generation'],
    'selection',
  );
  const {generation} = value;
  if (
    typeof generation !== 'number' ||
    !Number.isSafeInteger(generation) ||
    generation < 0
  )
    throw new Error(
      'selection.generation: expected a nonnegative safe integer',
    );
  return {
    id: text(value.id, 'selection.id'),
    need: text(value.need, 'selection.need'),
    identity: text(value.identity, 'selection.identity'),
    generation,
  };
}

interface Selection extends ReturnType<typeof parseSelection> {}

interface Snapshot {
  id: string;
  fingerprint: string;
  selections: Selection[];
}

function parseRequest(input: unknown) {
  const req = object(
    input,
    ['revision', 'claims', 'capabilities', 'results', 'challenges', 'previous'],
    'plan',
  );
  const revision = text(req.revision, 'revision');
  const claims = unique(list(req.claims, 'claims').map(parseClaim), 'claims');
  if (!claims.size)
    throw new Error('claims: provide at least one source claim');
  const checks = unique(
    [...claims.values()].flatMap(c => c.checks),
    'checks',
  );
  const capabilities = unique(
    list(req.capabilities, 'capabilities').map(parseCapability),
    'capabilities',
  );
  // Prefer the first authorized read-only provider, then the first writer.
  const tools = new Map<string, ReturnType<typeof parseCapability>>();
  for (const tool of capabilities.values()) {
    if (!tool.authorized) continue;
    for (const need of tool.provides) {
      const current = tools.get(need);
      if (!current || (tool.readOnly && !current.readOnly))
        tools.set(need, tool);
    }
  }
  const results = unique(
    list(req.results, 'results').map(parseResult),
    'results',
  );
  const challenges = unique(
    list(req.challenges, 'challenges').map(parseChallenge),
    'challenges',
  );
  for (const id of results.keys())
    if (!checks.has(id)) throw new Error(`results: unknown check ${id}`);
  for (const id of challenges.keys())
    if (!claims.has(id)) throw new Error(`challenges: unknown claim ${id}`);
  const previous = unique(
    list(req.previous, 'previous').map(item => {
      const value = object(
        item,
        ['id', 'fingerprint', 'selections'],
        'previous',
      );
      const selections = list(value.selections, 'previous.selections').map(
        parseSelection,
      );
      unique(selections, 'previous.selections');
      return {
        id: text(value.id, 'previous.id'),
        fingerprint: text(value.fingerprint, 'previous.fingerprint'),
        selections,
      };
    }),
    'previous',
  );

  return {revision, claims, tools, results, challenges, previous};
}

interface Request extends ReturnType<typeof parseRequest> {}

function selectionFor(
  {id, need}: Pick<Selection, 'id' | 'need'>,
  tools: Request['tools'],
  previous: Selection | undefined,
): Selection {
  const tool = tools.get(need);
  // A -> B -> A requires another run. Keep the generation stable while the
  // same authorized tool remains selected, including during result submission.
  const identity = digest([tool?.id, tool?.readOnly]);
  let generation = previous?.generation ?? 0;
  if (previous && previous.identity !== identity) generation++;
  if (!Number.isSafeInteger(generation))
    throw new Error('selection.generation: overflow');
  return {id, need, identity, generation};
}

/** A matching assertion is independent of evidence that the check ran. */
function assessCheck(
  check: ReturnType<typeof parseCheck>,
  basis: string,
  confirmed: boolean,
  {tools, results}: Request,
  previous: Selection | undefined,
) {
  const tool = tools.get(check.need);
  const selection = selectionFor(check, tools, previous);
  const {generation} = selection;
  const inputs = [basis, check, tool?.id, tool?.readOnly];
  const key = digest(generation ? [...inputs, generation] : inputs);
  const result = results.get(check.id);
  const current = result?.key === key ? result : undefined;
  const assertion = assertionStatus(confirmed, check.expected, check.assertion);
  let execution = 'not-run';
  if (result && !current) execution = 'stale';
  if (current) {
    execution =
      !confirmed || check.expected === undefined ? 'inconclusive' : 'matched';
    if (execution === 'matched' && current.actual !== check.expected)
      execution = 'mismatch';
  }
  return {
    selection,
    mapped: {
      ...check,
      key,
      tool: tool?.id ?? null,
      ...(check.assertion !== undefined && {declared: check.assertion}),
      assertion,
      execution,
      ...(current && {actual: current.actual, evidence: current.evidence}),
    },
  };
}

function assessClaim(
  claim: Claim,
  supported: boolean,
  states: ReadonlyMap<string, State>,
  request: Request,
) {
  const {revision, challenges, previous} = request;
  const dependencies = claim.dependsOn.map(id => states.get(id));
  const blocked = dependencies.some(d => d?.status !== 'verified');
  const basis = digest([
    revision,
    claim.id,
    claim.source,
    claim.statement,
    claim.confidence,
    dependencies,
  ]);

  const prior = previous.get(claim.id)?.selections ?? [];
  const byId = new Map(prior.map(s => [s.id, s]));
  const checks = claim.checks.map(check =>
    assessCheck(check, basis, supported, request, byId.get(check.id)),
  );
  const mapped = checks.map(c => c.mapped);
  // The host can revoke a tool while its check is absent from the inventory.
  const selections = checks.map(c => c.selection);
  for (const {id} of selections) byId.delete(id);
  for (const old of byId.values())
    selections.push(selectionFor(old, request.tools, old));
  const reviewKey = digest([basis, claim.risk, mapped]);
  const review = challenges.get(claim.id);
  const fresh = review?.key === reviewKey ? review : undefined;
  const gaps: string[] = [];
  if (blocked) gaps.push('resolve dependencies');
  if (claim.confidence !== 'confirmed')
    gaps.push('resolve expectation from sources');
  if (!mapped.length) gaps.push('design a check');
  for (const c of mapped) {
    if (c.assertion !== 'correct')
      gaps.push(`${c.id}: assertion ${c.assertion}`);
    if (c.execution !== 'matched') {
      gaps.push(`${c.id}: ${c.execution}`);
      if (!c.tool && (c.execution === 'not-run' || c.execution === 'stale'))
        gaps.push(`${c.id}: need ${c.need}`);
    }
  }
  if (!fresh)
    gaps.push(review ? 'repeat stale challenge' : 'challenge the evidence');
  if (fresh?.outcome === 'gap') gaps.push('address challenge');
  if (fresh?.mode === 'self-review' && claim.risk === 'high')
    gaps.push('independent review required for high risk');
  let status = gaps.length ? 'unverified' : 'verified';
  if (
    mapped.some(
      c => c.execution === 'mismatch' || c.assertion === 'conflict',
    ) ||
    fresh?.outcome === 'gap'
  )
    status = 'revise';
  const fingerprint = digest([reviewKey, fresh, status]);

  const entry = {
    ...claim,
    checks: mapped,
    reviewKey,
    review: fresh ?? null,
    changed: previous.get(claim.id)?.fingerprint !== fingerprint,
    status,
    gaps,
  };

  return {entry, state: {id: claim.id, fingerprint, status}, selections};
}

function summarize(
  entries: ReturnType<typeof assessClaim>['entry'][],
  removed: string[],
) {
  const verified = entries.filter(c => c.status === 'verified').length;
  let verdict =
    verified === entries.length && !removed.length ? 'pass' : 'unverified';
  if (entries.some(c => c.status === 'revise')) verdict = 'revise';

  return {
    verdict,
    summary: {
      claims: entries.length,
      withChecks: entries.filter(c => c.checks.length).length,
      withCorrectAssertions: entries.filter(
        c =>
          c.checks.length &&
          c.checks.every(check => check.assertion === 'correct'),
      ).length,
      withCurrentResults: entries.filter(
        c => c.checks.length && c.checks.every(check => check.evidence),
      ).length,
      verified,
    },
  };
}

/** Prioritize urgent checks without running them before their prerequisites. */
function focusOrder(
  sequence: Claim[],
  entries: ReturnType<typeof assessClaim>['entry'][],
) {
  // Give prerequisites the priority of their most urgent consumer. Sequence
  // is already topological, so a stable sort keeps prerequisites first on ties.
  const rank = new Map(
    entries
      .filter(e => e.changed || e.status !== 'verified')
      .map((entry, index) => [entry.id, index]),
  );
  // Unchanged verified claims relay priority but stay out of the focus list.
  const pending = new Set(rank.keys());
  for (const claim of sequence.toReversed()) {
    const priority = rank.get(claim.id);
    if (priority === undefined) continue;
    for (const id of claim.dependsOn) {
      const current = rank.get(id);
      if (current === undefined || current > priority) rank.set(id, priority);
    }
  }
  const focus = sequence.flatMap(({id}) => {
    const priority = rank.get(id);
    return priority === undefined || !pending.has(id) ? [] : [{id, priority}];
  });
  return focus.sort((a, b) => a.priority - b.priority).map(entry => entry.id);
}

/** Reconcile a complete current claim inventory. A prior hash never proves a pass. */
export function plan(input: unknown) {
  const request = parseRequest(input);
  const {claims, previous, revision} = request;
  const states = new Map<string, State>();
  const sequence = ordered(claims);
  const supported = readiness(sequence);
  const snapshot: Snapshot[] = [];
  const entries = sequence.map(claim => {
    const {entry, state, selections} = assessClaim(
      claim,
      supported.has(claim.id),
      states,
      request,
    );
    states.set(state.id, state);
    snapshot.push({id: state.id, fingerprint: state.fingerprint, selections});
    return entry;
  });
  const removed = [...previous.keys()].filter(id => !claims.has(id));
  entries.sort(
    (a, b) =>
      Number(a.status === 'verified') - Number(b.status === 'verified') ||
      RISKS.indexOf(a.risk) - RISKS.indexOf(b.risk) ||
      Number(b.changed) - Number(a.changed),
  );
  // Keep missing IDs visible across replans until the host reviews the baseline.
  for (const [id, value] of previous) {
    if (claims.has(id)) continue;
    const selections = value.selections.map(old =>
      selectionFor(old, request.tools, old),
    );
    snapshot.push({...value, selections});
  }

  return {
    revision,
    ...summarize(entries, removed),
    removed,
    focus: focusOrder(sequence, entries),
    snapshot,
    entries,
  };
}
