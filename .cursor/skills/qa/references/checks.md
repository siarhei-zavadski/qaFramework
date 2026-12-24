# Generate, verify, review and report

Follow the review step. The session calculates results and retains IDs.
Use standalone commands only for separate calculations or omitted details.

## Suite audit

Without an independent contract, check only quality per [sources](sources.md).
Otherwise reuse or derive the contract spec.
Audit original cases before generation. Report original coverage separately.

```json
{"spec":{"fields":[{"name":"plan","type":"enum","values":["free","pro"]}],
"rules":[{"when":{"plan":"pro"},"expected":"premium","claimIds":["R1"]},{"expected":"basic","claimIds":["R2"]}]},
"verify":[{"id":"C17","input":{"plan":"free"},"expected":"premium"}]}
```

Use `check` or `qa_check` with `verify` for assertions. Supply complete positive inputs and original IDs.
Give steps unique IDs with the case ID. Put supplied scalars in `expected`. Omit `actual`.
Review skips, missing assertions, negatives, unmapped steps and non-scalar effects separately.

Inspect `trace`, `findings`, `coverage`, `summary` and `assertions.rulesWithoutCorrectAssertions`.
C17 contradicts R2 and no case covers R1. Check the test and spec against the source.
An input hit can hide a wrong assertion. Tuples require exact samples.

Formula validation adds no coverage. Check unreachable rules and empty domains.
Before generation list changed limits and nearest steps on both sides.
Compare each suite separately.

Check `coverage.boundaryNeighbours` for feasible numeric range edges and one step from each.
It counts distinct field-value pairs and shows up to five missing points.
Inspect `omitted` for more and `skipped` for edges outside the safe grid.
Reconstruct additional points from the spec. Check invalid classes, strings and interactions separately.

For missing limits split partitions or check directly. Keep original targets fixed.

## 4. Generate and compare

1. For evidence use `handoff` or `qa_handoff` with `spec`, `revision`, `sources` and `claims`.
   Each source needs `id`, `available` and a version for verification. Each claim needs `id`, `statement`, `sourceIds` and `confidence`.
   Add `dependsOn` for prerequisites. Only audits use `verify` and must omit observations.
2. For specs alone use `check` or `qa_check` with `spec` and `revision`.
   Inspect the cases, findings, inconclusive results and `coverage.uncoveredCount`.
   Use `coverage.uncoveredRules` for the full list. For a summary or truncated MCP result, check `coverage.uncoveredRulesCount`.
   Resolve missing tuples, unreachable rules and unsupported assumptions or report them as gaps.
3. Inspect `negativeBase`. Each negative changes one value of the first valid EP row.
   For prior rejections that mask validators, put the active partition first or split modes.
   Check masking warnings and the base outcome even without a catch-all. Never combine faults by hand.
4. For observations resend the same inputs with the original `suiteId` and `actual` by case ID.
   For handoff include the original `snapshotId` and `observationSource`. Require both bindings to match.
   Check revision, scope and inputs independently. Never copy expected values to actual results or match by ordinal ID alone.
   Keep unbound evidence unverified. For truncated output use the CLI with the same input.

## File commands

Use the trusted package with Node 22.18+. MCP needs absolute `cwd` and options without `--`.
Use inputs under `cwd` or the reference spec. Only for requested files, use `--out` or MCP `out`. Give new JSON paths under `generated/`.

```bash
node src/bva.ts --spec generated/<feature>/spec.json --out generated/<feature>/bva.json
node src/ep.ts --spec generated/<feature>/spec.json --out generated/<feature>/ep.json
node src/pairwise.ts --spec generated/<feature>/spec.json --debug --out generated/<feature>/cases.json
```

- For edited samples, give each file its correct flag. Supply `--bva` and `--ep` with `--spec`.
  Include all partitions. BVA alone omits set and invalid values. EP alone omits edges.
  Override strength with `--strength N`. Check stderr for uncovered tuples, rules and masking warnings.
- Inspect BVA and EP `fields` and pairwise `cases`.
  Check ID, validity, input, expected result and optional `claimIds`, `fault` and `formula`.
  Valid inputs can conflict.
- With CLI `--adapter` and `--out`, inspect the second `.system.json` file.
  Check conversion warnings, invalid JSON and negative cases that become valid. MCP never runs adapters.
- For input coverage only use `pairwise --spec spec.json --verify existing-cases.json`.
  Omit `--out` and `--adapter`. Reject rows with missing fields or invalid values. Ignore extra columns and assertions.
  Use `"-"` as a wildcard unless the field declares it.
  Known tuples require feasible partial rows. Rules require complete valid rows.
  No feasible tuples, uncovered tuples or uncovered rules give exit 1. MCP returns `uncovered (exit 1)`.

## 5. Review

For new or changed specs give `test-spec-reviewer` the requirement, context, spec and cases.
For solo checks label the `review` checklist `self-review`.
On `revise`, fix the spec and repeat steps 4 and 5. Show unresolved warnings.

## 6. Report

Lead by severity. Include claim and case IDs, expected and observed behavior, evidence, impact and next action.
Read all `gaps`. Final `remaining` repeats up to five reasons. Check `omittedRemaining`.
Report positive and negative counts, tuple and rule coverage, matches, mismatches and missing observations separately.

Use `N/A` for an empty denominator. Keep unsupported claims, unresolved assertions and unbound results open.

Show inputs, outcomes, faults and formulas. For large suites show representative cases and available paths.

State assumptions and adapter conversions. List each untested claim, skipped check and gap with its reason.
Distinguish model defects, static findings and observed failures. Generation and audit cannot prove execution.

Check errors for partition overlap, reserved field names, formula identifiers and rule order.
For tuple limits reduce strength or split specs without loss of required interactions.
