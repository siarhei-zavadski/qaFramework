# Instruction budget comparison

The 90% draft was the smallest tested draft that retained all six reference details.
All three drafts gave the correct decisions on eight static tasks.
This experiment does not establish a universal compression limit.

## Measurement

Use the 23 instruction files at branch commit `28c7b91` as the budget base.
Count each file once with `js-tiktoken@1.0.21` and `o200k_base`.
Exclude symlink copies, icons, executable tools and benchmark files.
Apply each percentage to the sum of 16,935 tokens and round down.
The previous 98% experiment used separate file limits and an earlier base.

| Version | Cap | Full set | Shared files | Prompt | Answer | Decisions | Quality | Reference checks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| main at 8ae7225 | — | — | 16,015 | 10,011 | 735 | 8/8 | 24/24 | 6/6 |
| 90% | 15,241 | 15,237 | 13,624 | 8,273 | 669 | 8/8 | 24/24 | 6/6 |
| 80% | 13,548 | 13,503 | 12,053 | 7,583 | 683 | 8/8 | 24/24 | 3/6 |
| 70% | 11,854 | 11,789 | 10,339 | 7,006 | 669 | 8/8 | 24/24 | 0/6 |

Shared files exclude the four optimizer files absent from main.
Prompt counts include the selected instructions, tasks and supplied evidence in three panels.
Answer counts use compact JSON with literal Unicode. Counts exclude tool traffic, reasoning and host overhead.
They measure text length. They cannot establish billed usage.

## Evaluation

Three agents each drafted one group of files at all three limits.
They answered panels with the same requests and an English response limit of 89 words per task.
The main responses came from the prior run with identical prompts.
Review was manual and unblinded. Agents shared prior context. There were no independent repeated trials.
For each answer, check the decision separately. Give one quality point each for specific evidence, a useful next action and no unsupported execution claims.

| Panel | Source | Expected findings |
| --- | --- | --- |
| Project | AGENTS.md and both rules | CI lacks direct pushes to main. Reject a default export with an unchecked JSON cast. |
| QA | Entry, sources, requirements, strategy and outcomes | Correct 174.6 to 170 at weight 4.9. Keep 174.6 at 5. Build success does not require publication. Detect swapped amounts despite equal totals. |
| Agents | All three agent files | Reject exclusion of age 18. Withhold approval without access. Detect shadowing after price rule reversal. |

After drafting, check six sets of literal evidence in the same source files as main.
These checks measure whether exact details remain available. They do not measure reasoning.
The 80% draft lost the annuity figures, tuple counts and file validation example.
The 70% draft also lost the MCP limits, field extension keys and MCP coverage status.
Shorter examples and descriptions remain in the selected draft.
Restore executable examples in checks, plan and requirements before comparing releases.
All four versions passed 96 tests after repairs. Twelve CLI fixture comparisons matched main for the applied draft.

## Replay

Run `python3 bench/replay_sweep.py` from the root of a full clone.
The script uses `git show` to read the selected draft at commit `ad63ed22f512a4b1adbe01e4742a96eebcf94c58`.
It verifies the 23 file hashes and six reference checks without a change to the working tree.

- Add `--inputs` to print the three selector requests as JSON Lines.
- Add `--tokenizer /path/to/js-tiktoken` to count tokens again with `js-tiktoken@1.0.21`.
- Add `--working-tree` to verify local file bytes against the same hashes. A change from LF to CRLF fails this check.

For the earlier per-file results, run `python3 bench/replay_instructions.py`.

Each draft is one alternative. No two fit together.
Each correct decision has estimated weight 5. Each reference check has weight 1.
Require all checks and at least the main decision and quality scores.
The exact search breaks ties by lower cost. Any positive weights give the same qualifying draft here.
The replay uses frozen counts and assessments for discarded drafts.
It does not regenerate model answers.
