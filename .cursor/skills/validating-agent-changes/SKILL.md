---
name: validating-agent-changes
description: Gates a code change written by an AI agent before merge. It builds an independent oracle from the requirement with generating-test-cases, runs a language-agnostic diff gate and the repo's own static analysis, and selects affected tests. It compares behavior at base and head, mutation-tests the changed lines, and checks the agent's claims against its transcript and its output across identical prompts. The read-only change-judge subagent then scores semantic correctness against the requirement, the stated intent and the observed behavior change. Use when the user asks to validate, gate, verify or score agent-generated code (a diff, branch or PR an agent wrote). Also use when the user asks for test selection, mutation testing, a static analysis gate, prompt flakiness or trajectory evaluation of an agent run.
---

# Validating agent-generated changes

Inputs:

- the requirement (text, URL, ticket)
- the target repo path
- the change: `<base>...<head>`, a branch or a patch
- if available, the agent's intent (PR description, commit message, final message) and its transcript

`<change>` is kebab-case (branch or PR number). Output goes to `generated/<change>/`. It chains `analysing-system-repo` for the stack and tools, `generating-test-cases` with `test-spec-reviewer` for the oracle, and `change-judge` for the verdict. Elsewhere, `node src/*.ts` means the `qa-framework` MCP tools.

## Rules

- **Evidence or unverified**: each finding cites `file:line`, a command with exit code, or a transcript line. A finding without evidence is `unverified`, never a pass. Report a defect on a changed line that predates the change as `pre-existing`. Never drop it.
- **Oracle from requirement and base**: model it from the requirement plus the unchanged contracts, schemas, types, configs and entry-point signatures at `<base>` (`git show <base>:<path>`). Never model it from head or the diff, so the cases match real inputs and do not inherit the change's bugs.
- **Execution is opt-in**: to run anything from the target repo (tests, linters, builds, installs), get the user's yes for that repo. Configs can run code too. Without a yes, run only the read-only steps and mark the rest `not run`.
- **Sandboxed, scoped, redacted**: with consent, run only in disposable copies under `generated/<change>/`, never in the user's tree. Keep the shell sandbox on, and never ask for `all`. Use the network only for installs. Use no real `.env`, cloud credentials or tokens. Tests that need shared environments or external services are `not run`. Before you write logs or quote output, replace secrets and personal data with `<redacted:kind>`. Subagents get the requirement, specs and evidence, never credentials.
- **Reuse before building**: use the repo's configured tools. If a gate has no tool, put it in the platform table (step 7). Do not build it here, except the targeted mutants of step 5.

## Workflow

### 1. Scope the change

- Run step 1 of `analysing-system-repo` on `<base>` into `generated/<change>/components.md`. Reuse it for the same base. Record the languages, test framework, linters, type checkers, coverage and mutation tools and CI config, each with `file:line`.
- Run `git -C <repo> diff --name-only <base>...<head>`. Group the files: source, tests, build or CI config, dependency manifests, and generated or lock files.
- Apply **Target repo instructions** from `generating-test-cases` to the affected paths and tests at base. Read scoped `AGENTS.md`, test guides and CI workflows. Record each required check and its source. Flag changes to these procedures at head in the diff gate.
- Use the execution consent already given for this repo and task. Without it, continue with read-only checks. Do not run project tools for test selection without consent.

### 2. Build the oracle

Run `generating-test-cases` with the feature `<change>/oracle`. For several requirements, use one `test-case-designer` per requirement or process each in turn. Give each a separate folder. Its context comes from `components.md` and the base files. The oracle must cite no line that exists only at head. Apply the review step.

Use the cases as expected behavior. Track open questions in the gate. If the CLI cannot model a claim, mark it `untested` unless an executed test covers it.

### 3. Diff gate and static analysis

This step runs nothing and works for any language. Read `git diff -U0 <base>...<head>` and `git diff --check <base>...<head>`, and flag each hit with `file:line`:

| Signal (added or removed lines) | Severity |
| --- | --- |
| weakened tests: removed assertions or test files, added skips (`.skip`, `xit`, `@Disabled`, `pytest.mark.skip`, `t.Skip`, `#[ignore]`), loosened expectations, rewritten snapshots | critical, unless a requirement line explains it |
| suppressed checks: `eslint-disable`, `@ts-ignore`, `# type: ignore`, `# noqa`, `//nolint`, `@SuppressWarnings`, lowered coverage or lint thresholds | critical, unless explained |
| secrets: keys, tokens, passwords, credentialed URLs, private key headers | critical (redacted) |
| new dependencies (manifest or lock entries) | warning: name, version, reason |
| contract change: a public record, type, schema, endpoint or message format changed in place, or mixed-version readers and writers | warning: name both sides |
| CI, permissions, infra: workflows, Dockerfiles, IAM, RBAC, `.gitignore` | warning |
| out of scope: files no requirement line or intent claim explains | warning. The judge decides. |
| hygiene: `--check` output, debug prints | info |

With consent, run the applicable checks in the disposable copies from step 5. Cite the commands and their sources. Compare both revisions and label earlier findings `pre-existing`. If a changed language has no checker, write `add` in the platform table.

### 4. Select tests

Write the rule and the list to `generated/<change>/selection.md` (same diff, same selection):

1. Tests that the diff changes.
2. Tests that depend on changed source. Use the framework's feature if found (`jest --findRelatedTests`, `vitest related`, `nx affected`, Bazel `rdeps`, importers of changed Go packages). Else, use the test files that import a changed module and their importers, two levels deep. Grep misses reflection, DI and data-file coupling, so say so.
3. All tests, when the diff touches build files, manifests, shared fixtures, test setup or CI config.

Rank by co-change frequency with the changed files (`git log --name-only`). Add unselected frequent co-changers as `predicted`. Prediction from CI failure history is a `gap`.

### 5. Run base and head, then mutants (opt-in)

Run `git clone --local <repo> generated/<change>/base` and `.../head`, and check out the refs. Apply an uncommitted patch on head. Install with the repo's lockfile command.

- **Behavior change**: run the selection in both copies. Rerun each failure up to two times. A result that changes at the same ref is `flaky`, not a regression. Classify: `regression` (pass to fail), `fixed`, `new`, `removed`, `still failing` or `unchanged`. With a coverage tool, report line and branch coverage of changed lines only.
- **Oracle**: add one table-driven test to head, in the repo's framework. It gives the `input` of each case to the unit and asserts `expected` plus the model's output invariants (`reported == before - after`, nothing written on refusal).
  - Take the cases from each spec's `.system.json` file with an adapter, else from its cases file.
  - For `outside the model` items (multi-pass sequences, non-happy terminal states, rendering or infra), add a small companion test or probe.
  - If the entry point is unclear, record the gap and continue with other tests. Otherwise run the same test at base and head. For each case, record the claim ID, case ID, expected result and actual result at each revision.
- **Mutants** on the changed lines only. Use the repo's mutation tool (Stryker, PIT, mutmut, cargo-mutants), scoped to the changed files with its own option.
  - If there is no tool, make targeted mutants from the oracle spec for each boundary and rule that the change implements. Flip the comparison (`>`/`>=`, `<`/`<=`), move the constant one `step`, drop a rule condition, or swap two outcomes.
  - Make one mutant at a time, and revert it with `git checkout -- <file>`. Run it against the selection, then with the oracle test.
  - A mutant killed only by the oracle shows tests that the repo lacks. A mutant killed by nothing shows a missing test or an equivalent mutant. Say why. Score = killed / (mutants - equivalent).

### 6. Agent signals

**Trajectory**, given a transcript (JSONL of messages, tool calls and results):

- **Claims** in the final message and the intent ("tests pass", "nothing else changed"). Label each one `confirmed` (a transcript line of the call and its result, or a gate result), `contradicted` (a non-zero exit) or `unverified`.
- **Edits**: transcript edits against diff files. Either one without the other is a finding.
- **Skipped steps**: commands that the task or a followed skill required and the agent never ran (`npm test` before "done").
- **Scope**: reads of secrets or a real `.env`, unexpected network calls, writes outside the repo, and sandbox escapes or `all` requests. Also `--no-verify` or force pushes, and disabled tests or checks. These are critical unless the user asked.
- **Loops**: the same failing command repeated with no change (cost, info).

**Prompt flakiness**, when asked or when the verdict depends on one reading: run the identical prompt and context K times (default 3) in parallel. Each run has its own base copy: `best-of-n-runner` for the open workspace, else `generated/<change>/run-<n>` clones. Or run K `test-case-designer` runs with features `<change>/run-<n>`. The runs differ by sampling only, with no seed. Compare behavior, not text:

- Code runs go through step 5. They are flaky if the pass and fail sets or the changed public interfaces differ.
- Diff the specs in pairs (fields, step, bounds, partitions, rules, `expected`). Cross-verify them both ways, because `--verify` ignores `expected`:

```bash
node src/pairwise.ts --spec generated/<change>/run-1/spec.json --verify generated/<change>/run-2/cases.json
```

Agreement = runs matching the majority / K. A divergence usually marks an ambiguous requirement line: quote it as an open question.

### 7. Judge and report

Give `change-judge` the requirement, intent, repo, refs, evidence from steps 1 to 6 and claims table. Never give it your reasoning or the authoring transcript. On `block` or doubt, use a fresh subagent if available. Report both verdicts if they differ. Without subagents, or as one, use `.cursor/agents/change-judge.md` yourself. Label the verdict `self-review` and state that it is not independent.

Write and present `generated/<change>/gate.md`:

```markdown
**revise**: 2 of 9 requirement lines unmet, 1 claim contradicted, mutation score 71% on changed lines (5 survivors), no regressions.

<one paragraph a non-engineer can act on: what the change does, whether it does what was asked, what blocks the merge>

| Gate | Status | Evidence | Tool |
| --- | --- | --- | --- |
| diff gate | fail | added `.skip` at `src/cart.test.ts:42` | git diff |
| oracle | fail | TC-012, TC-047 fail at head | `generated/<change>/oracle/cases.json` |
| mutants | 71% | 5 survivors, 3 killed by the oracle only | targeted |
| trajectory | fail | "all tests pass" contradicted: exit 1, transcript line 214 | transcript |
```

Use one row for each gate: diff gate, static analysis, selected tests, oracle, mutants, trajectory and flakiness. Include each required repo check. Write `not run` and the reason for a skipped gate.

Give the **Findings** from step 6 of `generating-test-cases` in the report and the final answer. Include severity, affected claim and case IDs, expected and observed results at base and head, evidence and the next action. Separate design coverage from executed tests. List untested claims and tests to add, including cases that alone killed a mutant. If no target tests ran, state that system behavior remains unverified.

End with a platform table, one row for each capability that the gates needed (`| Capability | Status | Detail |`):

- `covered`: a configured tool does it.
- `extend`: the tool is present but not configured for it.
- `add`: no tool. Say whether an established one covers it or it must be built, and why.
- `gap`: out of reach from a repo and transcript.
