### 3. Outcome rules

For different valid outcomes use a decision table. First match wins.

```json
"rules": [
  {"when": {"price": "high", "card": "yes", "weight": "light"}, "expected": "=round(0.85 * price, 0.1)"},
  {"when": {"price": "high"}, "expected": "=round(0.9 * price, 0.1)"},
  {"when": {}, "expected": "=round(price, 0.1)"}
]
```

- Optional `"claimIds": ["R1", "R2"]` uses unique nonempty strings per rule.
  Cases inherit IDs from the first match. Map other claims and gaps separately.
  Never invent rules for IDs.
- Map `when` fields to valid labels or alternatives (`{"plan": ["basic", "pro"]}`). Start most specific. End with `{"when": {}}` or cover every combination of mentioned valid partitions.
- Match each rule. Vary one condition across all values and BVA edges at a time. This detects `>` versus `>=` without 3-wise. The tool varies unrelated fields to avoid earlier rules. If impossible, it keeps the case.
- `expected` accepts literals (`"rejected"`) or per-case `=` formulas. `"=19.99"` gives a number. `"19.99"` stays a string.
  - Formulas can have field names (letters, digits and `_`, not a leading digit), numbers (`1.5`, `1e-5`), `+ - * / ( )`, unary `-` and `+`, `min` and `max`.
  - Use up to 128 levels of nested parentheses, including function calls.
    If the spec has a field named `a-b`, use `a - b` for subtraction.
  - `round(x, step)`, `floor(x, step)` and `ceil(x, step)` give step multiples. Ties round toward +infinity, so `round(-2.5, 1)` gives -2.
  - Formulas use exact decimal ratios until the final result. Results retain 12 significant digits. At 10,000,000,000.01 the result loses cents.
- For unsupported power, comparison or string functions, group representative inputs in one enum.
  For an annuity `(1 + r)^-n`, let the adapter split `"5000|7.5|24"`.
  Supply external numeric results as literal `=` formulas.
  Test truncation at least half a step past a multiple, such as 12.3456 for 12.35.
- Reserve `"strength": 3` for credible unknown 3-input interactions outside all rules. It multiplies cases.
  Keep strength 2 for relation and configuration fields to cover all pairs.
  If rules cover all logic, offer `"strength": 1` for each value once plus rule boundaries.
  This never pairs field edges.

See `fixtures/price-calculation.spec.json`.

Use rule `confidence` to mark `confirmed`, `assumed`, `unknown` or `conflicting` expectations.
Declared rules default to `confirmed`. Require a governing source for that status.
For uncertain rules propose a scalar and record missing evidence. Never count them as confirmed assertions.
