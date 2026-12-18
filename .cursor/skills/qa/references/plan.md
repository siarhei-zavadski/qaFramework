# Track claims and evidence

Use one row per source claim. Include unmapped claims and forbidden effects.
Use a table inline or send the complete current inventory to `qa_plan` or CLI `plan` on stdin.
The tool does not read sources, invoke tools, authenticate evidence or save state.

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

1. Reconcile the list with each source clause. Preserve the same IDs for the same scope.
   Set `confidence` to `confirmed`, `assumed`, `unknown` or `conflicting`. Set `risk` to `high`, `medium` or `low` by impact and likelihood.
   Optional `dependsOn` lists prerequisite claim IDs. Keep this graph acyclic.
2. Name the effect in `need`. Inspect the actual host inventory, scope, permissions and side effects.
   Map equivalent evidence to the same exact label in `provides`. Omit unsafe choices.
   Matching prefers authorized read-only tools, then input order. A match never grants permission.
   Without a tool, inspect equivalent supplied evidence or report the missing observation.
3. Give each check a unique ID. Include the input, preconditions or a stable case fingerprint as a string in `input` when they can vary. Compare the source `expected` with the test `assertion`, both JSON scalars.
   Omit missing values. Use separate checks for distinct effects. Do not copy an expectation into a missing test assertion.
   For complex evidence, state and evaluate a specific predicate and cite the underlying record.
4. Work through open risks and prerequisites first. For each run retain its check `key`.
   Submit `results` with `id` (check), original `key`, observed `actual` and an `evidence` reference.
   Keep the same scope and version. Never attach a fresh key to an old result.
5. Ask a reviewer to find a counterexample, a missing clause or a shared error in the test and model.
   Submit `challenges` with `id` (claim), its current `reviewKey` as `key`, `mode` (`independent` or `self-review`), `outcome` (`clear` or `gap`) and `evidence`.
   High risk needs independent review. Resolve findings before clearing a challenge.
6. Resubmit unchanged evidence with its keys. Use the last `snapshot` as `previous`. Review `removed` source claims before accepting a new baseline.
   A snapshot detects change only. Follow `focus` and `gaps`. Recheck changed claims and their dependents.
   Change `revision` for a new target or environment. This invalidates all prior results.

`revise` means a conflict, mismatch or challenge gap. `unverified` means evidence is incomplete.
Limit `pass` to the submitted inventory. Check for source omissions separately.

For example, a reconciliation can preserve the total while assigning amounts to the wrong accounts.
Compare amounts by account ID as a separate check when the source requires that mapping.
Show how each method affects the check. Adding a name alone provides no coverage.

Keep technique labels stable. Renaming a technique changes the check key and makes earlier results stale.
Use a fresh result for a changed check. Keep proposals, generated case IDs and observed evidence distinct.

In each check, `declared` preserves the supplied assertion and `assertion` reports its status.
Review counts for mapped checks, correct assertions, current results and verified claims separately.
A current result can be wrong. For a truncated reply use CLI `plan` with the same input.
