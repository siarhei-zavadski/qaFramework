# qaFramework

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

> Use qa to review this MR against the linked ticket and existing cases.
> Show the most important failures and gaps first.

The same approach applies beyond these examples.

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

The MCP default `auto` returns the [entry](.cursor/skills/qa/SKILL.md).
The agent requests one reference at a time with `qa_workflow`, for example `{"section":"requirements"}`.
Use `guide brief` or `qa_workflow` with `{"mode":"brief"}` for a standalone prompt without tools.
Use `guide section fields` for a single reference. Explicit `design`, `repo` and `change` modes still return full guides.

### Use a prompt or a pipeline without MCP

Send the output of `guide` and your requirement to the model. The CLI default is `design`. Use `guide auto` only with access to the references. Ask it for
a JSON request with a `spec` field. Pass that request to `check` on stdin.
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

### Follow each requirement through review

Use [the plan example](.cursor/skills/qa/references/plan.md) with `qa_plan` or run the following command.

```bash
npx --yes github:siarhei-zavadski/qaFramework plan < plan.json
```

The host interprets the source and lists authorized capabilities. The planner ranks claims and tracks checks, assertions, results and independent challenges.
It never calls the target or discovers missing source clauses by itself. Compare the inventory with the original after each revision.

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

## Install in other projects

The repo is a Claude Code and Cursor plugin. It has one `qa` skill, three subagents and the `qa-framework` MCP server. The server has the `qa` prompt and six tools.
Use `qa_workflow`, `qa_plan` and `qa_check` for inline work. For local files, use `bva`, `ep` and `pairwise`.

The MCP server runs the CLI in your project. The plugin needs Node 22.18 or
later and `git` on `PATH`. It does not need `npm ci`.

```bash
npx github:siarhei-zavadski/qaFramework
```

The installer asks if you want to install for Claude Code, Cursor or both.
It runs the steps below and checks that the MCP server answers. Other
commands: `update`, `uninstall` and `doctor`. With `doctor`, `--smoke` adds
one real Claude Code prompt. Flags: `--claude`, `--cursor`,
`--scope user|local|project`, `--cursor-mode config|plugin`, `--yes`,
`--dry-run`.

When you upgrade from 0.4, replace the three old skill names in your prompts with `qa`.
In the Claude Code plugin, use `qa-framework:qa`. For Cursor links, use `npx github:siarhei-zavadski/qaFramework update --cursor`.
The installer leaves unrelated skills in place.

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
The update gets a new version only when `version` in
`.claude-plugin/plugin.json` changes.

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

A conflicting skill path stops installation or update before migration. Cleanup of old links follows checks of the runtime files, skill and MCP.
The installer tests both inline workers with synthetic data.
The links point to a clone in `~/.cursor/qa-framework`. The `update` command
pulls that clone.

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
See [the module layout and design rules](AGENTS.md#layout) before you add a technique or a tool.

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
