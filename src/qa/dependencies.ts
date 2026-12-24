/** @fileoverview Order source claims before dependent checks. */

interface ClaimNode<T> {
  claim: T;
  index: number;
  consumers: ClaimNode<T>[];
  remaining: number;
  pass: number;
}

/** Dependencies precede consumers. Reject missing or cyclic references. */
export function ordered<T extends {id: string; dependsOn: string[]}>(
  claims: Map<string, T>,
): T[] {
  const nodes = new Map<string, ClaimNode<T>>();
  for (const [id, claim] of claims) {
    nodes.set(id, {
      claim,
      index: nodes.size,
      consumers: [],
      remaining: claim.dependsOn.length,
      pass: 0,
    });
  }
  const ready: ClaimNode<T>[] = [];
  for (const node of nodes.values()) {
    if (!node.remaining) ready.push(node);
    for (const id of node.claim.dependsOn) {
      const source = nodes.get(id);
      if (!source)
        throw new Error(`${node.claim.id}: unknown dependency ${id}`);
      source.consumers.push(node);
    }
  }

  // Preserve the order of repeated input scans without rescanning. A consumer
  // earlier than its source in the input must wait until the next pass.
  for (const source of ready) {
    for (const consumer of source.consumers) {
      const pass = source.pass + Number(source.index > consumer.index);
      consumer.pass = Math.max(consumer.pass, pass);
      consumer.remaining--;
      if (!consumer.remaining) ready.push(consumer);
    }
  }
  if (ready.length !== nodes.size) throw new Error('dependsOn: cycle');

  const passes: T[][] = [];
  for (const {claim, pass} of nodes.values()) (passes[pass] ??= []).push(claim);
  return passes.flat();
}

/** A claim needs confirmed sources for itself and every prerequisite.
 * Test execution is a separate question, even for dependent claims.
 */
export function readiness<
  T extends {id: string; dependsOn: string[]; confidence: string},
>(
  claims: readonly T[],
  supported: (claim: T) => boolean = () => true,
): Set<string> {
  const index = new Map(claims.map(claim => [claim.id, claim]));
  if (index.size !== claims.length) throw new Error('claims: duplicate ID');
  const ready = new Set<string>();
  for (const claim of ordered(index)) {
    if (
      claim.confidence === 'confirmed' &&
      supported(claim) &&
      claim.dependsOn.every(id => ready.has(id))
    )
      ready.add(claim.id);
  }
  return ready;
}
