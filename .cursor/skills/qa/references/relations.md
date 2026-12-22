# Relations, exclusions and state (step 2)

Separate fields miss shared boundaries. Replace one with a relation field for `checkOut - checkIn` (1 to 30 nights) or `used / quota` (at most 0.80).
Model each decisive relation or pin its fields to prevent activation.
For 3 or more range fields (`min <= amount <= max`), pin all but one or report a gap.
Use separate specs for each configuration and the pinned fields' own relation.

## Adapter

Define `toInput(input)` inline. Return one JSON input per case.
For requested files, export it from `generated/<feature>/adapter.mjs` and quote it in `context.md`.
In step 4, use only the trusted CLI with `--out` and `--adapter`. Without requested files, mark conversion `not run`.
See `fixtures/usage-limit` (ratio) and `fixtures/circuit-breaker` (state) as `.spec.json` and `.adapter.mjs`.

- Convert every case, including negatives and `invalid` outcomes. Never throw.
  Preserve invalid kept values. Copy or convert invalid relations into the replaced field.
- **One fault per negative**. For other faults, choose a replacement valid alone and with the fault.
  If none works with the fault (such as `abc`), require validity alone.
- **Positive cases**. For an out-of-range replacement, move the kept value within its partition (`checkIn` 365 + 10 nights becomes 355).
  Alternatively, put an `invalid` outcome rule first. Require it for impossible relation points. Return the computed input.
- **Formulas**. The CLI evaluates `=` before conversion. For named points or moved values, give literal outcomes per representative combination.

## Select the applicable patterns

- **Difference** on its step. Use a number relation field (`nights`, `checkOut = checkIn + nights`).
  Sign `gap` by mode as `limit - value` or `value - limit`. With one accepting and one rejecting range, BVA covers `0` and `±step`.
- **Ratio or product**. Use an enum of adapter points such as `usagePoint` with `zero`, `on` (`floor(0.8 * quota)`), `off` (`on + 1`) and `max`.
  Only some quotas permit exactly 0.80. Name the range field (`"quota": "valid"`) in one `on` and one `off` rule for BVA.
  Add accepting preconditions to avoid earlier rejection. Avoid expansion across enums or unrelated fields.
- **Relation outcomes** (`rejected:too-long`). Use valid partitions with rules. Use open outer classes or `"autoInvalid": false`.
  Declare only the invalid band (`{"label": "reversed", "max": -1, "valid": false}`).
  Put the replaced field's invalid edges in `invalid` as write-through values (`["abc", null, "checkOut=366"]`).
  Add unreachable valid edges as set values (`"checkOut=365"`).
- **Impossible combinations**. Use `"exclude"` with `when` syntax over at least two fields, such as `[{"plan": "free", "seats": ["team", "enterprise"]}]`.
  Pairwise skips and counts `excluded tuples`. Rules need no match. Never exclude range comparisons. Use relation fields.
- **One event**. Use a reachable configuration enum, an event and amounts `under`, `exact` or `over` the threshold.
  Use `CLOSED/0` or replay history (`CLOSED/2 via fail, fail`) in the adapter.
  Name event and amount per history value in one rule to ensure pairwise coverage.
  If only one event uses amounts, merge into `action` (`fill:under`, `fill:exact`, `fill:over`, `cancel`, `reject`).
- **Moving anchor**. Store a price, limit or deadline relative to the initial anchor.
  For later anchor changes, add a signed anchor-move field.
  Test moves toward the value at `under`, `exact` and `over` the offset and one move away.
  In `spec.json`, re-anchor `expected` to satisfy intake checks.
- **Cumulative cap**. Use at least 2 items. Target the first contribution (`step1Exact`) and one step beyond (`step1Plus`) in the adapter.
  Use literal outcomes or harness invariants. For `max`, `min` or tiers, vary rates so dominance changes within a step.
- **Two thresholds on one value**. Use a configuration enum with normal order first to prevent negative masking.
  Name points relative to both. Give accepted crossings a valid partition and rule. Leave intended handling open.
- **Scoped overrides**. Test 2 or more keys. Select a key after the first. Test a missing key and a present key with an omitted or `null` optional field.
  Comments cannot remove reachable paths.
- **Terminal states and passes**. Cross finish obligations with each terminal state (`completed`, `partial+cancelled`, `expired`, `failed`).
  For prior results, include a history where a previous pass changed the same item.
- **Representation**. Preserve decimal scale (`3` versus `3.00`) and integers past 2^53 with string set values. Pass them unchanged through the adapter.
- **Rejection order**. For competing rejections, add a valid row with both conditions and a rule with the winning reason.
