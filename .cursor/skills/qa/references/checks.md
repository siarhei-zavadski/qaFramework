# Generate, verify, review and report

## Audit an existing suite

Use the supplied suite and the matching spec. If a contract exists without a spec, follow [design](design.md) first.
For a case without a contract, use the quality review in [sources](sources.md).
Never replace the original suite with generated cases to obtain full coverage.

Use file `pairwise --verify` for input coverage alone. For assertions, map the original cases to `qa_check` or CLI `check` with this shape.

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

- Map only complete positive inputs to spec fields. Keep the original IDs.
  For several assertions per case, use a unique ID per step and keep the case ID in it.
  The optional `expected` is the declared scalar assertion. Omit `actual` for this audit.
- Inspect `summary`, `trace`, `findings` and `coverage`. Here `C17` conflicts with `R2` and no case exercises `R1`.
  Input hits include wrong and missing assertions. Inspect `assertions.rulesWithoutCorrectAssertions`, conflicts and unresolved assertions separately.
  A conflict needs a source check of both the model and the case. Fix unreachable rules first. An empty positive domain cannot demonstrate coverage.
  Formula validation checks the generator samples and any negative base row separately. It adds no coverage and cannot prove correctness for all input values.
  No system execution is implied. Only exact sample values count toward tuples.
- Report skipped inputs, missing assertions and unmapped steps separately. Review negative cases and non-scalar effects directly.
  If you add new cases, measure the original suite and the proposals separately.

## Generate or compare

For observations, compare only case IDs that refer to the same inputs and expected outcomes.
With an unchanged spec and supplied results, go directly to the comparison. Skip a new design review.

### 4. Generate and confirm coverage

For an inline check, call `qa_check` with `{"spec": <spec>}`. Read `findings`, `summary`, `coverage` and `cases`. If you have observations for this exact spec, add `actual` with one observed scalar per case ID. Cite the source of each observation. Never copy `expected` into `actual`.

Supply `revision` on generation. Save the returned `suiteId` with the observations and return it for comparison.
Treat `binding: unbound` as unverified. Never transfer results by ordinal ID alone.
For uncertain expectations, inspect `summary.inconclusive` and resolve the source before judging the system.

For negative cases, check the input and expected outcome in `negativeBase`. If `truncated` is true, use the CLI for full details. Check `coverage.uncoveredCount` and `coverage.uncoveredRulesCount` before using samples.
For a full report inspect `coverage.uncoveredRules`. Any missing tuple or rule prevents full input coverage.

For a file check, use these commands or the corresponding MCP tools.

```bash
node src/bva.ts --spec generated/<feature>/spec.json --out generated/<feature>/bva.json
node src/ep.ts  --spec generated/<feature>/spec.json --out generated/<feature>/ep.json
node src/pairwise.ts --spec generated/<feature>/spec.json --debug --out generated/<feature>/cases.json
```

BVA and EP files are for review. Pairwise gets its values from `--spec`. If you edit the value files, give both `--bva` and `--ep`, plus `--spec` for the rules, with a value for each partition. `--bva` alone has no enum, set and `invalid` values. `--ep` alone drops the BVA edges.

The report goes to stderr. Continue only on `uncovered: none`, and also on `uncovered rules: none` if there are rules. A count a little above the lower bound is normal. `--strength N` overrides the spec.

With rules that end in a catch-all, `--debug` gives a warning in two conditions. The catch-all does not decide the negative base row, or a valid partition that no earlier rule names never gets to the catch-all (masked). Fix the spec order or the rules, or list it as a gap. Without a catch-all, the CLI prints no warning, so check the `negative base row … (expected X)` line yourself.

With an adapter, add `--adapter generated/<feature>/adapter.mjs`. It is CLI only, not MCP, and needs `--out`. It writes a second file, with `.system.json` in place of `.json`: `--out cases.json` gives `cases.system.json`, and `cases.<mode>.json` gives `cases.<mode>.system.json`. It fails when `toInput` returns an object that is not JSON, or maps a negative onto a valid row, which hides its fault. Nested arrays and objects are permitted. If `toInput` returns a spec field with a different value, stderr gets `toInput changes <field> in N of M cases`, or a warning for a faulty value.

Output shapes. Read `cases`, because the files are not arrays:

- `bva.json`, `ep.json`: `{"technique", "fields": {"<name>": [{"label", "value", "valid", "partition"}]}}`
- `cases.json`: `{"technique", "strength", "cases": [{"id", "valid", "expected", "claimIds"?, "formula"?, "input": {"<name>": value}, "fault"?}]}`. `expected` is the literal, the computed number (`formula` has the text), `valid` without rules, or `invalid`. `fault` names the invalid value of a negative.
- `cases.system.json` or `cases.<mode>.system.json`, only with `--adapter`: the same cases, with each `input` replaced by `toInput(input)`. Tests read it. MCP never runs the adapter, and `--verify` audits only suites in spec fields.

Positive cases combine only valid values. `valid: true` means each value is valid alone, not that the combination exists. Each negative is the `negative base row` with one value replaced by an invalid value. `--debug` prints that row with its outcome.

If the system rejects that row before it checks the replaced value, all negatives are masked. To prevent this, declare first a partition that gets to the validators. Each field starts at the EP value of its first declared valid partition: the middle of a range, or the first value of a set. Or write one spec for each mode. Never edit cases by hand to combine invalid values.

Single field without a spec: `node src/bva.ts --name price --min 0.01 --max 999.99 --step 0.01`, `node src/bva.ts --name code --type string --min 1 --max 8`, `node src/ep.ts --name country --values PL,BY,DE --invalid XX`.

Audit an existing suite, a JSON array of rows or a cases file: `node src/pairwise.ts --spec generated/<feature>/spec.json --verify existing-cases.json`. In it, `"-"` means any value, unless `"-"` is a field value.

- It exits with code 1 and lists the uncovered tuples and rules (`rule N (<expected>)`). The MCP tool returns that report as a normal result that starts with `uncovered (exit 1)`.
- It warns `<field>=<value> is in no domain` without a change to the exit code.
- It ignores other columns, `"-"` cells and `valid: false` rows. It does not check `expected` or invalid coverage.

### 5. Review the spec

Give `test-spec-reviewer` the requirement, context and spec, inline or by path. Without subagents, use `.cursor/agents/test-spec-reviewer.md` or MCP section `review` yourself. Do the same if you are a subagent. Label this review `self-review`. On `revise`, correct the spec and repeat steps 4 and 5. Report unresolved warnings.

### 6. Present the cases

Summarize the findings first. For large suites, show representative cases and give the path to the rest if available. Use `.system.json` if present, else use the cases file or inline results.

```markdown
Generated 70 cases for price-calculation: 62 positive (all 66 pairs, lower bound 40; all 7 rules at their boundaries) and 8 negative, one invalid value each. Rejection of invalid input is unspecified (open question).

| ID | Valid | price | weight | card | Expected | Formula | Fault |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-066 | no | -0.1 | 2.5 | false | invalid | | price: bva below.max |
```

List the file paths and the `outside the model` gaps of the model. List each assumption: steps, bound inclusivity, open ends, added invalid values, unit mappings and adapter conversions. List the CLI gaps (impossible positive rows). State that coverage is of the spec, not the system.

#### Findings

After the checks, give the findings in the final answer. Separate test design, static checks and system execution. Report the scope, review method and status of each check. Generation and `--verify` measure the model. They never prove that the system passed.

| Severity | Affected claim and case IDs | Expected | Observed | Evidence | Impact and next action |
| --- | --- | --- | --- | --- | --- |
| Severity from the check | Source ID, spec and case IDs if available | Contract or check | Actual result or `not run` | `file:line`, command and exit code, or tool result | What can fail and how to fix or verify it |

Put critical findings and errors first, then warnings and gaps. Distinguish a defect in the spec from a failure of the system. With `qa_check`, report the counts of matches, mismatches and cases without observations. If no check found a defect, say so only for the checks that ran. List each untested claim, skipped check and gap with its reason and the next check to run.

## Errors

`error: <message>` (exit 1) names the field, partition or rule. Fix the spec where it points. These errors are not obvious:

- `is in more than one partition`: an `invalid` or set value is inside a range or length partition. Move it, or use a field without lengths.
- `reserved field name` (`constructor`, `__proto__`): rename the field.
- `can never match`: earlier rules or excludes cover the rule. Reorder or remove it.
- `field x is not an identifier`: a field name that is not an identifier breaks a formula.
- `exceed the 1000000 budget`: lower the strength, use fewer partitions, or split the spec.
