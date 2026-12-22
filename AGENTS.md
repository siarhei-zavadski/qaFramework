# qaFramework

This TypeScript CLI generates BVA, EP, pairwise, t-wise and decision table cases from requirements.
Node 22.18+ runs `.ts` directly. No build or dependencies.

## Routing

Start all QA only through the [qa skill](.cursor/skills/qa/SKILL.md).
Review with `qa_workflow` with `{"step":"start"}` or an open `qa-framework review`.
Submit requested evidence per new token. Report completion only after the last step.

1. Find requirements, linked criteria and each change's base contracts.
2. Apply scoped procedures. Keep the claim map with sources per claim through final review.
3. Load references on demand. Select checks and tools by behavior and evidence for any tracker.
4. Check input domains via `qa_check` or trusted CLI. Check other effects directly.
   Never invent a spec format, cases or observations. Run target code only with consent.
5. Report findings, untested claims, gaps and evidence. Without subagents, label checklist results `self-review`.

Reference spec: `fixtures/price-calculation.spec.json`.
Keep disposable output in the caller's ignored `generated/`. Never copy old output.
Never track analyzed systems' names, hosts, tickets, config or notes.

## Locate the change

For modules, public imports, tools and installation, see the [project layout](docs/project-layout.md).
Edit AI instructions with `.agents/skills/optimize-instructions/`. Keep it outside the QA plugin.
Edit the QA skill and agents in `.cursor/`. `.claude/` uses symlinks.

- Write STE docs per `.cursor/rules/writing-ste.mdc`.
- Use `.cursor/rules/typescript-style.mdc` for source, tests and installer.
- Reserve `--adapter` for trusted CLI. Restrict MCP paths to `cwd` or `fixtures/` and `out` to `generated/` `.json` files.
- Use plain installer `.mjs`. Node rejects type stripping under `node_modules`.

## Design rules

- Keep the model independent of CLI and MCP. Design uses the model. QA uses both.
- Use one function per rule and independent expected value calculations.
- Start with a data-to-result function. Share interfaces when two implementations need them.
- Distinguish missing from `null`. Separate source claims, test assertions and observations.
- Audit supplied cases first. Generation cannot close supplied suite gaps.
- Plan separately from writes. Verify installed workers before old link removal.
- For new runtime modules, update `installer/portable.mjs`. Run `npm test -- contracts`.
- Keep `qaRuntimeLayout` in `package.json` to distinguish modular packages from cached flat 0.5.4.

## Checks and releases

Run `npm run format` first. Then pass `npm test`, `npm run typecheck` and `npm run format:check`. `npm run setup -- doctor` checks Claude Code and Cursor installs.

- Register new agents in `.claude-plugin/plugin.json` under `agents`.
- Match `name` and `description` across both `plugin.json` files and the versionless `marketplace.json` entry.
- Match versions in both plugin manifests, `package.json` and `src/version.ts`. Increase versions each release for GitHub cache refresh.
- Marketplace `siarhei-zavadski`, install ID `qa-framework@siarhei-zavadski`.

Never add:

- root `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md`. Each hides `AGENTS.md`. Root `CLAUDE.md` fails `claude plugin validate --strict`.
- root `.mcp.json` (broken project server).
- top-level `bin/` (Claude Code Bash `PATH`, claude.ai rejection).
- `dependencies`, or a `build`, `prepare`, `prepack`, `preinstall`, `install` or `postinstall` script in `package.json`. These trigger `npx github:` devDependencies.

Validate with `claude plugin validate .claude-plugin/marketplace.json --strict` and `claude plugin validate .claude-plugin/plugin.json --strict`. Never validate `.claude`. Symlinks cause exit 1.

In Claude Code, only `disallowedTools: Write, Edit, NotebookEdit` and their instructions make `test-spec-reviewer` and `change-judge` read-only. Bash remains available without sandbox guarantees.

## Known limits

See `design` and `relations` for limits on relations, state, formulas, string lengths and negative masking.

- Report unsupported event sequence generation, timing and races as gaps. Expected traces need a second implementation.
- At 12 significant digits, results less than a 12th digit below a half step still round up. This affects 4,744 of 5,315,415,000 annuity rows.
- Use optional decision rule `claimIds`. Keep full mappings for other claims. No standard qualification or validation.
- Limit tuples to 1,000,000 before `exclude`. For 20 fields of 10 values, strength 2 gives 19,000 tuples and 3 gives 1,140,000.
- For large `maxLength` (1048576), use `out`. MCP limits stdout and stderr to 100,000 characters each and runs to 120 s.
