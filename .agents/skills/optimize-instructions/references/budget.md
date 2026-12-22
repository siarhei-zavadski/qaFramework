# Select optional context under a budget

Compare simple drafts directly. Score only competing examples, troubleshooting notes or background.

1. Use one unit per path. Include metadata, wrappers, separators, instructions and loaded references. For interaction limits, reserve other inputs and output.
2. Pin the minimum with `required: true`, including exceptions, fallback, routing and prerequisites. Bundle dependent clauses. Compare incompatible drafts separately. Resolve harmful text and conflicts first.
3. Define observable cases. Credit a block only for cases it covers with the core alone. Use equal weights unless user priorities or workload data justify differences. Label estimates. Use synthetic data or IDs.
4. From the skill folder, send JSON on stdin to `python3 scripts/select.py`. It reads and changes no target files. Review omissions before removal or conditional loading.

Use a nonnegative integer budget, positive integer costs and weights, unique block IDs and known case names. The optional `required` flag is boolean. Duplicate JSON keys are invalid.

Example with illustrative word costs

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

## What the result means

For a fixed core and additive costs, maximize the sum of weights in the union of covered cases. Count each case once, including core coverage. Then minimize cost, then block count. A new block adds only cases still absent. With fixed coverage and positive weights, this gain cannot increase as the selection grows. This argument excludes interactions that require two separate optional blocks.

Ignore optional blocks that cannot fit beside the core or add no cases beyond it. The script reports `exact` in these regimes.

- Up to 16 viable options, search feasible subsets or use an equivalent shortcut.
- For equal costs and disjoint gains, take the highest weights that fit.
- Up to 64 options with at most 12 distinct new cases, keep the cheapest prefix per coverage set. Break cost ties by fewer blocks.
- For larger searches, let `k` be the largest number of cheapest options that fit. Search if the number of subsets of sizes zero through `k` is at most 65,536. This upper bound includes all feasible subsets.

Otherwise `greedy+singleton` adds feasible blocks by marginal weight per cost. It removes redundant options, refills freed space and compares the result with the best single addition. This heuristic can miss the optimum. Without Python, use the same heuristic and label it as such.

Check actual task behavior and remeasure the assembled text before claiming a saving. Token boundaries can change costs. Without a matching tokenizer, report words or characters and mark token limits unverified. For known workload frequencies, compare the weighted mean and worst path separately. Include retries in successful-task costs.
