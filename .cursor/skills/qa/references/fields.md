### 2. Input partitions

Use inline specs or requested `generated/<feature>/spec.json` with `{"strength"?: 2, "fields": [...], "rules"?: [...], "exclude"?: [...]}`. Unknown keys fail everywhere. Errors list permitted keys. Partition values the requirement treats alike.
Use `name`, `type` and `partitions` for each partitioned field.

- Use `min` and `max` for `number`, `minLength` and `maxLength` for `string`, only sets for `enum`.
  All permit sets `{"label", "values": [...]}`. Cases use only the first value.
  Partition each required case value separately. Include all mapping, switch and reject values.
  Keep values with empty derived pairs or attributes. Report empty attributes as gaps. Never infer outcomes.
- **Shorthand**. `{"type": "number", "min": 18, "max": 65}` gives one valid range.
  `{"type": "enum", "values": ["PL", "DE"]}` gives one partition per value.
- Use multiples of the smallest meaningful `step` (1, 0.01 for money, 0.1 kg).
  Bounds include endpoints. Shift exclusive bounds one step inward. At 0.1, "exceeds 100" gives `min: 100.1`.
  Omit open bounds.
- Automatic invalid partitions cover outer values and gaps (`below`, `above`, `gap:<a>:<b>`). Add partitions to accept them.
- Always test negatives. Keep automatic partitions and default `invalid` values.
  For unspecified rejection, keep `expected: invalid` and ask "rejection behavior not specified".
  For each exception, cite step 1 evidence inline or in the requested `context.md`. Omit only faults the input cannot receive.
  - For checkboxes or fixed dropdowns, omit both defaults.
  - Use `"invalid": []` only for enforced types, wrong types with named rejection rules in set partitions, or pinned fields tested elsewhere.
    Caller types or a validated schema must enforce the type. Another spec must test pinned field faults.
  - For `"autoInvalid": false`, also require upstream range enforcement (schema `minimum` or `maximum`, an enum) or a relation field.
- `valid: false` expects only `invalid`. For named rejections (`rejected:too-long`, `declined`), use valid partitions with literal rules.
- **`invalid`** lists wrong types or formats. Defaults are `["abc", null]` for `number`, `[null]` for `string` and `["__invalid__"]` for `enum`. Add implied domain values (off-step `0.015` at step 0.01).
  - With `minLength` or `maxLength`, exclude strings from `invalid` and sets. Length partitions cover all strings. The tool repeats `x` and covers oversize strings in `above`.
  - Use a separate field or spec without lengths for format and injection strings.

- Apply these mappings.
  - Use one range per band or tier.
  - Use `enum` flags with `values: [true]` and `values: [false]`.
  - Group equivalent values in sets like `{"label": "eu", "values": ["PL", "DE"]}`.
  - For formats and checksums, use sets on `enum` or `string` without lengths. Give one value per valid and invalid class. For checksums use a published valid sample and change one character for the other case.
  - Assume dates are `number` in the rule unit.
  - Start nonnegative quantities at `min: 0`.
  - Treat undocumented UI limits as open questions. Never use them as bounds.

For conditions between fields, exclusions, state or adapters, read [relations](relations.md) before step 3.

Set `invalidConfidence` on a field only if one status applies to every negative.
The default is `unknown` for generated negatives and `confirmed` for values in an explicit `invalid` array.
Use `assumed` or `unknown` for proposed invalid inputs without a rejection contract.
Model different outcomes as separate partitions with rules. See [outcomes](outcomes.md).
