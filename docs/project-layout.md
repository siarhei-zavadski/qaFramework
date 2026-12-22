# qaFramework project layout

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
| `.cursor/skills/`, `.cursor/agents/` | The QA plugin skill, its references and the agents `test-case-designer`, `test-spec-reviewer` and `change-judge` |
| `.agents/skills/optimize-instructions/` | Audit or edit AI instructions. Keep this skill separate from the QA plugin. |
| `.cursor/rules/typescript-style.mdc` | Code style for `tests/**/*.ts`, `src/**/*.ts` and `installer/*.mjs` |
| `.cursor/rules/writing-ste.mdc` | STE rules and glossary for the docs, skills, agents and rules |
| `.cursor-plugin/plugin.json`, `mcp.json` | Cursor plugin manifest |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` | Claude Code plugin manifest (skill, agents by file, inline MCP server) and its marketplace with one plugin |
| `.claude/skills`, `.claude/agents` | Symlinks to `.cursor/` for Claude Code use in this repo |
| `installer/` | `qa-framework.mjs` selects `setup.mjs` for installation or `portable.mjs` for `mcp`, `guide`, `review`, `plan` and `check`. Keep the runtime file list current. Use plain `.mjs` because Node refuses type stripping under `node_modules`. |
| `installer/detect.mjs`, `installer/plan*.mjs` | Read host state and plan the steps for Claude Code and Cursor. |
| `installer/execute.mjs`, `installer/verify.mjs`, `installer/doctor.mjs` | Apply steps, check the installed workers before cleanup and diagnose problems. |
