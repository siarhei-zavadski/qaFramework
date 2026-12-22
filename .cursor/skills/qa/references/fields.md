### 2. Model every input as partitions

Default to an inline spec. For file output use `generated/<feature>/spec.json`: `{"strength"?: 2, "fields": [...], "rules"?: [...], "exclude"?: [...]}`. Unknown keys fail at every level. Errors list permitted keys. Each field lists partitions, the classes the requirement treats alike:

```json
{"name": "price", "type": "number", "step": 0.1, "partitions": [{"label": "low", "min": 0, "max": 100}, {"label": "mid", "min": 100.1, "max": 199.9}, {"label": "high", "min": 200}]}
```

- **Types**. Use `min` and `max` for `number`, `minLength` and `maxLength` for `string`, and only sets for `enum`.
  All types permit sets `{"label", "values": [...]}`. Cases use only the first value.
  Give each value that needs a case its own partition. Include every value in a mapping, switch or reject list.
  Keep values with empty derived pairs or attributes. Record the empty attribute as a gap. Never infer an outcome from it.
- **Shorthand**. `{"type": "number", "min": 18, "max": 65}` gives one valid range.
  `{"type": "enum", "values": ["PL", "DE"]}` gives one partition per value.
- **Bounds**. Use multiples of the smallest meaningful `step` (1, 0.01 for money, 0.1 kg).
  Bounds are inclusive. Move an exclusive bound one step inward. At step 0.1, "exceeds 100" gives `min: 100.1`.
  Omit `min` or `max` for an open end.
- **Automatic invalid partitions** cover gaps and outer values (`below`, `above`, `gap:<a>:<b>`). Add a partition to accept these values.
- **Always test negatives**. Keep automatic partitions and default `invalid` values.
  For unspecified rejection, keep `expected: invalid` and ask "rejection behavior not specified".
  For each exception, cite step 1 evidence inline or in the requested `context.md`. Omit faults only where the input cannot receive those values.
  - For a checkbox or fixed dropdown, omit automatic partitions and default invalid values.
  - Use `"invalid": []` only for enforced types, wrong types with named rejection rules in set partitions, or pinned fields tested elsewhere.
    The caller's types or a validated schema must guarantee an enforced type. Another spec must test the pinned field's faults.
  - For `"autoInvalid": false`, also require upstream range enforcement (schema `minimum` or `maximum`, an enum) or a relation field.
- **`valid: false`** marks a declared class as invalid (`{"label": "tooLong", "minLength": 65, "valid": false}`). Its cases expect only `invalid`. A rejection that the requirement names (`rejected:too-long`, `declined`) is a valid partition with a literal rule.
- **`invalid`** lists wrong-type or wrong-format values. The defaults are `["abc", null]` for `number`, `[null]` for `string` and `["__invalid__"]` for `enum`. Add the domain values that the requirement implies (off-step `0.015` at step 0.01).
  - A string with `minLength` or `maxLength` cannot have strings in `invalid` or set values. Each one falls in a length partition, generated values are `x` repeated, and oversize values are already `above`.
  - Put format and injection strings on a separate field or spec without lengths.

- **Wording**:
  - Each band or tier is one range.
  - A yes or no flag is an `enum` with `values: [true]` and `values: [false]`.
  - Values that are alike share a set partition: `{"label": "eu", "values": ["PL", "DE"]}`.
  - Format and checksum rules (email, IBAN) are set partitions on an `enum` or a `string` without lengths. Use one value for each format class, valid and invalid. For a checksum, use a published valid sample and that sample with one character changed.
  - Dates are `number` in the rule's unit, as an assumption.
  - A quantity that cannot be negative starts at `min: 0`.
  - UI limits not in the text (HTML `min`, `max`) are an open question, not a bound.

For conditions between fields, exclusions, state or adapters, read [relations](relations.md) before step 3.

Set `invalidConfidence` on a field only if one status applies to every negative.
The default is `unknown` for generated negatives and `confirmed` for values in an explicit `invalid` array.
Use `assumed` or `unknown` for proposed invalid inputs without a rejection contract.
Model different outcomes as separate partitions with rules. See [outcomes](outcomes.md).
