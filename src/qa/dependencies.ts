/** @fileoverview Order source claims before dependent checks. */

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
