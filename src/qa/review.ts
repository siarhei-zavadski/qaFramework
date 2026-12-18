/** @fileoverview Ordered review sessions shared by the CLI and MCP. */

import {randomUUID} from 'node:crypto';
import {isRecord, parseConfidence, type Confidence} from '../model/values.ts';
import {ordered} from './dependencies.ts';

const prompts = {
  sources:
    'Read linked issues, acceptance criteria and applicable base contracts. Send {revision, sources:[{id,reference,version,available}], existing:boolean}. Set existing for supplied tests. Use available:false for missing sources.',
  requirements:
    'Extract independent criteria. Send {items:[{id,source,statement,confidence}]} with a source ID and confirmed, assumed, unknown or conflicting. If none are available, send {blocked:reason}.',
  claims:
    'Split criteria into testable effects. Cover every requirement. Send {items:[{id,requirement,statement,dependsOn:[]}]} with requirement and prerequisite IDs.',
  strategy:
    'Describe the behavior and how to distinguish a fault. Send {approach:text}.',
  risks:
    'Send {byClaim:{C1:{risk:"high",failure:text}}} for every claim. Use high, medium or low.',
  techniques:
    'Choose methods for each failure. Send {byClaim:{C1:text}} for every claim.',
  plan: 'Send {byClaim:{C1:[{id,input,need,expected}]}} for every claim. Use unique check IDs and text inputs. Include assertion only for a supplied test. Omit unknown expected values.',
  audit:
    'Audit the original tests. Send {spec,verify:[{id,input,expected}]} with claimIds on rules. For non-modelable tests send {direct:original findings}.',
  generate:
    'Send {} for the audited spec. Otherwise send {spec} with claimIds on rules. For effects outside the generator send {direct:reason}.',
  handoff:
    'Send {actual:{caseID:value},observationSource:text} for observed cases or {notRun:reason}. For direct checks send {byClaim:{C1:evidence}}.',
  analysis:
    'Review the spec and compare the results with each claim. Send {review:text,byClaim:{C1:finding or gap}}.',
  gaps: 'Challenge the result. Send {retry:actionable gap} to repeat from strategy or {remaining:[unresolved reasons]} when further checks cannot help. Use [] only for no gaps.',
  report:
    'Apply the final checklist, change-judge last for changes. Send {review:evidence and conclusion}. Completion confirms the sequence only.',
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
  const claims = items(value).map(({row, id}) => {
    const req = s.requirements.find(r => r.id === row.requirement);
    if (!req) throw new Error(id + ': unknown requirement');
    missing.delete(req.id);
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
      return {
        ...row,
        input: text(row.input, 'input'),
        technique: s.techniques.get(claim.id),
      };
    }),
  }));
  return {revision: s.revision, claims};
}

/** Execute the expensive calculation in the host's bounded worker. */
type Calculate = (request: Data) => Data;

function advance(s: Session, data: Data, calculate: Calculate) {
  function next(step: Step, result?: unknown) {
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
    case 'strategy':
      keys(data, ['approach']);
      s.remaining = [
        ...s.sources
          .filter(source => !source.available)
          .map(source => 'Missing source: ' + source.id),
        ...s.claims
          .filter(c => c.confidence !== 'confirmed')
          .map(c => 'Unconfirmed: ' + c.id),
      ];
      text(data.approach, 'approach');
      return next('risks');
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
    case 'plan':
      keys(data, ['byClaim']);
      return next(
        s.existing ? 'audit' : 'generate',
        calculate(buildPlan(s, data)).summary,
      );
    case 'audit':
      if (Object.hasOwn(data, 'direct')) {
        keys(data, ['direct']);
        text(data.direct, 'direct');
        return next('generate');
      }
      keys(data, ['spec', 'verify']);
      s.spec = reviewSpec(s, data.spec);
      return next(
        'generate',
        calculate({
          ...input,
          spec: s.spec,
          verify: list(data.verify, 'verify'),
        }),
      );
    case 'generate': {
      if (!s.spec && Object.hasOwn(data, 'direct')) {
        keys(data, ['direct']);
        const reason = text(data.direct, 'direct');
        return next('handoff', {generation: 'outside the model', reason});
      }
      keys(data, s.spec ? [] : ['spec']);
      s.spec = s.spec ?? reviewSpec(s, data.spec);
      const result = calculate({...input, spec: s.spec});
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
        return next('analysis', {execution: 'not run'});
      }
      if (!s.spec) {
        keys(data, ['byClaim']);
        for (const {claim, value} of byClaim(s, data.byClaim))
          text(value, claim.id);
        return next('analysis', {evidence: 'direct'});
      }
      keys(data, ['actual', 'observationSource']);
      const actual = record(data.actual, 'actual');
      if (!Object.keys(actual).length)
        throw new Error('Supply observations or notRun');
      const result = calculate({
        ...input,
        spec: s.spec,
        suiteId: s.suiteId,
        snapshotId: s.snapshotId,
        actual,
        observationSource: text(data.observationSource, 'observationSource'),
        view: 'summary',
      });
      const summary = record(result.summary, 'summary');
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
    case 'gaps':
      if (Object.hasOwn(data, 'retry')) {
        keys(data, ['retry']);
        text(data.retry, 'retry');
        s.spec = undefined;
        s.suiteId = undefined;
        s.snapshotId = undefined;
        s.remaining = [];
        return next('strategy');
      }
      keys(data, ['remaining']);
      s.remaining = [
        ...new Set([...s.remaining, ...strings(data.remaining, 'remaining')]),
      ];
      return next('report', s.remaining);
    case 'report':
      keys(data, ['review']);
      text(data.review, 'review');
      return {
        status: 'complete',
        revision: s.revision,
        remaining: s.remaining,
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
