# Relations, exclusions and state (step 2)

Per-field values can miss a shared boundary and give wrong outcomes.
For `checkOut - checkIn` of 1 to 30 nights or `used / quota` at most 0.80, replace one field with a relation field.
Model each relation that affects an outcome or pin its fields to prevent activation.
For 3 or more range fields (`min <= amount <= max`), pin all but one or report a gap.
Use a spec per configuration and another for the pinned fields' own relation.

## Adapter

Define `toInput(input)` inline to return one system input per case.
For requested files, export it from `generated/<feature>/adapter.mjs` and quote it in `context.md`.
In step 4, use only the trusted CLI with `--out` and `--adapter`. Without requested files, mark conversion `not run`.
See `fixtures/usage-limit` (ratio) and `fixtures/circuit-breaker` (state machine), each as `.spec.json` and `.adapter.mjs`.

- Pass every case through `toInput`, including negatives and `invalid` rule outcomes. Never throw.
  Preserve invalid kept values. For invalid relations, copy or convert the value into the replaced field.
- **One fault per negative**. For a fault elsewhere, select a replacement valid alone and against the faulty field.
  If no replacement works with the fault (such as `abc`), use one valid alone.
- **Positive cases**. If the replacement falls outside its range, move the kept value within its partition (`checkIn` 365 + 10 nights becomes 355).
  Alternatively, put a rule with outcome `invalid` first. Require that first rule for impossible relation points.
  Return the computed input with JSON values only.
- **Formulas**. The CLI evaluates `=` before conversion. For named points or moved values, give literal outcomes per representative combination.

## Select the applicable patterns

- **Difference** that lands on its step: a number relation field (`nights`, `checkOut = checkIn + nights`). It is signed for each mode: `gap` is `limit - value` on one side and `value - limit` on the other. One accepting range and one rejecting range already test `0` and `±step` through BVA, without a third point partition.
- **Ratio or product**: an enum of points that the adapter computes. Example: `usagePoint` with `zero`, `on` (`floor(0.8 * quota)`), `off` (`on + 1`) and `max`. An exact 0.80 exists only for some quotas.
  - Name the range field in one `on` rule and one `off` rule, so its BVA edges meet both points: `"quota": "valid"`.
  - Add any accepting precondition, so no earlier rejection rule captures the case. Do not expand the rule across enum fields or unrelated fields.
- **Outcomes of the relation** (`rejected:too-long`) are valid partitions with rules. Make the outer classes open-ended or `"autoInvalid": false`, and declare only the invalid band: `{"label": "reversed", "max": -1, "valid": false}`. The replaced field's own invalid edges go in `invalid` as write-through values: `["abc", null, "checkOut=366"]`. Its valid edge goes in as a set value when the relation never reaches it: `"checkOut=365"`.
- **Impossible combinations**. For a free plan with team seats, use `"exclude"` with entries like `when` over at least two fields.
  Example: `[{"plan": "free", "seats": ["team", "enterprise"]}]`.
  Pairwise skips these combinations and counts `excluded tuples`. Rules need no match for them.
  Never exclude a condition between range values. Use a relation field to retain its boundary.
- **One event in a state machine**: use one enum of reachable configurations and one event field. Give amounts relative to the configuration: `under`, `exact` or `over` the threshold.
  - Configurations: `CLOSED/0`, or `CLOSED/2 via fail, fail` when a defect needs history, which the adapter replays.
  - One rule for each history value names its event and amount, or pairwise can skip it.
  - An amount for one event only merges with it into one `action` enum (`fill:under`, `fill:exact`, `fill:over`, `cancel`, `reject`). Then other events are not crossed with amounts they ignore.
- **Offset from a moving anchor**: a price, limit or deadline is stored as an offset from an initial anchor. If a later fill, amend or tick moves that anchor, add a signed anchor-move field. Test moves toward the stored value at `under`, `exact` and `over` the offset, plus one move away. In `spec.json`, re-anchor `expected` to the new anchor, so that the intake checks still hold there.
- **Collections** that accumulate toward a cap: use 2 or more items. Add adapter points where the target equals the first item's contribution (`step1Exact`) and one step past it (`step1Plus`). Give them literal outcomes or harness-side invariants. With `max`, `min` or tiers over items, use unequal item rates, so the dominant item changes inside a step.
- **Two thresholds on one value** (a trigger and a target, a maximum and a peer's minimum): use a configuration enum of their order. Put the normal order first, so negatives are not masked. Model the value as named points relative to both. An accepted crossing is a valid partition with a rule, and its intended handling is an open question.
- **Scoped overrides** (a default plus per-key values): test 2 or more keys with a selected key that is not the first. Also test a missing key, and a present key with an omitted or `null` optional field. A comment never removes a reachable path.
- **Terminal states and passes**: cross an action owed on finish with each terminal state (`completed`, `partial+cancelled`, `expired`, `failed`). A unit that takes a prior result gets a history value where an earlier pass changed the same item.
- **Representation**: JSON drops the decimal scale (`3` against `3.00`) and integers past 2^53. Model them as string set values that the adapter passes through.
- **Rejection order**: when two checks can reject one input, add a valid row where both checks hold, and a rule that names the winning reason. Negatives with one fault never show it.
