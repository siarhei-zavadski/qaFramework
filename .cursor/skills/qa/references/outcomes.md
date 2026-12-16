### 3. Model outcomes as rules

When valid inputs lead to different results, add a decision table. The first rule that matches wins:

```json
"rules": [
  {"when": {"price": "high", "card": "yes", "weight": "light"}, "expected": "=round(0.85 * price, 0.1)"},
  {"when": {"price": "high"}, "expected": "=round(0.9 * price, 0.1)"},
  {"when": {}, "expected": "=round(price, 0.1)"}
]
```

- Optional `"claimIds": ["R1", "R2"]` names the source claims for one outcome. Use unique, non-empty strings in each rule.
  The cases carry the IDs of the first matching rule. Keep other claims and gaps in the claim map.
  Never add an unsupported rule to give a case an ID.
- `when` maps fields to a valid partition label or a list of them (`{"plan": ["basic", "pro"]}` matches either). Put the most specific rule first. End with the catch-all `{"when": {}}`. Without it, each combination of the mentioned valid partitions must match a rule.
- Each rule gets a matching case. It also gets one case for each value of each condition field, BVA edges included, with the other conditions held. This catches `>` against `>=` in rules with 3 conditions, without 3-wise. Fields outside the rule are selected again, so no earlier rule captures the case. If no selection works, the case stays.
- `expected` is a literal (`"rejected"`) or an `=` formula computed for each case. A fixed number is `"=19.99"`, because a bare `"19.99"` stays a string.
  - Formulas can have field names (letters, digits and `_`, not a leading digit), numbers (`1.5`, `1e-5`), `+ - * / ( )`, unary `-` and `+`, `min` and `max`.
  - They can also have `round(x, step)`, `floor(x, step)` and `ceil(x, step)` to a multiple of `step`. `round` moves ties toward +infinity: `round(-2.5, 1)` is -2.
  - Results keep 12 significant digits, so `round(x, 0.01)` drops the cents from 10,000,000,000.01. Include the output rounding of the requirement, or list it as an assumption.
- There is no power, comparison or string function. For an outcome that needs one (annuity `(1 + r)^-n`), make its inputs one enum of representative combinations (`"5000|7.5|24"`, split by the adapter). Give them literal `=` outcomes that you compute outside the CLI. Make one outcome at least half a step past a multiple, so truncation fails: unrounded 12.3456 for 12.35.
- Use `"strength": 3` only when unknown 3-input interactions outside all rules are a real risk. It multiplies the cases. Two fields at strength 2 give every combination. When the rules have all the logic, offer `"strength": 1`: each value one time, plus the rule boundary cases. At strength 1, the edges of two fields never meet, so keep strength 2 for relation and configuration fields.

Complete example: `fixtures/price-calculation.spec.json`.

Use rule `confidence` to mark `confirmed`, `assumed`, `unknown` or `conflicting` expectations.
Omitted confidence on a declared rule means `confirmed`. Supply only outcomes from a governing source as confirmed.
For uncertain rules keep a proposed scalar and record the missing evidence. Never count them as confirmed assertions.
