# qaFramework

A TypeScript CLI with zero dependencies. It turns a requirement into test cases with BVA, EP, pairwise or t-wise combination and decision-table rules. Node 22.18 or later runs the `.ts` files directly, so there is no build step.

## Routing

- **Design, generate or review test cases or test data** for a requirement (text, URL, ticket): follow `.cursor/skills/generating-test-cases/SKILL.md` from step 0. Never write cases by hand, and never invent a spec format. If there are several requirements, start one `test-case-designer` subagent for each requirement. Run `test-spec-reviewer` before you show the cases.
- **A local repo path, tests for that system or its infrastructure**: follow `.cursor/skills/analysing-system-repo/SKILL.md`.
- **Validate, gate or score a change that an agent wrote** (diff, branch, PR), or test selection, mutation testing, prompt flakiness and trajectory checks: follow `.cursor/skills/validating-agent-changes/SKILL.md`. It runs the target code only with consent, and it ends with `change-judge`.

Output goes to the `generated/` folder of the caller. Git ignores that folder, and its files are disposable. Old files in it can use old formats, so never copy them. The repo is project-agnostic: never write the names, hosts, tickets, config or notes of an analyzed system into tracked files. Reference spec: `fixtures/price-calculation.spec.json`.

## Layout

| Path | Purpose |
| --- | --- |
| `src/spec.ts` | Spec model, JSON validation, `FIELD_TYPES`, CLI helpers |
| `src/bva.ts`, `src/ep.ts` | Value techniques, one CLI for each |
| `src/pairwise.ts` | t-wise generation, negative cases, `--verify`, `--adapter`. `--adapter` is for the CLI only, because it imports local JS. Never add it to `src/mcp.ts`. |
| `src/rules.ts` | Decision-table outcomes and rule coverage |
| `src/formula.ts` | `=` formulas, without eval |
| `src/mcp.ts` | Stdio MCP server (`bva`, `ep`, `pairwise`). Tool paths stay inside `cwd` or `fixtures/`. `out` is only a `.json` file under `generated/`. |
| `src/check.ts` | Self-check (`npm test`) |
| `fixtures/` | Tracked acceptance data: test-design.org exercises and adapter examples |
| `spec.example.json` | Minimal spec for the self-check |
| `.cursor/skills/`, `.cursor/agents/` | The three skills above, and the agents `test-case-designer`, `test-spec-reviewer` and `change-judge` |
| `.cursor/rules/typescript-style.mdc` | Code style for `src/**/*.ts` and `installer/*.mjs` |
| `.cursor/rules/writing-ste.mdc` | STE rules and glossary for the docs, skills, agents and rules |
| `.cursor-plugin/plugin.json`, `mcp.json` | Cursor plugin manifest |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` | Claude Code plugin manifest (skills, agents by file, inline MCP server) and its marketplace with one plugin |
| `.claude/skills`, `.claude/agents` | Symlinks to `.cursor/` for Claude Code use in this repo |
| `installer/` | `npx` installer for Claude Code and Cursor. `qa-framework.mjs` is the entry, and `setup.mjs` has the logic. Use plain `.mjs`, never `.ts`, because `npx` runs it from `node_modules`, where Node refuses type stripping. |

## Commands

Run `npm run format`, then `npm test`, `npm run typecheck` and `npm run format:check`. All three must pass before a change is done. `npm run setup -- doctor` checks the installed plugin in Claude Code and Cursor.

Write docs in STE. See `.cursor/rules/writing-ste.mdc`.

Add each new agent to `agents` in `.claude-plugin/plugin.json`, or the self-check fails. Keep `name` and `description` the same in the two `plugin.json` files and in the `marketplace.json` entry. `version` is only in the two `plugin.json` files, never in the marketplace entry, and it matches `serverInfo` in `src/mcp.ts`. Increase it for each release, because GitHub installs keep the cached copy until it changes. The marketplace name is `siarhei-zavadski`, and the install ID is `qa-framework@siarhei-zavadski`.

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
- At most 1,000,000 t-tuples. If there are more, the tool fails fast. 20 fields of 10 values take about 1 s at strength 2 and go over the budget at strength 3. Strength 3 at about 455,000 tuples takes 40 to 50 s.
- A very large `maxLength` (1048576) gives megabytes of JSON, so pass `out`. MCP stdout and stderr each stop at 100,000 characters. Runs over 120 s are stopped.
