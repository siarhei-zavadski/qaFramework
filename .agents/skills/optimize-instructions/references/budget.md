# Select optional context under a budget

Use this for competing examples, troubleshooting notes or background. For simple edits, compare the complete drafts directly.

1. Choose one execution path and one unit. Include the description, instructions, wrappers, separators, and any references actually loaded on that path. Reserve space for other inputs and output if the limit applies to the whole interaction. Count the *assembled* text again after selection. Token counts across boundaries can differ. Without a matching tokenizer report characters or words and leave a token cap unverified.
2. Pin the full working minimum with `required: true`, including exceptions, fallback, routing and prerequisites. Combine dependent clauses. Evaluate mutually exclusive drafts separately. Keep every other block independently usable with the minimum. Treat conflicting or harmful text as a defect before selection.
3. Define observable cases before scoring. Credit an optional block only if it supplies enough information with the minimum to deal with that case. Use equal positive integer weights unless the user or measured workload supports different priorities. Mark inferred coverage as an estimate. Use dry examples or IDs only.
4. Run `python3 scripts/select.py` from the skill folder with JSON on stdin. The script reads no target files and writes no changes. Supply all costs in the same unit. Omitted blocks are candidates for removal or conditional loading. Check each omission manually.

Example with illustrative word costs, one mandatory core and three candidate examples

```json
{
  "budget": 100, "unit": "words",
  "weights": {"basic": 1, "blank": 1, "quoted": 1, "unicode": 1},
  "blocks": [
    {"id": "core", "required": true, "cost": 60, "covers": ["basic"]},
    {"id": "long", "cost": 38, "covers": ["basic", "blank", "quoted"]},
    {"id": "short", "cost": 20, "covers": ["blank", "quoted"]},
    {"id": "names", "cost": 16, "covers": ["unicode"]}
  ]
}
```

Expect core, short and names at 96 words with four cases. For an infeasible core, exit 2 reports the shortfall. For invalid input, exit 1 reports the problem.

The objective sums each covered case's weight once. With fixed coverage sets and positive weights, adding a block can only contribute cases still missing. This gives diminishing returns and avoids paying twice for duplicate evidence. Up to 16 viable optional blocks, enumerate all feasible subsets and prefer lower cost, then fewer blocks on tied coverage. Above that, compare greedy marginal weight per unit against the best feasible single addition. Treat this as a heuristic. Without Python, apply the same greedy comparison by hand.

Interpret optimality only for the supplied costs, coverage and weights. Check the draft against actual tasks, especially cases needing several pieces of information. If real workload frequencies are available, compare weighted mean loaded cost and worst path separately. Keep total successful-task cost in view when shorter instructions cause retries.
