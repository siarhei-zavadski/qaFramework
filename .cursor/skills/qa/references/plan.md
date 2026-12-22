# Track claims and evidence

Keep one row per claim, including unmapped claims and forbidden effects.
In ordered reviews, send only requested checks per claim. The session builds the plan.
Otherwise send the full inventory to CLI `plan` or MCP `qa_plan`.
Neither tool fetches sources, runs checks, authenticates evidence or saves state.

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
4. Check prerequisites and high risks first. In `results` give check `id`, original `key`, observed `actual` and `evidence`.
   Never rekey old results. New techniques or revisions invalidate prior evidence.
5. Seek a counterexample or missing clause. High risk requires independent review.
   In `challenges` give claim `id`, current `reviewKey` as `key`, `mode`, `outcome` and `evidence`.
   Use `independent` or `self-review` and `clear` or `gap`. Resolve findings before clearance.
6. Resubmit unchanged evidence with its keys. Use the last `snapshot` as `previous`. Inspect `removed`, `focus` and `gaps`.
   Recheck affected claims and dependents. For new targets or environments, change `revision`.

Report mapped checks, correct assertions, current results and verified claims separately.
Per check, `declared` holds the supplied assertion and `assertion` its status.
Limit `pass` to submitted inventory. Review conflicts and mismatches under `revise`. Missing evidence stays `unverified`.
If truncated, reuse the input with CLI `plan`.
