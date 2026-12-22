### 2. Model every input as partitions

By default, keep the spec inline. For requested files, use `generated/<feature>/spec.json`. Use this shape: `{"strength"?: 2, "fields": [...], "rules"?: [...], "exclude"?: [...]}`. An unknown key at any level fails, and the error gives the permitted keys. A field is a list of partitions, equivalence classes that the requirement treats alike:

```json
{"name": "price", "type": "number", "step": 0.1, "partitions": [{"label": "low", "min": 0, "max": 100}, {"label": "mid", "min": 100.1, "max": 199.9}, {"label": "high", "min": 200}]}
```

- **Types**: `number` uses `min` and `max`. `string` uses `minLength` and `maxLength`. `enum` has value sets only. Each type can have a set partition `{"label", "values": [...]}`. Cases use only the first value of a set partition, so put values that each need a case into their own partitions. Give each value that the code names in a mapping, a switch or a reject list its own partition. Do not remove a value because a derived pair or attribute is empty. Record the empty attribute as a gap, not as an expected outcome. Shorthand: `{"type": "number", "min": 18, "max": 65}` is one valid range. `{"type": "enum", "values": ["PL", "DE"]}` is one partition for each value.
- **Bounds are inclusive**: exclusive wording moves the bound one step. At step 0.1, "exceeds 100" is `min: 100.1`. A missing `min` or `max` is open-ended. `step` is the smallest meaningful increment (1, 0.01 for money, 0.1 kg). Bounds are multiples of it.
- **Auto invalid partitions** fill gaps and the outer sides: `below`, `above`, `gap:<a>:<b>`. To make such values valid, add a partition.
- **Always test negatives**, even if the requirement is silent. Keep the auto partitions and the default `invalid` values. If the requirement does not specify the rejection, keep `expected: invalid` and add the open question "rejection behavior not specified". Drop them only where step 1 shows that the input cannot have such values. Cite evidence inline or in the requested `context.md`:
  - A checkbox or a fixed dropdown drops both.
  - `"invalid": []` is permitted for a type that the caller's types or a validated schema guarantee. It is also permitted for wrong-type values modeled as set partitions with named rejection rules, and for a pinned field whose faults another spec tests.
  - `"autoInvalid": false` also needs the range enforced upstream (schema `minimum` or `maximum`, an enum) or a relation field.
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
