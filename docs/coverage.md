# Review evidence for a change

Start with the exact base and head. Check the available readers, local files, linked decisions, previous cases and CI.
Freeze the acceptance criteria before you inspect the implementation. Give each independent effect an ID.
Keep one row per effect with its source, prerequisites, changed path, original assertions, new checks and evidence.

## What the counts mean

Use distinct IDs and the same scope on both sides of each comparison. Report an empty denominator as `N/A`.
Do not average these ratios. A failure at one critical boundary can decide a review.

| Question | Calculation | Limit |
| --- | --- | --- |
| Which requirements have support? | `readyRequirements / requirements` | Only declared requirements count. A missing source can hide others. |
| Which effects have support? | `readyClaims / claims` | Check every prerequisite, including indirect dependencies. |
| Which sampled interactions occur? | `(totalTuples - uncovered) / totalTuples` | Count each feasible tuple once. Excluded tuples are already absent from the denominator. |
| Which rules have a correct original assertion? | `rulesWithCorrectAssertions / totalRules` | The first matching rule wins. Keep conflicts in other cases visible. |
| Which numeric points occur? | `covered / total` in `coverage.boundaryNeighbours` | Check the valid edge and the valid points one step away. Report skipped edges. |
| Which cases have decisive results? | `(matched + mismatches) / cases` | Use only observations bound to the exact run. A mismatch is evidence of a difference. |

A claim needs confirmed criteria and supported prerequisites. In a handoff, each cited source must be available and versioned.
A requirement needs at least one claim and support for **all** its claims. This measures source support.
An inspection of the diff can disprove a claim even when the target did not run.

In this example, R1 has claims A and C. R2 has claim B. C depends on B.
If only B has conflicting criteria, A has support. The counts are 1/3 claims and 0/2 requirements.

## Find the missing checks

1. Select the failure modes before generation. Combine partitions, boundaries, decision rules and interaction checks where relevant.
2. Audit the supplied cases first. Check that `supplied = correct + conflicts + unresolved + skipped`.
3. Compare the original and generated inputs with the same required points. Keep assertions distinct from inputs.
4. Subtract the obligations with adequate evidence from the required set. Identify obligations that no available check can cover.
5. For the other gaps, prefer the check with the most new obligations per unit of cost. Recalculate after each choice.
   This heuristic can miss the cheapest set. Keep a direct check for effects outside the spec.
6. Reconcile `cases = matched + mismatches + inconclusive + unobserved`. Treat an absent `inconclusive` count as zero.
   Check the revision, environment, case inputs and both original IDs. Even matching IDs cannot authenticate evidence.

### Worked example

The rule routes integers 1 through 8 and holds the rest. The change uses `pieces < 8`.
At the upper limit the required set is `{7,8,9}`. The original cases use `{0,1,6,9}`.

Only 9 is present. Add 7 and 8. Each scalar input covers at most one required point, so two additions are minimal.

The check at 8 alone exposes the wrong comparison. The check at 7 protects the new accepted value.

With the three ranges `<=0`, `1..8` and `>=9`, all seven generated samples can still miss 7.

The independent check across **all** range edges uses eight points, including the neighbours of 0, 1, 8 and 9.
The generated suite covers four. Review the missing points before you split the ranges or run direct checks.
A new partition changes the sample set. Keep the original three required points for the comparison.

## Keep the answer short

Use the full `gaps` reply before `report`. The last reply repeats up to five reasons and gives `omittedRemaining`.
Check `summary.sources`, `originalAudit`, `generation` and `execution` separately.

On retry, a different audit has its own `latestAudit`.
Check `remaining` for earlier conflicts, unresolved assertions, skipped cases and coverage gaps.
A subsequent audit can omit a case or rule. Review the earlier findings separately.

A narrower retry cannot clear a reminder for missing or unbound observations.
To clear that reminder, submit complete bound results for the same snapshot.
Check `priorMismatchAttempts` for earlier attempts with bound mismatches. Repeated attempts can show the same fault.

A direct inspection carries no automatic execution credit. Check `detailsOmitted` and retrieve missing evidence before a positive conclusion.

> **Revise.** DEL-42 requires 8 to route. The changed comparison excludes it.
> Original upper-limit checks cover 1/3. Add 7 and 8. CI covers only the base. Head execution remains unverified.

For a benchmark, compare the same changes and rights in independent sessions with and without the CLI.
Count distinct confirmed findings by change and cause. Use `TP / (TP + FP)` for precision and `TP / (TP + FN)` for recall.
Record missed tasks and false approvals separately. Compare time and token cost per confirmed finding.
Use new changes to check whether the improvement extends beyond the examples used for design.
