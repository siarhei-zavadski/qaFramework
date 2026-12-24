# qaFramework project layout

| Path | Purpose |
| --- | --- |
| `src/model/` | Scalars, field types, formulas, in-memory spec validation |
| `src/design/` | EP and BVA samples, tuples, rules, generation and negative cases |
| `src/cli/` | Options, files, coverage reports, local JS adapter |
| `src/bva.ts`, `src/ep.ts`, `src/pairwise.ts` | Public commands and exports. Trusted CLI only for `--adapter`. |
| `src/spec.ts`, `src/formula.ts`, `src/rules.ts`, `src/tuples.ts` | Stable public imports |
| `src/mcp.ts` | Stdio server with the `qa` prompt and seven tools. The tools are `qa_workflow`, `qa_plan`, `qa_check`, `qa_handoff`, `bva`, `ep` and `pairwise`. Paths within `cwd` or `fixtures/`. Limit `out` to `.json` under `generated/`. |
| `src/mcp/` | Tool schemas, path checks, worker processes and response limits |
| `src/guide.ts`, `src/workflow.ts`, `src/plan.ts` | QA guide, CLI commands and public imports |
| `src/knowledge.ts`, `src/routing.ts` | The `knowledge` command measures guides, lists files and dependencies, selects documents and identifies relevant references. |
| `src/qa/` | Ordered review sessions, claim inventory, evidence, coverage, audits and comparisons |
| `src/qa/handoff.ts` | [Evidence reports](handoff.md) for the `handoff` command and the `qa_handoff` tool |
| `src/evaluate.ts`, `evals/` | Offline requests and scoring for model comparisons |
| `src/check.ts`, `tests/` | All tests (`npm test`) or one group (`npm test -- qa`) |
| `fixtures/` | Tracked acceptance data: test-design.org exercises and adapter examples |
| `spec.example.json` | Minimal spec for the self-check |
| `.cursor/skills/`, `.cursor/agents/` | QA skill, references, `test-case-designer`, `test-spec-reviewer` and `change-judge` |
| `.agents/skills/optimize-instructions/` | AI instruction edits and audits outside the QA plugin |
| `.cursor/rules/typescript-style.mdc` | Code style for `tests/**/*.ts`, `src/**/*.ts` and `installer/*.mjs` |
| `.cursor/rules/writing-ste.mdc` | STE rules and glossary for the docs, skills, agents and rules |
| `.cursor-plugin/plugin.json`, `mcp.json` | Cursor plugin manifest |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` | Claude Code manifest (skill, agent files, inline MCP server) and single-plugin marketplace |
| `.claude/skills`, `.claude/agents` | Claude Code symlinks to `.cursor/` |
| `installer/` | `qa-framework.mjs` selects `setup.mjs` for installation or `portable.mjs` for `mcp`, `guide`, `review`, `plan`, `check`, `handoff` and `knowledge`. Keep the runtime file list current. Use plain `.mjs` because Node refuses type stripping under `node_modules`. |
| `installer/detect.mjs`, `installer/plan*.mjs` | Host detection and plans for Claude Code and Cursor |
| `installer/execute.mjs`, `installer/verify.mjs`, `installer/doctor.mjs` | Installation, worker checks before cleanup and diagnosis |
