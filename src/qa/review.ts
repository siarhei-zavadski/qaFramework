/** @fileoverview Ordered review sessions shared by the CLI and MCP. */

import {randomUUID} from 'node:crypto';
import {
  isRecord,
  isValue,
  parseConfidence,
  type Confidence,
  type Value,
} from '../model/values.ts';
import {ordered, readiness} from './dependencies.ts';

const prompts = {
  sources:
    'Inspect the workspace and available readers. Read linked issues, approved criteria, original tests and base contracts. Send {revision, sources:[{id,reference,version,available}], existing:boolean}. Set existing for supplied tests. Use available:false for missing sources.',
  requirements:
    'Extract independent criteria. Send {items:[{id,source,statement,confidence}]} with a source ID and confirmed, assumed, unknown or conflicting. If none are available, send {blocked:reason}.',
  claims:
    'Split criteria into testable effects. Cover every requirement. Send {items:[{id,requirement,statement,dependsOn:[]}]} with requirement and prerequisite IDs.',
  strategy:
    'Describe the behavior and how to distinguish a fault. Send {approach:text}.',
  risks:
    'Send {byClaim:{C1:{risk:"high",failure:text}}} for every claim. Use high, medium or low.',
  techniques:
    'Combine complementary methods. Include changed limits and adjacent values when relevant. Send {byClaim:{C1:text}} for every claim.',
  plan: 'Send {byClaim:{C1:[{id,input,need,expected}]}} for every claim. Use unique check IDs and text inputs. Include assertion only for a supplied test. Omit unknown expected values.',
  audit:
    'Audit the original tests. Send {spec,verify:[{id,input,expected}]} with claimIds on rules. For the same check ID, use the original plan assertion as verify.expected. For non-modelable tests send {direct:original findings}.',
  generate:
    'Send {} for the audited spec. Otherwise send {spec} with claimIds on rules. For effects outside the generator send {direct:reason}.',
  handoff:
    'Send {actual:{caseID:value},observationSource:text,suiteId,snapshotId} with the original run IDs. Omit unknown IDs for unbound evidence. Otherwise send {notRun:reason}. For direct checks send {byClaim:{C1:evidence}}.',
  analysis:
    'Review the spec and compare the results with each claim. Send {review:text,byClaim:{C1:finding or gap}}.',
  gaps: 'Check original assertions, uncovered rules, boundary neighbours, dependencies and run IDs. Send {retry:actionable gap} to repeat from strategy or {remaining:[unresolved reasons]} when further checks cannot help. Use [] only for no gaps.',
  report:
    'Apply the final checklist, change-judge last for changes. Send {review:evidence and conclusion}. Give counts and unresolved risks first. Completion confirms the sequence only.',
};

type Step = keyof typeof prompts;
type Data = Record<string, unknown>;

interface Source {
  id: string;
  reference: string;
  version?: string;
  available: boolean;
}

interface Requirement {
  id: string;
  source: string;
  statement: string;
  confidence: Confidence;
}

interface Claim {
  id: string;
  sourceIds: string[];
  statement: string;
  confidence: Confidence;
  dependsOn: string[];
}

interface Session {
  next: Step;
  revision: string;
  existing: boolean;
  sources: Source[];
  requirements: Requirement[];
  claims: Claim[];
  owners: Map<string, string>;
  priorMismatchAttempts: number;
  plannedAssertions?: Map<string, Value>;
  planConflict?: boolean;
  omittedPlanAssertions?: boolean;
  priorAuditGaps: Set<string>;
  observationGaps: Map<string, Set<string>>;
  originalAudit?: Data;
  originalAuditId?: string;
  latestAudit?: Data;
  generation?: Data;
  execution?: Data;
  risks: Map<string, string>;
  techniques: Map<string, string>;
  spec?: Data;
  snapshotId?: string;
  suiteId?: string;
  remaining: string[];
}

function record(value: unknown, name: string) {
  if (!isRecord(value)) throw new Error(name + ': expected an object');
  return value;
}

function text(value: unknown, name: string) {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value)
    throw new Error(name + ': expected nonempty text without outer spaces');
  return value;
}

function list(value: unknown, name: string): unknown[] {
  if (!Array.isArray(value) || !value.length)
    throw new Error(name + ': expected a nonempty array');
  return value;
}

function strings(value: unknown, name: string) {
  if (!Array.isArray(value)) throw new Error(name + ': expected an array');
  return value.map(item => text(item, name));
}

function keys(data: Data, allowed: string[]) {
  for (const key of Object.keys(data))
    if (!allowed.includes(key)) throw new Error('Unexpected field: ' + key);
}

function items(value: unknown) {
  const ids = new Set<string>();
  return list(value, 'items').map(raw => {
    const row = record(raw, 'item');
    const id = text(row.id, 'id');
    if (ids.has(id)) throw new Error('Duplicate id: ' + id);
    ids.add(id);
    return {row, id};
  });
}

function byClaim(s: Session, value: unknown) {
  const rows = record(value, 'byClaim');
  keys(
    rows,
    s.claims.map(c => c.id),
  );
  return s.claims.map(claim => {
    if (!Object.hasOwn(rows, claim.id))
      throw new Error('Missing claim: ' + claim.id);
    return {claim, value: rows[claim.id]};
  });
}

function criteria(s: Session, value: unknown) {
  return items(value).map(({row, id}) => {
    const source = s.sources.find(src => src.id === row.source);
    if (!source?.available) throw new Error(id + ': need an available source');
    const confidence = parseConfidence(row.confidence, id);
    return {
      id,
      source: source.id,
      confidence,
      statement: text(row.statement, id),
    };
  });
}

function effects(s: Session, value: unknown) {
  const missing = new Set(s.requirements.map(r => r.id));
  s.owners = new Map();
  const claims = items(value).map(({row, id}) => {
    keys(row, ['id', 'requirement', 'statement', 'dependsOn']);
    const req = s.requirements.find(r => r.id === row.requirement);
    if (!req) throw new Error(id + ': unknown requirement');
    missing.delete(req.id);
    s.owners.set(id, req.id);
    const dependsOn = strings(row.dependsOn, 'dependsOn');
    if (new Set(dependsOn).size !== dependsOn.length)
      throw new Error(id + ': duplicate dependency');
    return {
      id,
      sourceIds: [req.source],
      statement: text(row.statement, id),
      confidence: req.confidence,
      dependsOn,
    };
  });
  if (missing.size)
    throw new Error('Missing requirements: ' + [...missing].join(', '));
  return ordered(new Map(claims.map(c => [c.id, c])));
}

function reviewSpec(s: Session, value: unknown) {
  const spec = record(value, 'spec');
  const ids = new Set(s.claims.map(claim => claim.id));
  if (Array.isArray(spec.rules)) {
    for (const rule of spec.rules) {
      if (!isRecord(rule) || !Array.isArray(rule.claimIds)) continue;
      for (const id of rule.claimIds)
        if (!ids.has(id)) throw new Error('Unknown claim in spec: ' + id);
    }
  }
  return spec;
}

function buildPlan(s: Session, data: Data) {
  const assertions = new Map<string, Value>();
  const claims = byClaim(s, data.byClaim).map(({claim, value}) => ({
    id: claim.id,
    statement: claim.statement,
    source: claim.sourceIds[0],
    confidence: claim.confidence,
    dependsOn: claim.dependsOn,
    risk: s.risks.get(claim.id),
    checks: list(value, claim.id).map(item => {
      const row = record(item, 'check');
      keys(row, ['id', 'input', 'need', 'expected', 'assertion']);
      if (!s.existing && Object.hasOwn(row, 'assertion'))
        throw new Error('assertion requires a supplied test');
      if (isValue(row.assertion))
        assertions.set(text(row.id, 'check.id'), row.assertion);
      return {
        ...row,
        input: text(row.input, 'input'),
        technique: s.techniques.get(claim.id),
      };
    }),
  }));
  s.plannedAssertions = assertions;
  return {revision: s.revision, claims};
}

/** Plan inputs are free text. Only check IDs link the supplied assertions. */
function auditCases(s: Session, value: unknown) {
  const cases = list(value, 'verify');
  const missing = new Set(s.plannedAssertions?.keys());
  for (const raw of cases) {
    const row = record(raw, 'verify');
    if (typeof row.id !== 'string') continue;
    missing.delete(row.id);
    if (row.expected === undefined) continue;
    const assertion = s.plannedAssertions?.get(row.id);
    if (assertion !== undefined && assertion !== row.expected)
      throw new Error(
        row.id + ': verify.expected differs from the plan assertion',
      );
  }
  if (missing.size) s.omittedPlanAssertions = true;
  return cases;
}

/** An unsupported effect blocks its whole requirement, including dependents. */
function sourceSummary(s: Session) {
  const ready = readiness(s.claims);
  const blocked = new Set<string>();
  for (const [claim, requirement] of s.owners)
    if (!ready.has(claim)) blocked.add(requirement);
  return {
    requirements: s.requirements.length,
    readyRequirements: s.requirements.length - blocked.size,
    claims: s.claims.length,
    readyClaims: ready.size,
    unavailableSources: s.sources.filter(source => !source.available).length,
  };
}

/** Keep counts even when the worker omits details. Never carry the full suite. */
function inventory(result: Data) {
  const counts = record(result.counts, 'counts');
  return {
    cases: counts.cases,
    totalClaims: counts.totalClaims,
    mappedClaims: counts.mappedClaims,
    unmappedCases: counts.unmappedCases,
    totalTuples: counts.totalTuples,
    excludedTuples: counts.excludedTuples,
    uncovered: counts.uncovered,
    totalRules: counts.totalRules,
    uncoveredRules: counts.uncoveredRules,
    boundaryPoints: counts.boundaryPoints,
    missedBoundaries: counts.missedBoundaries,
    skippedEdges: counts.skippedEdges,
    warnings: counts.warnings,
    ...(result.truncated === true && {detailsOmitted: true}),
  };
}

function auditGaps(evidence?: Data, earlier = false) {
  if (!evidence) return [];
  const issues: string[] = [];
  if (evidence.conflicts) issues.push('conflicts');
  if (evidence.unresolved) issues.push('unresolved assertions');
  if (evidence.skipped) issues.push('skipped cases');
  if (evidence.unmappedCases || evidence.mappedClaims !== evidence.totalClaims)
    issues.push('unmapped cases or claims');
  if (
    evidence.uncoveredRules ||
    (evidence.rulesWithoutCorrectAssertionsCount &&
      !evidence.conflicts &&
      !evidence.unresolved)
  )
    issues.push('rules without correct assertions');
  if (evidence.uncovered || evidence.missedBoundaries || evidence.skippedEdges)
    issues.push('tuple or boundary gaps');
  const gaps: string[] = [];
  if (earlier)
    for (const issue of issues)
      gaps.push(`Review ${issue} from earlier audits`);
  else if (issues.length) gaps.push('Review gaps in the supplied tests');
  if (evidence.detailsOmitted) gaps.push('Inspect the omitted audit output');
  return gaps;
}

/** Only a complete, bound comparison can close gaps for this exact suite. */
function rememberObservations(s: Session, retry: boolean) {
  const {execution, snapshotId} = s;
  if (!snapshotId || !execution?.binding) return;
  const missing = execution.unobserved || execution.inconclusive;
  const bound = execution.binding === 'matched';
  if (bound && !missing) {
    s.observationGaps.delete(snapshotId);
    return;
  }
  if (!retry) return;
  const gaps = new Set(s.observationGaps.get(snapshotId));
  if (!bound)
    gaps.add(
      execution.mismatches
        ? 'Review unbound mismatches from earlier attempts'
        : 'Review unbound observations from earlier attempts',
    );
  if (missing)
    gaps.add(
      'Review missing or inconclusive observations from earlier attempts',
    );
  s.observationGaps.set(snapshotId, gaps);
}

/** Audit problems stay separate from the outcome of any generated case. */
function rememberAudit(s: Session, result: Data) {
  const summary = record(result.summary, 'audit summary');
  const assertions = record(result.assertions, 'assertions');
  const evidence = {...inventory(result), ...summary, ...assertions};
  const id = text(result.snapshotId, 'audit snapshotId');
  if (!s.originalAudit) {
    s.originalAudit = evidence;
    s.originalAuditId = id;
  }
  s.latestAudit = id === s.originalAuditId ? s.originalAudit : evidence;
  s.remaining = [...s.remaining, ...auditGaps(evidence)];
}

/** Execute the expensive calculation in the host's bounded worker. */
type Calculate = (request: Data) => Data;

function advance(s: Session, data: Data, calculate: Calculate) {
  function next(step: Step, result?: unknown) {
    if (step === 'generate') s.plannedAssertions = undefined;
    s.next = step;
    return {next: step, instruction: prompts[step], result};
  }
  const input = {revision: s.revision, sources: s.sources, claims: s.claims};
  switch (s.next) {
    case 'sources':
      keys(data, ['revision', 'existing', 'sources']);
      s.revision = text(data.revision, 'revision');
      if (typeof data.existing !== 'boolean')
        throw new Error('Declare existing tests');
      s.existing = data.existing;
      s.sources = items(data.sources).map(({row, id}) => {
        if (typeof row.available !== 'boolean')
          throw new Error(id + ': declare availability');
        const version = row.available
          ? text(row.version, 'version')
          : undefined;
        return {
          id,
          reference: text(row.reference, 'reference'),
          version,
          available: row.available,
        };
      });
      return next('requirements');
    case 'requirements':
      if (Object.hasOwn(data, 'blocked')) {
        keys(data, ['blocked']);
        return {status: 'blocked', reason: text(data.blocked, 'blocked')};
      }
      keys(data, ['items']);
      s.requirements = criteria(s, data.items);
      return next('claims');
    case 'claims':
      keys(data, ['items']);
      s.claims = effects(s, data.items);
      return next(
        'strategy',
        s.claims.map(c => c.id),
      );
    case 'strategy': {
      keys(data, ['approach']);
      const ready = readiness(s.claims);
      s.remaining = [
        ...(s.priorMismatchAttempts
          ? ['Review mismatches from earlier attempts']
          : []),
        ...auditGaps(s.originalAudit),
        ...s.sources
          .filter(source => !source.available)
          .map(source => 'Missing source: ' + source.id),
        ...s.claims
          .filter(c => !ready.has(c.id))
          .map(c => 'Unconfirmed: ' + c.id),
      ];
      text(data.approach, 'approach');
      return next('risks');
    }
    case 'risks':
      keys(data, ['byClaim']);
      s.risks = new Map(
        byClaim(s, data.byClaim).map(({claim, value}) => {
          const row = record(value, claim.id);
          text(row.failure, 'failure');
          const risk = text(row.risk, 'risk');
          if (!['low', 'medium', 'high'].includes(risk))
            throw new Error('Unknown risk');
          return [claim.id, risk];
        }),
      );
      return next('techniques');
    case 'techniques':
      keys(data, ['byClaim']);
      s.techniques = new Map(
        byClaim(s, data.byClaim).map(({claim, value}) => [
          claim.id,
          text(value, claim.id),
        ]),
      );
      return next('plan');
    case 'plan': {
      keys(data, ['byClaim']);
      const result = calculate(buildPlan(s, data));
      // This plan has no execution or challenge. Only a supplied assertion
      // can trigger revision. A later model cannot clear that conflict.
      if (result.verdict === 'revise') s.planConflict = true;
      return next(s.existing ? 'audit' : 'generate', result.summary);
    }
    case 'audit': {
      if (Object.hasOwn(data, 'direct')) {
        keys(data, ['direct']);
        text(data.direct, 'direct');
        s.latestAudit = {mode: 'direct'};
        s.originalAudit ??= s.latestAudit;
        return next('generate');
      }
      keys(data, ['spec', 'verify']);
      s.spec = reviewSpec(s, data.spec);
      const audit = calculate({
        ...input,
        spec: s.spec,
        verify: auditCases(s, data.verify),
      });
      rememberAudit(s, audit);
      return next('generate', audit);
    }
    case 'generate': {
      if (!s.spec && Object.hasOwn(data, 'direct')) {
        keys(data, ['direct']);
        const reason = text(data.direct, 'direct');
        s.generation = {mode: 'direct'};
        return next('handoff', {generation: 'outside the model', reason});
      }
      keys(data, s.spec ? [] : ['spec']);
      s.spec = s.spec ?? reviewSpec(s, data.spec);
      const result = calculate({...input, spec: s.spec});
      const generated = inventory(result);
      s.generation = generated;
      if (generated.missedBoundaries || generated.skippedEdges)
        s.remaining = [
          ...s.remaining,
          'Inspect missing or skipped boundary neighbours',
        ];
      if (generated.uncovered || generated.uncoveredRules)
        s.remaining = [...s.remaining, 'Inspect uncovered tuples or rules'];
      if (Array.isArray(result.gaps))
        s.remaining = [...s.remaining, ...strings(result.gaps, 'gaps')];
      if (result.truncated)
        s.remaining = [...s.remaining, 'Inspect the omitted generation output'];
      s.snapshotId = text(result.snapshotId, 'snapshotId');
      s.suiteId = text(result.suiteId, 'suiteId');
      return next('handoff', result);
    }
    case 'handoff': {
      if (Object.hasOwn(data, 'notRun')) {
        keys(data, ['notRun']);
        s.remaining = [
          ...s.remaining,
          'Not run: ' + text(data.notRun, 'notRun'),
        ];
        s.execution = {status: 'not-run'};
        return next('analysis', {execution: 'not run'});
      }
      if (!s.spec) {
        keys(data, ['byClaim']);
        for (const {claim, value} of byClaim(s, data.byClaim))
          text(value, claim.id);
        s.execution = {status: 'direct'};
        return next('analysis', {evidence: 'direct'});
      }
      keys(data, ['actual', 'observationSource', 'suiteId', 'snapshotId']);
      // Only the producer can supply the IDs that accompanied the observations.
      if (data.suiteId !== undefined && data.suiteId !== s.suiteId)
        throw new Error('suiteId mismatch');
      if (data.snapshotId !== undefined && data.snapshotId !== s.snapshotId)
        throw new Error('snapshotId mismatch');
      const actual = record(data.actual, 'actual');
      if (!Object.keys(actual).length)
        throw new Error('Supply observations or notRun');
      const result = calculate({
        ...input,
        spec: s.spec,
        suiteId: data.suiteId,
        snapshotId: data.snapshotId,
        actual,
        observationSource: text(data.observationSource, 'observationSource'),
        view: 'summary',
      });
      const summary = record(result.summary, 'summary');
      const decisive =
        result.binding === 'matched' &&
        typeof summary.matched === 'number' &&
        typeof summary.mismatches === 'number'
          ? summary.matched + summary.mismatches
          : 0;
      s.execution = {binding: result.binding, decisive, ...summary};
      if (result.binding !== 'matched')
        s.remaining = [...s.remaining, 'Unbound observations'];
      if (summary.mismatches)
        s.remaining = [...s.remaining, 'Observed mismatches'];
      if (result.reason === 'response-limit')
        s.remaining = [...s.remaining, 'Inspect the omitted comparison output'];
      if (summary.unobserved || summary.inconclusive)
        s.remaining = [...s.remaining, 'Missing or inconclusive observations'];
      return next('analysis', result);
    }
    case 'analysis':
      keys(data, ['review', 'byClaim']);
      text(data.review, 'review');
      for (const {claim, value} of byClaim(s, data.byClaim))
        text(value, claim.id);
      return next('gaps');
    case 'gaps': {
      const retry = Object.hasOwn(data, 'retry');
      keys(data, retry ? ['retry'] : ['remaining']);
      if (retry) text(data.retry, 'retry');
      const remaining = retry ? [] : strings(data.remaining, 'remaining');
      rememberObservations(s, retry);
      if (retry) {
        if (s.execution?.binding === 'matched' && s.execution.mismatches)
          s.priorMismatchAttempts++;
        if (s.latestAudit !== s.originalAudit)
          for (const gap of auditGaps(s.latestAudit, true))
            s.priorAuditGaps.add(gap);
        s.latestAudit = undefined;
        s.generation = undefined;
        s.execution = undefined;
        s.spec = undefined;
        s.suiteId = undefined;
        s.snapshotId = undefined;
        s.remaining = [];
        return next('strategy');
      }
      s.remaining = [
        ...new Set([
          ...(s.planConflict
            ? ['Review conflicting assertions in the plan']
            : []),
          ...(s.omittedPlanAssertions
            ? ['Review plan assertions omitted from an audit']
            : []),
          ...s.priorAuditGaps,
          ...Array.from(s.observationGaps.values()).flatMap(gaps => [...gaps]),
          ...s.remaining,
          ...remaining,
        ]),
      ];
      return next('report', s.remaining);
    }
    case 'report':
      keys(data, ['review']);
      text(data.review, 'review');
      return {
        status: 'complete',
        revision: s.revision,
        // Keep the full list at the gaps step. MCP can bound either reply.
        remaining: s.remaining.slice(0, 5),
        omittedRemaining: Math.max(0, s.remaining.length - 5),
        summary: {
          sources: sourceSummary(s),
          priorMismatchAttempts: s.priorMismatchAttempts,
          originalAudit: s.originalAudit,
          ...(s.latestAudit !== s.originalAudit && {
            latestAudit: s.latestAudit,
          }),
          generation: s.generation,
          execution: s.execution,
        },
        scope:
          'Step order only. Check the evidence before any product verdict.',
      };
  }
}

/** Consume each token once. Failed requests leave the last valid step intact. */
export class Reviews {
  private readonly pending = new Map<string, Session>();

  get active() {
    return this.pending.size;
  }

  /** Keep concurrent runs isolated and rotate tokens only after validation. */
  submit(request: unknown, calculate: Calculate) {
    const args = record(request, 'review');
    const token = randomUUID();
    if (args.step === 'start') {
      keys(args, ['step']);
      this.pending.set(token, {
        next: 'sources',
        revision: '',
        existing: false,
        sources: [],
        requirements: [],
        claims: [],
        owners: new Map(),
        priorMismatchAttempts: 0,
        priorAuditGaps: new Set(),
        observationGaps: new Map(),
        risks: new Map(),
        techniques: new Map(),
        remaining: [],
      });
      return {token, next: 'sources', instruction: prompts.sources};
    }
    keys(args, ['step', 'token', 'data']);
    const previous = text(args.token, 'token');
    const current = this.pending.get(previous);
    if (!current) throw new Error('Unknown or consumed review token');
    if (args.step !== current.next)
      throw new Error('Expected step: ' + current.next);
    const session = {...current};
    const reply = advance(session, record(args.data, 'data'), calculate);
    this.pending.delete(previous);
    if ('status' in reply) return reply;
    this.pending.set(token, session);
    return {token, ...reply};
  }
}
