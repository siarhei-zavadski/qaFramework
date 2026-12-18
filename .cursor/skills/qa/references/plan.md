# Track claims and evidence

Use one row per claim, including unmapped claims and forbidden effects.
In an ordered review, supply only the requested checks by claim. The session builds the plan.
For separate calculations, send the complete inventory to CLI `plan` or MCP `qa_plan`.
These tools do not fetch sources, run checks, authenticate evidence or save state.

```json
{
  "revision":"batch-42/v1",
  "capabilities":[{"id":"inspect","provides":["distinct-count"],"authorized":true,"readOnly":true}],
  "claims":[{
    "id":"C1","source":"Procedure 2.1, clause 3","statement":"Each batch needs exactly two distinct inspectors.",
    "confidence":"confirmed","risk":"high",
    "checks":[{"id":"C1-count","technique":"reconcile identities","need":"distinct-count","expected":2,"assertion":2}]
  }]
}
```

1. Reconcile all source clauses. Keep stable IDs and an acyclic list of prerequisites in `dependsOn`.
   Use `confirmed`, `assumed`, `unknown` or `conflicting` for confidence. Rate risk high, medium or low by impact and likelihood.
2. Match `need` to an exact label in `provides`. Check permissions and side effects first.
   The tool prefers authorized read-only options, then input order. A match never grants permission.
3. Give each check a unique ID, technique and input or precondition string.
   Compare source `expected` with the original test `assertion`. Use JSON scalars. Omit missing values.
   Use separate checks for distinct effects. For complex evidence, state the predicate and cite the record.
4. Check prerequisites and high risks first. In `results` supply check `id`, original `key`, observed `actual` and `evidence`.
   Never put a new key on an old result. A new technique or revision invalidates prior evidence.
5. Seek a counterexample or a missing clause. High risk requires independent review.
   In `challenges` give the claim `id`, current `reviewKey` as `key`, `mode`, `outcome` and `evidence`.
   Use `independent` or `self-review` and `clear` or `gap`. Resolve findings before clearance.
6. Resubmit unchanged evidence with its keys. Use the last `snapshot` as `previous`. Inspect `removed`, `focus` and `gaps`.
   Recheck affected claims and dependents. Change `revision` for a new target or environment.

Compare mapped checks, correct assertions, current results and verified claims separately.
In each check, `declared` holds the supplied assertion and `assertion` gives its status.
Limit `pass` to the submitted inventory. Review conflicts and mismatches under `revise`. Missing evidence stays `unverified`.
For a truncated reply use CLI `plan` with the same input.
