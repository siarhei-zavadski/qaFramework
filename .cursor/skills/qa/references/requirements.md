# Find testable requirements

1. Identify product, version, actor, goal and scope. Read supplied text, linked criteria and contracts.
   For changes, check base contracts and cite approved overrides. Search tickets and project docs for missing criteria.
   Record inaccessible or absent criteria.
2. Separate requirements from procedures, examples, proposals, configuration and observations.
   Tests and implementation alone cannot define expected behavior.
3. Compare authoritative sources at the same scope and revision. Cite both sides of conflicts.
   Leave disputed outcomes open. Continue with other claims.
4. Assign an ID to each effect, exception and prohibition. Record source location, conditions, outcome, dependencies and confidence.
   Preserve quantifiers, negation, precedence, units, rounding and time windows. Never reverse "only if".
5. Identify what would disprove each claim. Flag vague criteria such as "fast" without a target.
   Map every claim to a check or gap. Trace every assertion to a source.
6. Verify both directions. Each criterion needs an effect. Each effect needs a source and all prerequisites.
   Count all declared criteria in the denominator. One unsupported effect blocks its requirement.
   Source support gives no execution credit.

## Example

An approved criterion accepts integers from 1 through 10 and rejects larger integers.
A proposal for 12 cannot change the criterion. Check 9, 10 and 11.
Keep rejection below 1 or for wrong types open. Use a separate partition for 10.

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
