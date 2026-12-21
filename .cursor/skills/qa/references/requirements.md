# Find testable requirements

1. Identify the product, version, actor, goal and scope. Check the supplied text, linked criteria and applicable contracts.
   For changes, read the base contracts. Cite any approved criterion that supersedes them.
   If a source is missing, search relevant tickets and project documentation. Record inaccessible or missing criteria.
2. Keep procedures, examples, proposals, configuration and observed behavior separate from requirements.
   Tests and implementation alone cannot define expected behavior.
3. Compare authoritative sources at the same scope and revision. Cite both sides of a conflict.
   Leave the disputed result open. Continue with the other claims.
4. Give each independent effect, exception and prohibition an ID. Record the source location, conditions, outcome, dependencies and confidence.
   Preserve quantifiers, negation, precedence, units, rounding and time windows. Never reverse "only if".
5. Identify what would disprove each claim. Flag vague criteria such as "fast" without a target.
   Map every claim to a check or gap. Trace every assertion back to a source.
6. Check the map in both directions. Each criterion needs at least one effect. Each effect needs a source.
   Keep the full set of declared criteria in the denominator. One unsupported effect blocks its requirement.
   A dependent effect needs every prerequisite. Source support alone gives no execution credit.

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
