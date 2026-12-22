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
  For each exception, cite step 1 evidence inline or in the requested `context.md`. Omit only faults the input cannot receive.
  - For checkboxes or fixed dropdowns, omit automatic partitions and default invalid values.
  - Use `"invalid": []` only for enforced types, wrong types with named rejection rules in set partitions, or pinned fields tested elsewhere.
    Caller types or a validated schema must enforce the type. Another spec must test pinned field faults.
  - For `"autoInvalid": false`, also require upstream range enforcement (schema `minimum` or `maximum`, an enum) or a relation field.
- **`valid: false`** marks invalid classes (`{"label": "tooLong", "minLength": 65, "valid": false}`). Cases expect only `invalid`. For named rejections (`rejected:too-long`, `declined`), use valid partitions with literal rules.
- **`invalid`** lists wrong types or formats. Defaults are `["abc", null]` for `number`, `[null]` for `string` and `["__invalid__"]` for `enum`. Add implied domain values (off-step `0.015` at step 0.01).
  - With `minLength` or `maxLength`, exclude strings from `invalid` and sets. Length partitions cover all strings. The tool repeats `x` and covers oversize strings in `above`.
  - Use a separate field or spec without lengths for format and injection strings.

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
