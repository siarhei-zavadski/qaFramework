# qaFramework

A TypeScript CLI with zero dependencies. It turns a requirement into test cases with BVA, EP, pairwise or t-wise combination and decision-table rules. Node 22.18 or later runs the `.ts` files directly, so there is no build step.

## Routing

For QA, read the applicable project instructions before you select checks.
Use the rules for the target folders and record their sources. Keep project
procedures separate from the requirements that define expected behavior.
If the host has no subagents, apply the review checklists and label the result `self-review`.

- **Design, generate or review test cases or test data** for a requirement (text, URL, ticket): follow `.cursor/skills/generating-test-cases/SKILL.md` from step 0. Never write cases by hand, and never invent a spec format. If there are several requirements, start one `test-case-designer` subagent for each requirement. Run `test-spec-reviewer` before you show the cases.
- **A local repo path, tests for that system or its infrastructure**: follow `.cursor/skills/analysing-system-repo/SKILL.md`.
- **Validate, gate or score a change that an agent wrote** (diff, branch, PR), or test selection, mutation testing, prompt flakiness and trajectory checks: follow `.cursor/skills/validating-agent-changes/SKILL.md`. It runs the target code only with consent, and it ends with `change-judge`.

For an MCP client, start with the `qa` prompt or `qa_workflow`. With no file access, keep the context inline and give the spec to `qa_check`. Report findings with claim IDs, case IDs and evidence. Separate system observations from model coverage. List the checks that did not run.

File output goes to the `generated/` folder of the caller. Git ignores that folder, and its files are disposable. Old files in it can use old formats, so never copy them. The repo is project-agnostic: never write the names, hosts, tickets, config or notes of an analyzed system into tracked files. Reference spec: `fixtures/price-calculation.spec.json`.

## Layout

| Path | Purpose |
| --- | --- |
| `src/spec.ts` | Spec model, JSON validation, `FIELD_TYPES`, CLI helpers |
| `src/bva.ts`, `src/ep.ts` | Value techniques, one CLI for each |
| `src/pairwise.ts` | t-wise generation, negative cases, `--verify`, `--adapter`. `--adapter` is for the CLI only, because it imports local JS. Never add it to `src/mcp.ts`. |
| `src/tuples.ts` | Tuple index, field combinations, positive rows and coverage reports |
| `src/rules.ts` | Decision-table outcomes and rule coverage |
| `src/formula.ts` | `=` formulas, without eval |
| `src/mcp.ts` | Stdio MCP server with the `qa` prompt, `qa_workflow`, `qa_check`, `bva`, `ep` and `pairwise`. File paths stay inside `cwd` or `fixtures/`. `out` is only a `.json` file under `generated/`. |
| `src/guide.ts`, `src/workflow.ts` | Portable skills and review checklists, inline checks and observed results |
| `src/check.ts` | Self-check (`npm test`) |
| `fixtures/` | Tracked acceptance data: test-design.org exercises and adapter examples |
| `spec.example.json` | Minimal spec for the self-check |
| `.cursor/skills/`, `.cursor/agents/` | The three skills above, and the agents `test-case-designer`, `test-spec-reviewer` and `change-judge` |
| `.cursor/rules/typescript-style.mdc` | Code style for `src/**/*.ts` and `installer/*.mjs` |
| `.cursor/rules/writing-ste.mdc` | STE rules and glossary for the docs, skills, agents and rules |
| `.cursor-plugin/plugin.json`, `mcp.json` | Cursor plugin manifest |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` | Claude Code plugin manifest (skills, agents by file, inline MCP server) and its marketplace with one plugin |
| `.claude/skills`, `.claude/agents` | Symlinks to `.cursor/` for Claude Code use in this repo |
| `installer/` | `qa-framework.mjs` selects `setup.mjs` for installation or `portable.mjs` for `mcp`, `guide` and `check`. Keep the runtime file list current. Use plain `.mjs` because Node refuses type stripping under `node_modules`. |

## Commands

Run `npm run format`, then `npm test`, `npm run typecheck` and `npm run format:check`. All three must pass before a change is done. `npm run setup -- doctor` checks the installed plugin in Claude Code and Cursor.

Write docs in STE. See `.cursor/rules/writing-ste.mdc`.

Add each new agent to `agents` in `.claude-plugin/plugin.json`, or the self-check fails. Keep `name` and `description` the same in the two `plugin.json` files and in the `marketplace.json` entry. Match the version in both plugin manifests, `package.json` and `serverInfo` in `src/mcp.ts`. Never add a version to the marketplace entry. Increase it for each release, because GitHub installs keep the cached copy until it changes. The marketplace name is `siarhei-zavadski`, and the install ID is `qa-framework@siarhei-zavadski`.

Never add these items:

- a root `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md`. Each one stops Claude Code from reading `AGENTS.md`. A root `CLAUDE.md` also fails `claude plugin validate --strict`.
- a root `.mcp.json`. It will load here as a broken project server.
- a top-level `bin/`. Claude Code puts it on the Bash `PATH`, and claude.ai rejects the plugin.
- `dependencies`, or a `build`, `prepare`, `prepack`, `preinstall`, `install` or `postinstall` script in `package.json`. They make `npx github:` install the devDependencies.

Validate with `claude plugin validate .claude-plugin/marketplace.json --strict` and `claude plugin validate .claude-plugin/plugin.json --strict`. Never validate `.claude`, because it exits with code 1 on the symlinked folders. Sessions do follow those symlinks.

In Claude Code, only `disallowedTools: Write, Edit, NotebookEdit` and their instructions make `test-spec-reviewer` and `change-judge` read-only. They keep Bash, so this is not a sandbox guarantee.

## Known limits

The `generating-test-cases` skill gives the modeling limits: relations, state, formulas, string lengths and negative masking. Other limits:

- Not supported at all: generated event sequences, timing and races. An expected trace for a sequence needs a second implementation. List them as gaps.
- 12 significant digits: a result that is short of a half step by less than the 12th digit still rounds up. This occurs in 4,744 of 5,315,415,000 annuity rows.
- Regulated use: cases have no requirement IDs. Trace them through the requirement-to-spec mapping of the designer. The tool is not qualified or validated for any standard.
- The tool accepts up to 1,000,000 tuples before it applies `exclude`. For 20 fields with 10 values each, strength 2 gives 19,000 tuples. Strength 3 gives 1,140,000 tuples and exceeds the limit.
- A very large `maxLength` (1048576) gives megabytes of JSON, so pass `out`. MCP stdout and stderr each stop at 100,000 characters. Runs over 120 s are stopped.
