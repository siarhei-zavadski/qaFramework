# qaFramework

A TypeScript CLI with zero dependencies. It turns a requirement into test cases with BVA, EP, pairwise or t-wise combination and decision-table rules. Node 22.18 or later runs the `.ts` files directly, so there is no build step.

## Routing

For QA, use the single [qa skill](.cursor/skills/qa/SKILL.md).
For reviews, start `qa_workflow` with `{"step":"start"}` or keep `qa-framework review` open.
Submit the requested evidence with each new token. Report completion only after the final step.

1. Find the requirements. Follow linked criteria and inspect base contracts for each change.
2. Apply scoped procedures. Cite each claim source in the claim map. Reuse that map through final review.
3. Load references on demand. Select tools by behavior and available evidence.
4. For input domains, use `qa_check` or the trusted CLI. Check other effects directly.
   Never invent a spec format, cases or observations. Run target code only with consent.
5. Report findings, untested claims and gaps with evidence. Without subagents, label checklist results `self-review`.

Use `fixtures/price-calculation.spec.json` as the reference spec.
Keep disposable output in the caller's ignored `generated/` folder. Never copy old output. Its format can change.
Never track names, hosts, tickets, config or notes from an analyzed system.

## Locate the change

For module paths, public imports, tools and installer steps, see the [project layout](docs/project-layout.md).
For AI instruction edits, use `.agents/skills/optimize-instructions/`. Keep it outside the QA plugin.
Edit the QA skill and agents in `.cursor/`. The `.claude/` paths are symlinks.

- Use `.cursor/rules/typescript-style.mdc` for source, tests and installer code.
- Keep `--adapter` in the trusted CLI only. Limit MCP paths to `cwd` or `fixtures/`. Limit `out` to `.json` files under `generated/`.
- Use plain `.mjs` for the installer. Node refuses type stripping under `node_modules`.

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

Run `npm run format` first. Then run `npm test`, `npm run typecheck` and `npm run format:check`. Require all three checks to pass. `npm run setup -- doctor` checks the installed plugin in Claude Code and Cursor.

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
