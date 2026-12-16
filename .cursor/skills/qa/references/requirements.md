# Extract testable requirements

Read the evidence once. Keep one short table for all sources. Reuse it for design, review and reporting.
You can keep a single claim inline.

## Decide what defines the behavior

1. Identify the product, version, actor, goal and scope. Check which source governs this change.
   A new approved criterion can change a base contract. Cite the change.
2. Classify each relevant statement. Requirements, acceptance criteria and applicable contracts can define expected behavior.
   Procedures define how to test. Examples, current code, config values, tests and comments are evidence to check.
   Mark proposals, assumptions and observations separately.
3. Compare sources at the same scope and version. Retain the source locations when you combine duplicates.
   If authoritative sources disagree, cite both. Leave only the disputed outcome open.
   Never use the most common value, the current result or the head implementation to settle it.
4. Split independent outcomes, side effects, exceptions and prohibitions into separate claims.
   Keep linked conditions together. Preserve quantifiers, negation, precedence, units, rounding and time windows.
   Distinguish "only if" from "if". Do not assume the reverse or an unspecified fallback.
5. For each claim, identify what would prove it wrong. If you cannot observe the result, record the missing evidence.
   Flag vague words such as "fast" without a measurable target. Continue with the decidable claims.

| ID and source | Actor, state and trigger | Conditions and exceptions | Observable outcome | Open item or risk |
| --- | --- | --- | --- | --- |
| Source ID and location | Who does what and when | Exact operators and units | Return value, state change or forbidden effect | Missing rule, conflict or consequence |

## Example

An approved criterion accepts integer quantities from 1 through 10 and rejects larger integers.
A test uses 8. A comment proposes 12. A log shows acceptance of 11.

- `R1` requires acceptance for 1 through 10. `R2` requires rejection above 10.
  The test is one example. The proposal does not change the limit.
- Test 9, 10 and 11. Check the log version and inputs before you call 11 a failure.
  Behavior at zero, below zero and for wrong types is unspecified. Keep these questions open.
- For a three-value boundary check, give 10 its own partition. This makes 9 and 11 adjacent partition edges.
  To avoid an invented result, keep unspecified rejections separate from confirmed claims.

```json
{
  "fields": [{
    "name": "quantity", "type": "number", "step": 1, "invalidConfidence": "unknown",
    "partitions": [
      {"label": "inside", "min": 1, "max": 9},
      {"label": "limit", "min": 10, "max": 10},
      {"label": "over", "min": 11}
    ]
  }],
  "rules": [
    {"when": {"quantity": ["inside", "limit"]}, "expected": "accept", "claimIds": ["R1"]},
    {"when": {"quantity": "over"}, "expected": "reject", "claimIds": ["R2"]}
  ]
}
```

Check the map in both directions. Each confirmed claim needs a check or gap.
Each asserted outcome needs a source. An ID on a rule gives traceability only.
It cannot prove that the interpretation is correct or that all claims have rules.
