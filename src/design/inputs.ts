/** @fileoverview Select and combine the input samples for a test model. */

import {analyzeBoundaries} from './bva.ts';
import {analyzePartitions} from './ep.ts';
import type {Item, Result, Spec} from '../model/spec.ts';
import type {Domains, Value} from '../model/values.ts';

export type Params = Record<string, Item[]>;

/** Keep EP first. The order determines the representative and case IDs. */
export function paramsFromSpec(spec: Spec): Params {
  return merge([analyzePartitions(spec), analyzeBoundaries(spec)]);
}

/** Merges technique results per field, dropping duplicate values. */
export function merge(results: Result[]): Params {
  const indexes = new Map<string, Map<Value, Item>>();
  for (const result of results) {
    for (const [name, items] of Object.entries(result.fields)) {
      let byValue = indexes.get(name);
      if (!byValue) {
        byValue = new Map();
        indexes.set(name, byValue);
      }
      for (const item of items) {
        const label = `${result.technique} ${item.label}`;
        const existing = byValue.get(item.value);
        if (!existing) {
          byValue.set(item.value, {...item, label});
        } else if (existing.valid !== item.valid) {
          throw new Error(
            `${name}: ${JSON.stringify(item.value)} is valid in one of ` +
              `"${existing.label}", "${label}" and invalid in the other`,
          );
        }
      }
    }
  }
  return Object.fromEntries(
    Array.from(indexes, ([name, byValue]) => [name, [...byValue.values()]]),
  );
}

/** Valid values per field. */
export function validDomains(params: Params): Domains {
  const domains: Domains = {};
  for (const [name, items] of Object.entries(params)) {
    const values = items.filter(i => i.valid).map(i => i.value);
    if (!values.length) throw new Error(`${name}: no valid values to combine`);
    domains[name] = values;
  }
  return domains;
}
