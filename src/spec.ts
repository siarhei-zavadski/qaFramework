/** @fileoverview Public spec and CLI exports for existing callers. */

export {
  isRecord,
  isValue,
  parseConfidence,
  sameValue,
  type Confidence,
  type Value,
} from './model/values.ts';
export {
  parseSpec,
  parseResult,
  pointToValue,
  partitionOf,
  round,
  type FieldType,
  type Partition,
  type Field,
  type Rule,
  type Spec,
  type Item,
  type Result,
} from './model/spec.ts';
export {inputOptions, loadSpec, readJson, write, run} from './cli/io.ts';
