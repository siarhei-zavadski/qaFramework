# Generate, verify, review and report

Follow the current review step. The session calculates results and retains original IDs.
Use standalone commands only for separate calculations or omitted details.

## Audit an existing suite

Without an independent contract, limit the audit to quality checks in [sources](sources.md).
Otherwise reuse a matching spec or derive one from the contract.
Audit original cases before generation. Report original coverage separately.

```json
{
  "spec": {
    "fields": [{"name": "plan", "type": "enum", "values": ["free", "pro"]}],
    "rules": [
      {"when": {"plan": "pro"}, "expected": "premium", "claimIds": ["R1"]},
      {"expected": "basic", "claimIds": ["R2"]}
    ]
  },
  "verify": [{"id": "C17", "input": {"plan": "free"}, "expected": "premium"}]
}
```

Use `check` or `qa_check` with `verify` to audit assertions. Supply complete positive inputs and original IDs.
Give each step a unique ID with the case ID. Use `expected` for the supplied scalar assertion. Omit `actual`.
Review skips, missing assertions, negatives, unmapped steps and non-scalar effects separately.

Inspect `trace`, `findings`, `coverage`, `summary` and `assertions.rulesWithoutCorrectAssertions`.
C17 contradicts R2 and no case covers R1. Check the test and spec against the source.
An input hit can hide a wrong assertion. Tuples require exact samples.

Formula validation adds no coverage. Check unreachable rules and empty domains.
Before generation, list changed limits and their nearest steps on both sides.
Compare each suite separately with this list.

Check `coverage.boundaryNeighbours` for feasible numeric inputs at each range edge and one step from it.
It counts each field-value pair once and shows up to five missing points.
Check `omitted` for other points and `skipped` for edges outside the safe numeric grid.
Reconstruct additional points from the spec. Check invalid classes, strings and interactions separately.

If a changed limit lacks a case, split the partition or check it directly. Keep the original target list fixed.

## 4. Generate and compare

1. For evidence use CLI `handoff` or MCP `qa_handoff` with `spec`, `revision`, `sources` and `claims`.
   Each source needs `id`, `available` and a version for verification. Each claim needs `id`, `statement`, `sourceIds` and `confidence`.
   Include `dependsOn` for prerequisites. Use `verify` for audits only. Omit observations for audits.
2. For a spec alone use CLI `check` or MCP `qa_check` with `spec` and `revision`.
   Inspect the generated cases, findings and inconclusive results. Check `coverage.uncoveredCount` and `coverage.uncoveredRulesCount`.
   Resolve missing tuples, unreachable rules and unsupported assumptions or report them as gaps.
3. Inspect `negativeBase`. Each negative changes one value of the first valid EP row.
   If a prior rejection masks a validator, put an activating partition first or split the modes.
   Check masking warnings and the base outcome even without a catch-all. Never combine faults by hand.
4. For observations resend the same inputs with the original `suiteId` and `actual` by case ID.
   For handoff include the original `snapshotId` and `observationSource`. Require both bindings to match.
   Check revision, scope and inputs independently. Never copy expected values to actual results or match by ordinal ID alone.
   Keep unbound evidence unverified. For truncated output use the CLI with the same input.

## File commands

Use Node 22.18 or later from the trusted package. For MCP use absolute `cwd` and the same options without `--`.
Keep inputs inside `cwd` or use the reference spec. For requested files, use new JSON paths under `generated/`. Otherwise omit `--out` and MCP `out`.

```bash
node src/bva.ts --spec generated/<feature>/spec.json --out generated/<feature>/bva.json
node src/ep.ts --spec generated/<feature>/spec.json --out generated/<feature>/ep.json
node src/pairwise.ts --spec generated/<feature>/spec.json --debug --out generated/<feature>/cases.json
```

- Pairwise derives samples from the spec. For edited samples supply `--bva` and `--ep` with `--spec`.
  Include all partitions. BVA alone omits set and invalid values. EP alone omits edges.
  Override strength with `--strength N`. Check stderr for uncovered tuples, rules and masking warnings.
- Read `fields` in BVA and EP reports and `cases` in pairwise output.
  Cases give ID, validity, input and expected result. Check optional `claimIds`, `fault` and `formula`.
  Valid values can form impossible combinations.
- With CLI `--adapter` and `--out`, inspect the second file with suffix `.system.json`.
  Check conversion warnings, invalid JSON and negative cases that become valid. MCP never runs adapters.
- For input coverage only use `pairwise --spec spec.json --verify existing-cases.json`.
  Reject rows with missing fields or invalid values. Ignore extra columns and assertions.
  Use `"-"` as a wildcard unless the field declares it.
  Known tuples require feasible partial rows. Rules require complete valid rows.
  No feasible tuples, uncovered tuples or uncovered rules give exit 1. MCP returns `uncovered (exit 1)`.

## 5. Review the spec

For new or changed specs give `test-spec-reviewer` the requirement, context, spec and cases.
For solo checks label the `review` checklist `self-review`.
On `revise`, fix the spec and repeat steps 4 and 5. Show unresolved warnings.

## 6. Present the cases

Lead with findings by severity. Include claim and case IDs, expected and observed behavior, evidence, impact and next action.
Read the full list at `gaps`. The final `remaining` repeats up to five reasons. Check `omittedRemaining`.
Report positive and negative counts, tuple and rule coverage, matches, mismatches and missing observations separately.

Use `N/A` for an empty denominator. Keep unsupported claims, unresolved assertions and unbound results open.

Show inputs, outcomes, faults and formulas. For large suites show representative cases and available paths.

State assumptions and adapter conversions. List each untested claim, skipped check and gap with its reason.
Distinguish model defects, static findings and observed failures. Generation and audit cannot prove execution.

For errors, check partition overlap, reserved field names, identifiers in formulas and rule order.
For the tuple limit, reduce strength or split the spec without loss of required interactions.
