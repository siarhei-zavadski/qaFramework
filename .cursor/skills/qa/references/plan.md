# Track claims and evidence

Keep one row per claim, even for unmapped claims and forbidden effects.
In ordered reviews submit only requested checks per claim. The session builds the plan.
Otherwise send the full inventory to CLI `plan` or MCP `qa_plan`.
Neither tool fetches sources, runs checks, authenticates evidence or saves state.

```json
{"revision":"batch-42/v1","capabilities":[{"id":"inspect","provides":["distinct-count"],"authorized":true,"readOnly":true}],
"claims":[{"id":"C1","source":"Procedure 2.1, clause 3","statement":"Each batch needs exactly two distinct inspectors.","confidence":"confirmed","risk":"high",
"checks":[{"id":"C1-count","technique":"reconcile identities","need":"distinct-count","expected":2,"assertion":2}]}]}
```

1. Reconcile all clauses. Use stable IDs and acyclic `dependsOn` prerequisites.
   Set confidence to `confirmed`, `assumed`, `unknown` or `conflicting`. Rate risk high, medium or low by impact and likelihood.
2. Check permissions and effects first. Match `need` exactly in `provides`.
   Authorized read-only options come first, then input order. Matches never grant permission.
3. Give each check a unique ID, technique and input or precondition string.
   Compare source `expected` and original `assertion` as JSON scalars. Omit missing values.
   Separate effects by check. For complex evidence state the predicate and cite the record.
4. Check prerequisites and high risks first. In `results` give check `id`, original `key`, observed `actual` and `evidence`.
   Never rekey results. New techniques or revisions invalidate evidence.
5. Seek a counterexample or missing clause. High risk requires independent review.
   In `challenges` give claim `id`, current `reviewKey` as `key`, `mode`, `outcome` and `evidence`.
   Use `independent` or `self-review` and `clear` or `gap`. Resolve findings before clearance.
6. Resubmit unchanged evidence with its keys. Use the last `snapshot` as `previous`. Inspect `removed`, `focus` and `gaps`.
   Recheck affected claims and dependents. Change `revision` for new targets or environments.

Report mapped checks, correct assertions, current results and verified claims separately.
`declared` holds the supplied assertion and `assertion` its status.
Limit `pass` to submitted inventory. Review conflicts and mismatches under `revise`. Missing evidence stays `unverified`.
If truncated, reuse the input with CLI `plan`.
