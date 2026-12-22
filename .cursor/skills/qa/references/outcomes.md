### 3. Model outcomes as rules

If valid inputs give different results, add a decision table. The first match wins:

```json
"rules": [
  {"when": {"price": "high", "card": "yes", "weight": "light"}, "expected": "=round(0.85 * price, 0.1)"},
  {"when": {"price": "high"}, "expected": "=round(0.9 * price, 0.1)"},
  {"when": {}, "expected": "=round(price, 0.1)"}
]
```

- Optional `"claimIds": ["R1", "R2"]` links outcomes to claims. Use unique nonempty strings per rule.
  Cases inherit the first matching rule IDs. Keep other claims and gaps in the claim map.
  Never add an unsupported rule to give a case an ID.
- `when` maps fields to a valid partition label or a list of them (`{"plan": ["basic", "pro"]}` matches either). Put the most specific rule first. End with the catch-all `{"when": {}}`. Without it, each combination of the mentioned valid partitions must match a rule.
- Each rule gets a match. Vary each condition field across all values and BVA edges with other conditions fixed. This detects `>` versus `>=` in three conditions without 3-wise. The tool reselects unrelated fields to avoid earlier rules. If impossible, it keeps the case.
- `expected` is a literal (`"rejected"`) or an `=` formula computed for each case. A fixed number is `"=19.99"`, because a bare `"19.99"` stays a string.
  - Formulas can have field names (letters, digits and `_`, not a leading digit), numbers (`1.5`, `1e-5`), `+ - * / ( )`, unary `-` and `+`, `min` and `max`.
  - They can also have `round(x, step)`, `floor(x, step)` and `ceil(x, step)` to a multiple of `step`. `round` moves ties toward +infinity: `round(-2.5, 1)` is -2.
  - Results keep 12 significant digits, so `round(x, 0.01)` drops the cents from 10,000,000,000.01. Include the output rounding of the requirement, or list it as an assumption.
- For unsupported power, comparison or string functions, group representative inputs in one enum.
  For an annuity `(1 + r)^-n`, let the adapter split `"5000|7.5|24"`.
  Compute numeric outcomes outside the CLI. Supply them as literal `=` formulas.
  Test truncation with a value at least half a step past a multiple, such as 12.3456 for 12.35.
- Reserve `"strength": 3` for credible unknown 3-input interactions outside all rules. It multiplies cases.
  Strength 2 covers every combination of two fields. Keep it for relation and configuration fields.
  If rules cover all logic, offer `"strength": 1` for each value once plus rule boundaries.
  At strength 1, edges of two fields never meet.

Complete example: `fixtures/price-calculation.spec.json`.

Use rule `confidence` to mark `confirmed`, `assumed`, `unknown` or `conflicting` expectations.
Omitted confidence on a declared rule means `confirmed`. Supply only outcomes from a governing source as confirmed.
For uncertain rules keep a proposed scalar and record the missing evidence. Never count them as confirmed assertions.
