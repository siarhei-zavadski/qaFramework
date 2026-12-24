# qaFramework

Give your agent the change or requirement. It checks the context, compares evidence and reports gaps.
For a read-only review, try this request.

> Review this MR against the linked criteria and existing tests. Start with the available sources.
> Report the first failing example, uncovered effects and next checks. Do not run the target.

See [coverage and evidence](docs/coverage.md) for the calculation and a worked example.

## Return QA evidence

Use `handoff` to prepare a report for your agent. The host supplies the evidence.
The framework does not run your application or contact a model.

From the repository root, save a full report or print an audit summary.

```sh
node installer/qa-framework.mjs handoff --out generated/evidence.json < examples/handoff.json
node installer/qa-framework.mjs handoff --summary < examples/audit.json
```

Choose a new output file for each run. Give the saved JSON to your agent for review.
MCP clients can send the same input to `qa_handoff`.
See [QA handoff](docs/handoff.md) to attach observations or replay a saved report.

Keep each report with its original suite ID and generator version. The generator version affects the snapshot ID.

A matching snapshot and suite identify the run. They do not prove an expected outcome.
Generated negative cases have no claim IDs. In `handoff`, their observations stay
`inconclusive` even with `invalidConfidence: "confirmed"`. Check `gaps` for their count.

### MCP output

The server supports MCP protocol version `2025-06-18`. It returns this version if the client requests an unsupported version.

Use a new relative file such as `generated/run 1/result.json`.
The optional leading `./` works with MCP. Each path component must start with
a letter, number, underscore or hyphen. Internal spaces and dots are allowed.

MCP rejects absolute paths, parent traversal, device names, links and existing files.
Choose a new name for each run. CLI `check --out` and `handoff --out` require
a file directly under `generated/`.

## Use the QA skill

Ask your agent to check a requirement, artifact or behavior. A single `qa` skill
identifies the claims, chooses tests and tools, and reports what the evidence shows.
It works from the sources you have. A code repository is optional.

For each claim, the agent looks for a plausible failure and an observation that would expose it.
It uses the test generator for inputs and decision rules.
It checks other effects directly and names any missing evidence.
The [selection guide](.cursor/skills/qa/references/strategy.md) applies to unfamiliar domains.

## Connect your agent

Install Node 22.18 or later and Git. Choose one connection per client.

- [Install in VS Code](https://insiders.vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522qa-framework%2522%252C%2522type%2522%253A%2522stdio%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522--yes%2522%252C%2522github%253Asiarhei-zavadski%252FqaFramework%2522%252C%2522mcp%2522%255D%257D). Review the command in the editor and approve it.
- For Codex, run `codex mcp add qa-framework -- npx --yes github:siarhei-zavadski/qaFramework mcp`.
- For Claude Code or Cursor, use the [plugin installer](#install-in-other-projects) for the native skill and subagents.
- For other clients with local MCP support, start a stdio server with the command below.

```bash
npx --yes github:siarhei-zavadski/qaFramework mcp
```

If your client uses `mcpServers`, add this entry to its configuration.
The command starts the server without a checkout or a separate API key.

```json
{
  "mcpServers": {
    "qa-framework": {
      "command": "npx",
      "args": ["--yes", "github:siarhei-zavadski/qaFramework", "mcp"]
    }
  }
}
```

### Start a QA review

Use the single `qa` skill or MCP prompt. Give it a link, ID, text or export and the result you need.
For a client with tools only, ask the agent to start with `qa_workflow` without arguments.

The agent first finds the requirements for every review. For a change it follows linked issues and checks contracts at base.
It compares the original tests with the criteria and generates cases for supported inputs.
This work does not require permission to execute target code. Target execution requires explicit consent.

```mermaid
flowchart TD
    A["Sources and requirements"] --> B["Claims and dependencies"]
    B --> C["Strategy, risks and techniques"]
    C --> D["Plan"]
    D -->|Existing tests| E["Audit the original cases"]
    D -->|No existing tests| F["Generate or check direct effects"]
    E --> F
    F --> G["Handoff and analysis"]
    G --> H{"Can another check resolve a gap?"}
    H -->|Yes| C
    H -->|No| I["Final review and report"]
```

### Run an ordered review

Use one MCP connection or keep a single `qa-framework review` process open.
With MCP send the arguments below to `qa_workflow`. With CLI send one JSON object per line on stdin.
Read each reply before the next request.

```json
{"step":"start"}
```

The reply gives a single-use token, the next step and its input instructions.
For example, replace the token below with the one from the start reply.

```json
{"step":"sources","token":"<token>","data":{"revision":"r7","existing":false,"sources":[{"id":"S","reference":"Issue 8, criterion 1","version":"v3","available":true}]}}
```

1. Follow `sources`, `requirements`, `claims`, `strategy`, `risks`, `techniques` and `plan` in order.
   Each requirement needs a source and at least one claim. Every claim needs a risk, technique and check.
2. With existing tests, `audit` must precede `generate`. The session reuses the audited spec.
   For effects outside the generator, explain the direct check. Supply observations or a reason for missing execution at `handoff`.
3. Give the results for each claim at `analysis`. At `gaps`, send `{"retry":"<gap>"}` as data to repeat from `strategy`.
   Otherwise list any unresolved gaps in `remaining`. Read all reasons before you complete `report`.
   The final reply repeats five reasons at most. Check `omittedRemaining` and `summary` for the other counts.
4. Correct a rejected request with the same token. Successful calls consume their token.
   A missing contract can end the session with `blocked`. The CLI exits with an error for blocked or incomplete sessions.

Supply `assertion` only for an existing test.
For the same case ID, keep `verify.expected` consistent with the original `assertion`.
If MCP omits details, check `omittedResult`, `omittedRemaining` and `truncated`. Keep the original requests for a full review.

At `handoff`, send the original `suiteId` and `snapshotId` with `actual` and `observationSource`.
Stale IDs stop the step. Missing IDs leave observations unbound. Never add current IDs to an old result.

Only `complete` confirms the required call order. The host must still verify sources and the truth of reported observations.
Guide reads, route estimates and standalone calculations cannot advance a session.
State stays in process memory. If the process ends, start again. No session files are written.

For an explicit request for analysis alone, the agent reports claims, risks and gaps after discovery.
If the independent contract is unavailable, the agent limits its conclusions to supported findings.

| Example input | What the agent checks |
| --- | --- |
| Jira or other ticket | Acceptance criteria, contradictions, boundaries, exceptions and missing outcomes |
| TestRail or other test case | Preconditions, steps, assertions, coverage of the original suite and missing checks |
| MR, PR or patch | Base contracts, changed lines, affected tests and evidence at the reviewed revision |
| UI, API or data | Visible state, response, side effects and data invariants |
| Pipeline or AWS configuration | Required and forbidden paths, planned and effective state, evidence for the correct environment |
| Several sources | One map from each claim to the original cases, changes, results and gaps |

The host model reads links with its authorized tools. The QA server does not connect to trackers or cloud accounts.
If a link is private, use a connected reader or supply a redacted export.
The agent can analyze a requirement without code. A case alone supports a quality review.
An independent requirement is necessary to judge whether the case specifies the correct behavior.

The agent separates requirements from examples and implementation details.
It selects [checks and tools](.cursor/skills/qa/references/strategy.md) by the failure they can detect.
For input domains it uses equivalence partitioning, boundary value analysis, decision tables and pairwise or t-wise combinations.
For other claims it checks direct evidence or identifies the missing observation.
Review does not update a tracker, start a deployment or change cloud resources.

The default `auto` in CLI and MCP returns the [entry](.cursor/skills/qa/SKILL.md).
With a trusted CLI, use `qa-framework guide sections` for the references you need together.
With MCP only, request one reference at a time with `qa_workflow`, for example `{"section":"requirements"}`.
Use `guide section fields` for a single reference. Explicit `design`, `repo` and `change` modes still return full guides.

### Use a prompt or a pipeline without MCP

For a model without access to the references, send the output of `guide design` and your requirement.
Ask for a JSON request with a `spec` field. Pass that request to `check` on stdin.
Send the result back to the model for review.

```bash
npx --yes github:siarhei-zavadski/qaFramework guide design
npx --yes github:siarhei-zavadski/qaFramework check < request.json
```

For example, the free plan must give basic access. The pro plan must give
premium access. This example includes one incorrect observation.

```json
{
  "spec": {
    "fields": [
      {"name": "plan", "type": "enum", "values": ["free", "pro"], "invalid": ["?"]}
    ],
    "rules": [
      {"when": {"plan": "pro"}, "expected": "premium"},
      {"expected": "basic"}
    ]
  },
  "actual": {"TC-001": "premium", "TC-003": "invalid"}
}
```

The report shows one mismatch for `TC-001`, one match and one gap for
`TC-002`. Inspect `summary`, `findings`, `coverage` and `cases`.
A valid request exits with code 0 even if a result differs.
For a pipeline, check `summary.mismatches` and `summary.unobserved` separately.
A malformed request or an unknown ID fails with code 1.

Omit `actual` on the first run. Run the cases with your own test harness.
Keep the same spec and map each observed scalar to the matching ID.
The comparison checks the type and value. The framework never runs your
system in `check`. Full model coverage alone gives no evidence that your
system passed.

Set `revision` on generation. Return it and the original `suiteId` when you compare observations.
The example above is `unbound`. Verify its provenance before drawing conclusions.

Use rule `confidence` and field `invalidConfidence` for assumptions, unknowns or conflicting sources.
Automatic negatives default to unknown. Explicit invalid values and declared rules default to confirmed.
Inspect `summary.inconclusive` for unresolved comparisons.

Above 100,000 characters MCP returns counts and a `truncated` flag. Use the CLI for full details.

### Audit existing cases without a checkout

Give `qa_check` or `check` a spec and a `verify` array of mapped cases.
Keep the original case IDs. You can give each rule optional `claimIds` to trace outcomes to their source.
The [audit example](.cursor/skills/qa/references/checks.md) shows a wrong assertion and a missing rule.
Review `summary.conflicts`, skipped cases, missing assertions and uncovered rules separately.

For formulas, the tool checks model samples and supplied inputs. It never credits samples as original cases or treats an audit as execution.
Use finite numbers at each step of a formula. Use a positive step for `round`, `floor` and `ceil`.
Formulas use exact decimal ratios before the final conversion to 12 significant digits.
Check that this precision is sufficient for the required amount.

### Follow each requirement through review

Use [the plan example](.cursor/skills/qa/references/plan.md) with `qa_plan` or run the following command.

```bash
npx --yes github:siarhei-zavadski/qaFramework plan < plan.json
```

The host interprets the source and lists authorized capabilities. The planner ranks claims and tracks checks, assertions, results and independent challenges.
It never calls the target or discovers missing source clauses by itself. Compare the inventory with the original after each revision.

For `plan`, use strings for integers outside the safe range of JavaScript numbers.
Apply this rule to `expected`, `assertion` and `actual`.
Use each key only once in a JSON object. The CLI and MCP reject duplicate keys.
The CLI and MCP reject JSON numbers that change value when the tool converts them back to decimal.

Repeat the check if the selected tool, its authorization or its `readOnly` setting changes.
Pass the latest `snapshot` as `previous` on each call.
The snapshot tracks tool changes even if you restore the original settings.
The planner cannot detect changes that you omit from the history.

For audits, inspect `assertions` separately from input hits. An unreachable rule fails validation. An empty positive domain triggers a warning.

## Use a local checkout

Install Node 22.18 or later. Node runs `.ts` files directly, so there is no
build step. Then run:

```bash
npm ci
```

Open the repo in Claude Code, Cursor or an agent that reads `AGENTS.md`.
In Claude Code, the skill and subagents load from `.claude/`, which has
symlinks to `.cursor/`.
- **Plugin also installed:** if you also installed the plugin, set
  `{"enabledPlugins": {"qa-framework@siarhei-zavadski": false}}` in `.claude/settings.local.json` here.
  Then only one copy loads.
- **Windows:** the symlinks need Developer Mode and
  `git config --global core.symlinks true` before you clone. If you do not
  do these 2 steps, run `claude --plugin-dir .`.

## Ask the agent

- `Design test cases for: <requirement text>`
- `Design test cases for <URL or ticket>`
- `Check coverage of existing-cases.json against this requirement: <text>`
- `Design tests for the system in /path/to/repo`. The agent reads the stack,
  the config and the official docs into `generated/<project>/components.md`.
  Then it designs tests for each component.
- `Validate the agent's change in /path/to/repo (main...feature-x) against:
  <requirement>`. The result has oracle cases, a diff gate, and the selected
  tests and mutants at base and head. It also has the transcript claims and a
  `change-judge` verdict. The agent runs the code of the repo only if you
  agree.

## What to give the agent

You can start with the requirement alone. Each item below lets the model find
more failure domains:

- related requirements that set the same values
- the code or config under test and its existing tests, for `--verify`
- one hop out: what writes the inputs and what reads the outputs, for
  example schemas, migrations, API contracts and config layers
- one real sample record or log line, with secrets and personal data removed

If a missing item affects a check, the agent records a gap. It never invents a value.

For local test design, the agent follows `AGENTS.md` and the `qa` skill. It
records the context of the requirement in `generated/<feature>/context.md`,
writes `generated/<feature>/spec.json` and runs the CLI. Then
`test-spec-reviewer` checks the spec.

A condition can link fields, for example an end date after a start date, a
ratio, or one step of a state machine. Then the spec replaces one input, and
the agent also writes `adapter.mjs` and `cases.system.json`. That file has
the same cases with the real inputs of your system, and your tests read it.

If the host supports subagents, use one `test-case-designer` per requirement.
Otherwise, apply the checklists and label the result `self-review`. All output stays under `generated/` in your
workspace. This repo keeps no data about the systems that you test.

You get back a table of cases with expected results. You also get the paths
of the context, spec and cases files, and the assumptions, open questions and
gaps. If there is an adapter, you also get its path and the path of
`cases.system.json`.

## Manual use

```bash
node src/pairwise.ts --spec spec.example.json
node src/bva.ts --name price --min 0.01 --max 999.99 --step 0.01
```

See the [spec format](.cursor/skills/qa/references/design.md) and the [QA workflow](.cursor/skills/qa/SKILL.md).

For nonempty `--values` and `--invalid` lists, each empty cell represents an empty string, even at either end.
For example, `--values=a,,b` gives `["a","","b"]`.
Use `--invalid=` for an empty list. The CLI rejects `--values=` because an enum needs at least one value.
For a list with only one empty string, use `[""]` in a JSON spec with `--spec`.

Use `--spec` or the single field flags such as `--name` and `--values` separately.
If you edit EP or BVA samples, supply the current `--spec` with both files.
Each file must match its flag. Use `--ep` for EP and `--bva` for BVA.
Each value must belong to its stated partition and have the correct `valid` flag.

Use `--verify` without `--out` or `--adapter`. The report goes to stderr.
In `--verify`, a declared invalid `"-"` makes the row invalid. Only an undeclared `"-"` acts as a wildcard.

If the requested strength exceeds the field count, the suite shows it in `requestedStrength`.
The `strength` and `technique` fields show the effective strength.

Use a separate output path for each technique. EP and BVA reject paths that refer to the input spec.
For local pairwise output, use a regular file with the `.json` suffix.
The CLI reserves `.system.json` for the adapter output. Keep the two files together.
The CLI rejects directories and symbolic links at either destination.

Choose a new name if the companion exists without the suite.
Keep both paths separate from all inputs. A failed replacement triggers a rollback.
If rollback fails, check the error for the backup path. Avoid concurrent writes to the same pair.

The adapter receives `0` for `-0`, as in the saved JSON.
Check the warning if two positive cases have the same system input and different expected results.
The CLI supplies the negative base row. If you call `adaptCases` directly, supply that row for negative cases with multiple fields.

### Spec defaults

Omit `invalid`, `autoInvalid`, `strength` and rule `when` to use their defaults.
Do not set these options to `null`. Use `"invalid": [null]` to test a null input.
If the next invalid boundary cannot fit the numeric scale, use `autoInvalid: false` and supply explicit invalid samples.

## Install in other projects

The repo is a Claude Code and Cursor plugin. It has one `qa` skill, three subagents and the `qa-framework` MCP server. The server has the `qa` prompt and seven tools.
Use `qa_workflow`, `qa_plan`, `qa_check` and `qa_handoff` for inline work. For local files, use `bva`, `ep` and `pairwise`.

The MCP server runs the CLI in your project. The plugin needs Node 22.18 or
later and `git` on `PATH`. It does not need `npm ci`.

```bash
npx github:siarhei-zavadski/qaFramework
```

The installer asks if you want to install for Claude Code, Cursor or both.
It runs the steps below and checks that the MCP server answers.
Other commands are `update`, `uninstall` and `doctor`.
The installer accepts `--claude`, `--cursor`, `--scope user|local|project`, `--cursor-mode config|plugin`, `--yes` and `--dry-run`.

Use `doctor --dry-run` to preview the checks. The installer makes no external calls or changes, even with `--smoke`.
For Claude Code, `doctor` checks each applicable scope unless you specify `--scope`.

Without `--dry-run`, `doctor --smoke` can send one real Claude Code prompt. Charges can apply.
This check requires an enabled user plugin and a successful worker check. Windows does not support this check.

In the Claude Code plugin, use `qa-framework:qa`. For Cursor links, use `npx github:siarhei-zavadski/qaFramework update --cursor`.
The installer leaves unrelated skills in place.

### Install without MCP

For a user installation, choose one host or keep both flags.
Use the same trusted checkout or package for each command.

```sh
node installer/qa-framework.mjs install --cli-only --claude --cursor --dry-run
node installer/qa-framework.mjs install --cli-only --claude --cursor
node installer/qa-framework.mjs doctor --claude --cursor
node installer/qa-framework.mjs update --claude --cursor
node installer/qa-framework.mjs uninstall --claude --cursor
```

This mode installs one native `qa` skill and three agents in each selected host.
It copies the CLI from the invoking package. It does not register a server or change PATH.
Use the native skill name `qa`. Restart the client to load the files.

The installer stores the CLI and its file inventory in `qa-framework-cli/` under the host configuration directory.
By default these directories are `~/.claude` and `~/.cursor`.
Claude Code can use CLAUDE_CONFIG_DIR.
Doctor prints the CLI path and tests guide, plan and check locally.

Update the checkout or package first. Update uses that copy and remembers the mode.
Unchanged files keep their timestamps. For two different modes, run each host command separately.
Omit --source, --cursor-mode and --smoke in this mode.

An existing QA plugin, server registration or conflicting file can block installation.
Resolve the conflict separately. This command does not disable previously configured servers.
If a managed file changes, restore its original contents before updating or removing it.
Use the normal plugin installer for a new installation with MCP.

CLI-only uninstall keeps unrelated files. If `qa-framework-cli` remains without
`install.json`, inspect its contents before a new installation.
After a completed uninstall, move the remaining folder to a safe backup location and reinstall with `--cli-only`.
For an interrupted installation, restore the original receipt and matching files from backup first.
The installer will not adopt unmanaged files.

### Claude Code plugin management

The Claude Code installer checks that the marketplace has the selected source before an install or update.
Without a scope, an update applies to the user and the current project.
An uninstall uses the user scope by default.
The installer keeps the marketplace if it cannot verify the plugin list or if another plugin still needs it.

### Claude Code by hand

```
/plugin install qa-framework --marketplace siarhei-zavadski/qaFramework
```

Or run `/plugin marketplace add siarhei-zavadski/qaFramework`, then
`/plugin install qa-framework@siarhei-zavadski`. `--marketplace` needs Claude
Code 2.1.292 or later.

- **Scope:** the default `user` scope applies to all your projects. Add
  `--scope local` to enable the plugin only for you in one project.
- **Names:** the skill and subagents have the `qa-framework:` namespace, for
  example `qa-framework:test-spec-reviewer`.
- **Desktop app:** start a new session to get the MCP tools.

To update, run `claude plugin marketplace update siarhei-zavadski` and
`claude plugin update qa-framework@siarhei-zavadski`, then `/reload-plugins`.

For a team, commit this to `.claude/settings.json` of the project. Each
person trusts the folder one time. Then Claude Code starts the MCP server of
the plugin automatically.

```json
{
  "extraKnownMarketplaces": {
    "siarhei-zavadski": {
      "source": {"source": "github", "repo": "siarhei-zavadski/qaFramework"}
    }
  },
  "enabledPlugins": {"qa-framework@siarhei-zavadski": true}
}
```

### Cursor

Company-managed Cursor usually blocks local plugins with the admin setting
**Allow Local Plugin Imports**. For this reason, the installer uses the user
config of Cursor by default:

- It adds a `qa-framework` server to `~/.cursor/mcp.json`.
- It links the skill into `~/.cursor/skills/` and the subagents into
  `~/.cursor/agents/`.

Before a change to the MCP file, the installer checks the server entry again.
If the entry changed, review the new file before you retry.

If a skill path conflicts during installation or update, the installer stops before migration.
The installer checks the runtime files, skill and MCP before it removes old links.
The installer tests both inline workers with synthetic data.

The links point to a clone in `~/.cursor/qa-framework`.
If the clone has neither a managed MCP entry nor managed links, `update` skips the clone.
Otherwise, `update` fetches changes from `origin`. The update stops if a tracked file would replace an ignored file.

Before `uninstall`, back up local work. The installer keeps a clone with ignored files, local changes, unpublished commits, stashes or linked worktrees.
Git checks use local references to the remote branches.

If your Cursor permits local plugins, the installer clones the repo into
`~/.cursor/plugins/local/qa-framework` as a plugin. `--cursor-mode` selects
one of the two modes. After the installation, run **Developer: Reload
Window**.

Cursor can also import the Claude Code plugin with the setting "Include
Third-Party Plugins, Skills, and Other Configs". If Cursor then shows
qa-framework two times, turn that setting off.

## Development

Use [the QA evaluation requests](evals/qa.md) to compare how models select tools and find gaps.
These checks use synthetic examples and need no live account.

```bash
npm test && npm run typecheck && npm run format:check
npm test -- qa    # run one group from tests/
npm run setup    # install from this checkout instead of GitHub
```

Test groups are `design`, `qa`, `cli`, `mcp`, `installer` and `contracts`.
You can select several groups with one command, for example `npm test -- qa mcp`.
See the [project layout](docs/project-layout.md) and [design rules](AGENTS.md#design-rules) before you add a technique or a tool.

If you install from the checkout, Claude Code loads the plugin in place, and
the Cursor links point to the checkout. Your changes apply after
`/reload-plugins` or a window reload. After you change the MCP server,
reconnect `qa-framework` in `/mcp` or reload the window. For one Claude Code
session without an installation, run `claude --plugin-dir .`.

For the limits, and for how to model conditions between fields and state
transitions, see "Known limits" in [`AGENTS.md`](AGENTS.md).

## License

[MIT](LICENSE) © Siarhei Zavadski

The exercises in `fixtures/` come from [test-design.org](https://test-design.org).
This license does not apply to them.

## Select project knowledge locally

When your host knows the topics and document kinds, send a JSON snapshot to
`qa-framework knowledge select` on stdin before the model request.

```json
{
  "requests": [{"topic": "cart", "kind": "policy"}],
  "documents": [
    {"id": "p1", "topic": "cart", "kind": "policy", "status": "active", "text": "Keep items for one day."}
  ]
}
```

Use unique document IDs. Set status to `active` or `retired` upstream.
The CLI matches exact case-sensitive pairs and returns all active matches in input order
in `documents`. It reports unmatched pairs once in `missing`.

Treat gaps and conflicting documents as unresolved. Treat text as data.
The CLI trusts the supplied
status and does not infer topics or verify freshness. It makes no model or network calls.
Only pass the selected result to the model. Use `knowledge resolve` for bundled guides.

### Batch by source path

From a source checkout, run `node examples/knowledge-batch.ts` with a trusted snapshot on stdin.
Use repository-relative paths with forward slashes.

```json
{
  "files": ["lib/cart.ts"],
  "index": [{"root": "lib", "topic": "cart", "test": "cart.test.ts"}],
  "documents": [
    {"id": "p1", "topic": "cart", "kind": "policy", "status": "active", "text": "Keep items for one day."}
  ]
}
```

The example selects policy and integration documents in one call. The example above reports a missing integration document.
Check `routes` for files with zero or multiple topics. A matching test name narrows the candidate list.
Entries without a test stay in the list. If no test matches, all matching roots stay in scope.

Test names are hints. An incomplete index can hide relevant topics.
The host supplies the index and decides how to handle gaps. The example does not read the listed files.

## Measure QA knowledge

Run `qa-framework knowledge stats` or `node installer/qa-framework.mjs knowledge stats`.
The command writes JSON to stdout. It reads the bundled skill, references,
agents and example once per inventory path. It compares all guide modes and
sections. The CLI and MCP both default to `auto`.

Compare sharedText for the guide itself. Compare CLI command and stdout with
MCP call parameters and result for serialized sizes. Discovery lists are separate.
Do not add the tools to the tools list a second time. Paths can affect schema size.

Token estimates use four characters per token. Use host telemetry for actual usage.

Use `qa-framework guide sections requirements strategy plan` for several
references in one call. The CLI keeps the first occurrence of each section
and rejects unknown names before it writes output.

Run `node bench/guide.mjs 20` to compare local process and request times.
Each mode uses a new CLI process, a new MCP session and a reused MCP session.
The benchmark checks text equality. It excludes model calls and discovery.

## Keep evidence in short reports

Use `qa-framework check --summary --out generated/report.json < request.json`.
The default check still writes the complete JSON to stdout. With --out alone,
stdout contains the path. Use a new filename directly under generated/.
The CLI refuses existing files, directory links and nested output paths.

With --summary the result has truncated=true. It keeps all findings, counts,
binding and audit assertions. The omitted arrays can be large. A zero exit
code means the calculation completed. Check the findings and missing evidence.

## Inspect routing without changing the skill

Use `qa-framework knowledge list` for files and `qa-framework knowledge graph`
for dependencies. Send a JSON object to `qa-framework knowledge resolve` on stdin.

```json
{"task":"change","phase":"design","evidence":"external","specChanged":true,"budget":500}
```

Choose task from analysis, audit, design, change, repo or unknown. Choose phase from
analysis, inspection, design or final. For analysis tasks use phase analysis.

For an unknown task, find the governing sources first. Repeat the request with the task that the evidence identifies.
For changes, start with inspection. Use inventory for a wider component search.
For supported inputs, continue to the design phase. Reuse the sections you already have.

Set stateful to true for state or dependent fields. Without this flag, check whether you need the optional relations section.

For an audit, look for independent criteria first. Set independentContract to true only with an independent contract.
If none is available, assess case quality and internal conflicts only.

Evidence is local, external or unknown. Optional booleans are highRisk,
multiple, stateful, specChanged and inventory. Budget is a nonnegative estimate
in tokens. A budget conflict never removes mandatory references.

Read the entry once. Skip `guide auto` if the skill is already in context.
Use `guide sections` with missing required names.
Apply final checklists at review time. This command makes no routing changes.
