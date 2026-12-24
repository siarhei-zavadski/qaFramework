/** @fileoverview Stateless QA evidence for an external consumer. */
import {createHash} from 'node:crypto';
import {isRecord, parseConfidence} from '../model/values.ts';
import {VERSION} from '../version.ts';
import {audit} from './audit.ts';
import {check, GENERATOR_REVISION} from './compare.ts';
import {readiness} from './dependencies.ts';

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function text(value: unknown, name: string) {
  if (typeof value !== 'string' || !value.trim())
    throw new Error('Invalid ' + name);
  return value;
}

function identifier(value: unknown, name: string) {
  const id = text(value, name);
  if (id !== id.trim()) throw new Error(name + ': remove outer spaces');
  return id;
}

function record(value: unknown, keys: string[]) {
  if (!isRecord(value)) throw new Error('Expected an object');
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error('Unsupported field: ' + key);
  }
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Expected an array');
  return value;
}

function ids(value: unknown) {
  const values = list(value).map(v => identifier(v, 'ID'));
  if (new Set(values).size !== values.length) throw new Error('Duplicate ID');
  return values;
}

function metadata(input: Record<string, unknown>, gaps: Set<string>) {
  const sources = list(input.sources === undefined ? [] : input.sources).map(
    raw => {
      const s = record(raw, ['id', 'version', 'available', 'reference']);
      const id = identifier(s.id, 'source ID');
      if (typeof s.available !== 'boolean')
        throw new Error('Expected source availability');
      if (!s.available) gaps.add('Unavailable source: ' + id);
      if (s.version === undefined) gaps.add('Missing source version: ' + id);
      return {
        id,
        available: s.available,
        version:
          s.version === undefined ? undefined : text(s.version, 'version'),
        reference:
          s.reference === undefined
            ? undefined
            : text(s.reference, 'reference'),
      };
    },
  );
  const known = new Set(ids(sources.map(s => s.id)));
  if (!known.size) gaps.add('No sources supplied');
  const claims = list(input.claims === undefined ? [] : input.claims).map(
    raw => {
      const c = record(raw, [
        'id',
        'statement',
        'sourceIds',
        'confidence',
        'dependsOn',
      ]);
      const id = identifier(c.id, 'claim ID');
      const sourceIds = ids(c.sourceIds);
      for (const key of sourceIds) {
        if (!known.has(key)) throw new Error('Unknown source: ' + key);
      }
      if (!sourceIds.length) gaps.add('No source for claim: ' + id);
      const confidence = parseConfidence(c.confidence, id);
      if (confidence !== 'confirmed') gaps.add('Unconfirmed claim: ' + id);
      return {
        id,
        sourceIds,
        confidence,
        statement: text(c.statement, 'statement'),
        dependsOn: ids(c.dependsOn === undefined ? [] : c.dependsOn),
      };
    },
  );
  const claimIds = new Set(ids(claims.map(c => c.id)));
  if (!claimIds.size) gaps.add('No claims supplied');
  const available = new Set(
    sources.filter(s => s.available && s.version !== undefined).map(s => s.id),
  );
  const confirmed = readiness(
    claims,
    c => c.sourceIds.length > 0 && c.sourceIds.every(id => available.has(id)),
  );
  for (const c of claims) {
    if (c.confidence === 'confirmed' && !confirmed.has(c.id))
      gaps.add('Unsupported claim: ' + c.id);
  }
  return {sources, claims, claimIds, confirmed};
}

/** Build only from validated input and results. No lookup by hash. */
export function handoff(value: unknown, limit?: number) {
  const input = record(value, [
    'spec',
    'verify',
    'revision',
    'sources',
    'claims',
    'actual',
    'suiteId',
    'observationSource',
    'snapshotId',
    'view',
    'caseIds',
  ]);
  const {spec, verify, actual = {}, suiteId, view = 'full'} = input;
  if (!isRecord(spec) || !isRecord(actual))
    throw new Error('Invalid spec or actual');
  if (typeof view !== 'string' || !['full', 'summary', 'select'].includes(view))
    throw new Error('Invalid view');
  const selection = new Set(view === 'select' ? ids(input.caseIds) : []);
  if (view === 'select' ? !selection.size : input.caseIds !== undefined)
    throw new Error('Use nonempty caseIds only for select');
  const gaps = new Set<string>();
  const {sources, claims, claimIds, confirmed} = metadata(input, gaps);
  const revision =
    input.revision === undefined ? undefined : text(input.revision, 'revision');
  if (!revision) gaps.add('Unknown revision');
  const auditing = verify !== undefined;
  if (
    auditing &&
    (input.actual !== undefined ||
      suiteId !== undefined ||
      input.observationSource !== undefined)
  )
    throw new Error('Audit cannot include observations or suiteId');
  const result = auditing
    ? audit({spec, verify}, limit, confirmed)
    : check({spec, revision, actual, suiteId}, limit, confirmed);
  const verifyId = auditing ? hash(verify) : undefined;
  const snapshot = {
    schemaVersion: 1,
    generatorVersion: VERSION,
    generatorRevision: GENERATOR_REVISION,
    revision,
    operation: auditing ? 'audit' : 'generate',
    sources,
    claims,
    spec,
    ...('cases' in result ? {suiteId: result.suiteId} : {verify, verifyId}),
  };
  const snapshotId = hash(snapshot);
  if (input.snapshotId !== undefined && input.snapshotId !== snapshotId)
    throw new Error('Snapshot mismatch');
  const rows =
    'cases' in result
      ? result.cases
      : list(verify).map(row => {
          if (!isRecord(row)) throw new Error('Invalid case');
          return {...row, id: identifier(row.id, 'case ID')};
        });
  const allIds = new Set(rows.map(row => row.id));
  for (const id of selection)
    if (!allIds.has(id)) throw new Error('Unknown case: ' + id);
  // The trace omits uncovered rules. Check all references before counting hits.
  if (Array.isArray(spec.rules)) {
    for (const rule of spec.rules) {
      if (!isRecord(rule) || !Array.isArray(rule.claimIds)) continue;
      for (const id of rule.claimIds)
        if (!claimIds.has(id)) gaps.add('Unresolved claim: ' + id);
    }
  }
  const linked = 'cases' in result ? result.cases : result.trace;
  const mapped = new Set<string>();
  const used = new Set<string>();
  for (const row of linked) {
    for (const id of row.claimIds ?? []) {
      if (claimIds.has(id)) {
        mapped.add(row.id);
        used.add(id);
      }
    }
  }
  const unmappedCases = rows.length - mapped.size;
  if (unmappedCases)
    gaps.add('Cases without resolved claims: ' + unmappedCases);
  if ('cases' in result) {
    const unlinked = result.cases.filter(
      row => !row.valid && !row.claimIds?.length,
    ).length;
    if (unlinked) gaps.add('Negative cases without claim IDs: ' + unlinked);
  }
  for (const id of claimIds)
    if (!used.has(id)) gaps.add('No case for claim: ' + id);
  const source =
    input.observationSource === undefined
      ? null
      : text(input.observationSource, 'observationSource');
  const observations = Object.entries(actual).map(([id, value]) => ({
    id,
    value,
    source,
    revision: revision ?? null,
  }));
  if (observations.length && !source) gaps.add('Missing observation source');
  if (observations.length && !suiteId) gaps.add('Unbound observations');
  if (observations.length && input.snapshotId === undefined)
    gaps.add('Observation snapshot not supplied');
  const {coverage, findings, summary} = result;
  const counts = {
    cases: rows.length,
    totalTuples: coverage.totalTuples,
    excludedTuples: coverage.excludedTuples,
    boundaryPoints: coverage.boundaryNeighbours.total,
    missedBoundaries:
      coverage.boundaryNeighbours.total - coverage.boundaryNeighbours.covered,
    skippedEdges: coverage.boundaryNeighbours.skipped,
    totalRules: coverage.totalRules,
    totalClaims: claimIds.size,
    mappedClaims: used.size,
    supportedClaims: confirmed.size,
    unmappedCases,
    observations: observations.length,
    findings: findings.length,
    gaps: gaps.size,
    uncovered: coverage.uncoveredCount,
    uncoveredRules: coverage.uncoveredRules.length,
    errors: findings.filter(f => f.severity === 'error').length,
    warnings: findings.filter(f => f.severity === 'warning').length,
    findingGaps: findings.filter(f => f.severity === 'gap').length,
  };
  const idle = auditing ? 'audit-only' : 'not-run';
  const suiteBinding = 'cases' in result ? (result.binding ?? idle) : idle;
  const snapshotBinding = !observations.length
    ? idle
    : input.snapshotId === undefined
      ? 'unbound'
      : 'matched';
  const common = {
    suiteBinding,
    snapshotBinding,
    binding: snapshotBinding === 'matched' ? suiteBinding : snapshotBinding,
    schemaVersion: 1,
    snapshotId,
    operation: snapshot.operation,
    generatorVersion: VERSION,
    revision: revision ?? null,
    counts,
    summary,
    ...('cases' in result
      ? {suiteId: result.suiteId}
      : {
          verifyId,
          assertions: {
            correct: result.assertions.correct,
            unresolved: result.assertions.unresolved,
            rulesWithCorrectAssertions:
              result.assertions.rulesWithCorrectAssertions,
            rulesWithoutCorrectAssertionsCount:
              result.assertions.rulesWithoutCorrectAssertions.length,
          },
        }),
  };
  const full = {
    ...common,
    view: 'full',
    truncated: coverage.uncoveredCount > coverage.uncovered.length,
    snapshot,
    result,
    observations,
    gaps: [...gaps],
  };
  const omitted = [
    'snapshot',
    'coverage details',
    'case details',
    'observations',
    'findings',
    'gaps',
  ];
  const minimal = {...common, view: 'summary', truncated: true, omitted};
  if (view === 'full') return {full, output: full, minimal};
  if (view === 'summary')
    return {
      full,
      output: {
        ...minimal,
        omitted: omitted.slice(0, 4),
        findings,
        gaps: [...gaps],
      },
      minimal,
    };
  const output = {
    ...common,
    view,
    truncated: true,
    omitted: ['snapshot', 'coverage details', 'unselected records'],
    cases: rows.filter(row => selection.has(row.id)),
    observations: observations.filter(row => selection.has(row.id)),
    findings: findings.filter(f => f.id === undefined || selection.has(f.id)),
    ...('trace' in result && {
      trace: result.trace.filter(row => selection.has(row.id)),
    }),
    gaps: [...gaps],
  };
  return {full, output, minimal};
}

/** Stop before serializing arbitrarily large repeated case values. */
export function boundedHandoff(value: unknown, limit: number) {
  const {output, minimal} = handoff(value, limit);
  const overflow = new Error('response-limit');
  let remaining = limit;
  try {
    if (output.view === 'full' && output.truncated) throw overflow;
    const json = JSON.stringify(output, function (key, item: unknown) {
      // Object keys repeat on every input. Array indices are never serialized.
      if (!Array.isArray(this)) remaining -= key.length;
      remaining -= typeof item === 'string' ? item.length : 1;
      if (remaining < 0) throw overflow;
      return item;
    });
    if (json.length <= limit) return json;
  } catch (error) {
    if (error !== overflow) throw error;
  }
  const fallback = JSON.stringify({
    ...minimal,
    revision: undefined,
    omitted: [...minimal.omitted, 'revision'],
    reason: 'response-limit',
  });
  if (fallback.length > limit)
    throw new Error('Limit too small for handoff counts');
  return fallback;
}
