# Generate, verify, review and report

In an ordered review, follow the current step. The session runs the calculations and retains the original IDs.
Use the standalone commands below only for separate calculations or omitted details.

## Audit an existing suite

Find the independent contract. Without one, use the quality checks in [sources](sources.md).
Reuse a matching spec or derive one from the contract. Audit the original cases before generation.
Keep original coverage separate from new cases.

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
Here C17 contradicts R2 and no case covers R1. Check both the test and the spec against the source.
An input hit can have a wrong assertion. Only exact samples count for tuples.

Formula validation adds no coverage. Check unreachable rules and empty domains.
Before generation, list each changed limit and the nearest steps on both sides.
Compare this list with the original cases and the generated suite separately.

Check `coverage.boundaryNeighbours` for feasible numeric inputs at each range edge and one step from it.
It counts each field and value once. It shows at most five missing points.
Check `omitted` for other points and `skipped` for edges outside the safe numeric grid.

For more points, reconstruct the list from the spec. Check invalid classes, strings and interactions separately.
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

- Pairwise derives samples from the spec. For edited samples give both `--bva` and `--ep` with `--spec`.
  Include every partition. BVA alone omits set and invalid values. EP alone omits edges.
  Use `--strength N` to override strength. Inspect stderr for uncovered tuples, rules and masking warnings.
- Read `fields` in the BVA and EP reports and `cases` in the pairwise report.
  Each case contains ID, validity, input and expected result. Inspect optional `claimIds`, `fault` and `formula`.
  Individual valid values do not prove a combination is possible.
- With CLI `--adapter` and `--out`, inspect the second file with suffix `.system.json`.
  Check conversion warnings, invalid JSON and negative cases that become valid. MCP never runs adapters.
- For input coverage only use `pairwise --spec spec.json --verify existing-cases.json`.
  A missing field or invalid value disqualifies the row. Extra columns and assertions do not affect this check.
  Use `"-"` as a wildcard unless the field declares that value.
  Only feasible partial rows count for known tuples. Only complete valid rows count for rules.
  No feasible tuples, uncovered tuples or uncovered rules give exit 1. MCP returns `uncovered (exit 1)`.

## 5. Review the spec

Give the requirement, context, spec and cases to `test-spec-reviewer` for a new or changed spec.
For a solo review use the `review` checklist and label it `self-review`.
On `revise`, correct the spec and repeat steps 4 and 5. Keep unresolved warnings visible.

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
