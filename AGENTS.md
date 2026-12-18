# qaFramework

A TypeScript CLI with zero dependencies. It turns a requirement into test cases with BVA, EP, pairwise or t-wise combination and decision-table rules. Node 22.18 or later runs the `.ts` files directly, so there is no build step.

## Routing

For QA, use the single [qa skill](.cursor/skills/qa/SKILL.md).
For reviews, start `qa_workflow` with `{"step":"start"}` or keep a `qa-framework review` process open.
Submit the requested evidence with each new token. Report completion only after the final step.

Find the governing requirements first. Follow linked criteria and inspect base contracts for each change.
Load each reference only when needed. Reuse the claim map through the final review.
Apply scoped project procedures and identify the source of each requirement.
Choose tools by the behavior and the evidence they can provide.

Never invent a spec format, cases or observations. Use `qa_check` or the trusted CLI for input domains.
Use direct checks for other behavior. Run target code only with consent.
Report findings, untested claims and gaps with evidence. Without subagents, label checklist results `self-review`.

File output goes to the `generated/` folder of the caller. Git ignores that folder, and its files are disposable. Old files in it can use old formats, so never copy them. The repo is project-agnostic: never write the names, hosts, tickets, config or notes of an analyzed system into tracked files. Reference spec: `fixtures/price-calculation.spec.json`.

## Layout

| Path | Purpose |
| --- | --- |
| `src/model/` | Scalar values, field types, formulas and spec validation in memory |
| `src/design/` | EP and BVA samples, tuples, rules, generation and negative cases |
| `src/cli/` | CLI options, file access, coverage reports and the local JS adapter |
| `src/bva.ts`, `src/ep.ts`, `src/pairwise.ts` | Public commands and exports. Keep `--adapter` in the trusted CLI only. |
| `src/spec.ts`, `src/formula.ts`, `src/rules.ts`, `src/tuples.ts` | Public imports for existing callers |
| `src/mcp.ts` | Stdio MCP server with the `qa` prompt, `qa_workflow`, `qa_plan`, `qa_check`, `bva`, `ep` and `pairwise`. File paths stay inside `cwd` or `fixtures/`. `out` is only a `.json` file under `generated/`. |
| `src/mcp/` | Tool schemas, path checks, worker processes and response limits |
| `src/guide.ts`, `src/workflow.ts`, `src/plan.ts` | QA guide, CLI commands and public imports |
| `src/qa/` | Ordered review sessions, claim inventory, evidence, coverage, audits and comparisons |
| `src/evaluate.ts`, `evals/` | Offline requests and scoring for model comparisons |
| `src/check.ts`, `tests/` | Run all tests with `npm test` or one group with `npm test -- qa`. |
| `fixtures/` | Tracked acceptance data: test-design.org exercises and adapter examples |
| `spec.example.json` | Minimal spec for the self-check |
| `.cursor/skills/`, `.cursor/agents/` | The single qa skill, its references and the agents `test-case-designer`, `test-spec-reviewer` and `change-judge` |
| `.cursor/rules/typescript-style.mdc` | Code style for `tests/**/*.ts`, `src/**/*.ts` and `installer/*.mjs` |
| `.cursor/rules/writing-ste.mdc` | STE rules and glossary for the docs, skills, agents and rules |
| `.cursor-plugin/plugin.json`, `mcp.json` | Cursor plugin manifest |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` | Claude Code plugin manifest (skill, agents by file, inline MCP server) and its marketplace with one plugin |
| `.claude/skills`, `.claude/agents` | Symlinks to `.cursor/` for Claude Code use in this repo |
| `installer/` | `qa-framework.mjs` selects `setup.mjs` for installation or `portable.mjs` for `mcp`, `guide`, `review`, `plan` and `check`. Keep the runtime file list current. Use plain `.mjs` because Node refuses type stripping under `node_modules`. |
| `installer/detect.mjs`, `installer/plan*.mjs` | Read host state and plan the steps for Claude Code and Cursor. |
| `installer/execute.mjs`, `installer/verify.mjs`, `installer/doctor.mjs` | Apply steps, check the installed workers before cleanup and diagnose problems. |

## Design rules

- Keep one QA entry. Choose checks from the behavior and evidence, even when the source is a new tracker.
- Keep the model independent of the CLI and MCP. Design functions use the model. QA functions use both.
- Put each rule in one function. In tests, calculate expected values independently.
- Start with a function that takes data and returns a result. Add a shared interface when two implementations need it.
- Treat a missing value and an explicit `null` separately. Keep source claims, test assertions and observations separate.
- Audit supplied cases before generating new ones. A generated case cannot close a gap in the supplied suite.
- Keep planning separate from writes. Verify the installed workers before removing old links.
- When you add a runtime module, update `installer/portable.mjs` and run `npm test -- contracts`.
- Keep `qaRuntimeLayout` in `package.json`. It distinguishes the modular package from cached copies of the flat 0.5.4 release.

## Commands

Run `npm run format`, then `npm test`, `npm run typecheck` and `npm run format:check`. All three must pass before a change is done. `npm run setup -- doctor` checks the installed plugin in Claude Code and Cursor.

Write docs in STE. See `.cursor/rules/writing-ste.mdc`.

Add each new agent to `agents` in `.claude-plugin/plugin.json`, or the self-check fails. Keep `name` and `description` the same in the two `plugin.json` files and in the `marketplace.json` entry. Match the version in both plugin manifests, `package.json` and `src/version.ts`. Never add a version to the marketplace entry. Increase it for each release, because GitHub installs keep the cached copy until it changes. The marketplace name is `siarhei-zavadski`, and the install ID is `qa-framework@siarhei-zavadski`.

Never add these items:

- a root `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md`. Each one stops Claude Code from reading `AGENTS.md`. A root `CLAUDE.md` also fails `claude plugin validate --strict`.
- a root `.mcp.json`. It will load here as a broken project server.
- a top-level `bin/`. Claude Code puts it on the Bash `PATH`, and claude.ai rejects the plugin.
- `dependencies`, or a `build`, `prepare`, `prepack`, `preinstall`, `install` or `postinstall` script in `package.json`. They make `npx github:` install the devDependencies.

Validate with `claude plugin validate .claude-plugin/marketplace.json --strict` and `claude plugin validate .claude-plugin/plugin.json --strict`. Never validate `.claude`, because it exits with code 1 on the symlinked folders. Sessions do follow those symlinks.

In Claude Code, only `disallowedTools: Write, Edit, NotebookEdit` and their instructions make `test-spec-reviewer` and `change-judge` read-only. They keep Bash, so this is not a sandbox guarantee.

## Known limits

The `design` and `relations` references give the limits for relations, state, formulas, string lengths and negative masking. Other limits:

- Not supported at all: generated event sequences, timing and races. An expected trace for a sequence needs a second implementation. List them as gaps.
- 12 significant digits: a result that is short of a half step by less than the 12th digit still rounds up. This occurs in 4,744 of 5,315,415,000 annuity rows.
- Use optional `claimIds` on decision rules and keep the full mapping for claims outside the rules. The tool is not qualified or validated for any standard.
- The tool accepts up to 1,000,000 tuples before it applies `exclude`. For 20 fields with 10 values each, strength 2 gives 19,000 tuples. Strength 3 gives 1,140,000 tuples and exceeds the limit.
- A very large `maxLength` (1048576) gives megabytes of JSON, so pass `out`. MCP stdout and stderr each stop at 100,000 characters. Runs over 120 s are stopped.
