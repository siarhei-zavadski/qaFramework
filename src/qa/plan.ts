/** @fileoverview Evidence ledger for a host model. No tool execution or persistent state. */

import {createHash} from 'node:crypto';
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

function parseCheck(value: unknown) {
  const c = object(
    value,
    ['id', 'technique', 'need', 'expected', 'assertion', 'input'],
    'check',
  );
  for (const field of ['expected', 'assertion']) {
    if (c[field] !== undefined && !isValue(c[field]))
      throw new Error(`check.${field}: expected a scalar`);
  }
  return {
    id: text(c.id, 'check.id'),
    technique: text(c.technique, 'technique'),
    need: text(c.need, 'need'),
    ...(c.input !== undefined && {input: text(c.input, 'check.input')}),
    expected: isValue(c.expected) ? c.expected : undefined,
    assertion: isValue(c.assertion) ? c.assertion : undefined,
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
  if (!isValue(result.actual))
    throw new Error('result.actual: supply an observed scalar');
  return {
    id: text(result.id, 'result.id'),
    key: text(result.key, 'result.key'),
    actual: result.actual,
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

/** Dependencies precede consumers. Reject missing or cyclic references. */
export function ordered<T extends {id: string; dependsOn: string[]}>(
  claims: Map<string, T>,
): T[] {
  const done = new Set<string>();
  const result: T[] = [];
  for (const claim of claims.values()) {
    for (const id of claim.dependsOn)
      if (!claims.has(id))
        throw new Error(`${claim.id}: unknown dependency ${id}`);
  }
  while (result.length < claims.size) {
    const start = result.length;
    for (const claim of claims.values()) {
      if (done.has(claim.id) || !claim.dependsOn.every(id => done.has(id)))
        continue;
      result.push(claim);
      done.add(claim.id);
    }
    if (start === result.length) throw new Error('dependsOn: cycle');
  }
  return result;
}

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
  const tools = [
    ...unique(
      list(req.capabilities, 'capabilities').map(parseCapability),
      'capabilities',
    ).values(),
  ]
    .filter(t => t.authorized)
    .sort((a, b) => Number(b.readOnly) - Number(a.readOnly));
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
      const value = object(item, ['id', 'fingerprint'], 'previous');
      return {
        id: text(value.id, 'previous.id'),
        fingerprint: text(value.fingerprint, 'previous.fingerprint'),
      };
    }),
    'previous',
  );

  return {revision, claims, tools, results, challenges, previous};
}

interface Request extends ReturnType<typeof parseRequest> {}

/** A matching assertion is independent of evidence that the check ran. */
function assessCheck(
  check: ReturnType<typeof parseCheck>,
  basis: string,
  confirmed: boolean,
  {tools, results}: Request,
) {
  const key = digest([basis, check]);
  const result = results.get(check.id);
  const current = result?.key === key ? result : undefined;
  const tool = tools.find(t => t.provides.includes(check.need));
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
    ...check,
    key,
    tool: tool?.id ?? null,
    ...(check.assertion !== undefined && {declared: check.assertion}),
    assertion,
    execution,
    ...(current && {actual: current.actual, evidence: current.evidence}),
  };
}

function assessClaim(
  claim: Claim,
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

  const mapped = claim.checks.map(check =>
    assessCheck(check, basis, claim.confidence === 'confirmed', request),
  );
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

  return {entry, state: {id: claim.id, fingerprint, status}};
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

/** Reconcile a complete current claim inventory. A prior hash never proves a pass. */
export function plan(input: unknown) {
  const request = parseRequest(input);
  const {claims, previous, revision} = request;
  const states = new Map<string, State>();
  const entries = ordered(claims).map(claim => {
    const {entry, state} = assessClaim(claim, states, request);
    states.set(state.id, state);
    return entry;
  });
  const removed = [...previous.keys()].filter(id => !claims.has(id));
  entries.sort(
    (a, b) =>
      Number(a.status === 'verified') - Number(b.status === 'verified') ||
      RISKS.indexOf(a.risk) - RISKS.indexOf(b.risk) ||
      Number(b.changed) - Number(a.changed),
  );
  const snapshot = [...states.values()].map(({id, fingerprint}) => ({
    id,
    fingerprint,
  }));
  // Keep missing IDs visible across replans until the host reviews the baseline.
  for (const [id, value] of previous) if (!claims.has(id)) snapshot.push(value);

  return {
    revision,
    ...summarize(entries, removed),
    removed,
    focus: entries
      .filter(e => e.changed || e.status !== 'verified')
      .map(e => e.id),
    snapshot,
    entries,
  };
}
