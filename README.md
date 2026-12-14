# qaFramework

Give a requirement to an AI agent. The agent models the requirement as a spec
and generates test cases with the CLI of this repo. The CLI uses boundary
value analysis, equivalence partitioning, pairwise or t-wise combination and
decision-table rules.

## Setup

Install Node 22.18 or later. Node runs `.ts` files directly, so there is no
build step. Then run:

```bash
npm ci
```

Open the repo in Claude Code, Cursor or an agent that reads `AGENTS.md`.
In Claude Code, the skills and subagents load from `.claude/`, which has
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

The requirement alone is sufficient. Each item below lets the model find
more failure domains:

- related requirements that set the same values
- the code or config under test and its existing tests, for `--verify`
- one hop out: what writes the inputs and what reads the outputs, for
  example schemas, migrations, API contracts and config layers
- one real sample record or log line, with secrets and personal data removed

If an item is missing, it becomes an open question. The agent never invents
a value.

The agent follows `AGENTS.md` and the `generating-test-cases` skill. It
records the context of the requirement in `generated/<feature>/context.md`,
writes `generated/<feature>/spec.json` and runs the CLI. Then
`test-spec-reviewer` checks the spec.

A condition can link fields, for example an end date after a start date, a
ratio, or one step of a state machine. Then the spec replaces one input, and
the agent also writes `adapter.mjs` and `cases.system.json`. That file has
the same cases with the real inputs of your system, and your tests read it.

If there are several requirements, each requirement gets one
`test-case-designer` subagent. All output stays under `generated/` in your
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

The spec format and the full workflow are in
[`.cursor/skills/generating-test-cases/SKILL.md`](.cursor/skills/generating-test-cases/SKILL.md).

## Install in other projects

The repo is a Claude Code and Cursor plugin. It has the three skills, the
three subagents and the `qa-framework` MCP server (`bva`, `ep`, `pairwise`).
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

### Claude Code by hand

```
/plugin install qa-framework --marketplace siarhei-zavadski/qaFramework
```

Or run `/plugin marketplace add siarhei-zavadski/qaFramework`, then
`/plugin install qa-framework@siarhei-zavadski`. `--marketplace` needs Claude
Code 2.1.292 or later.

- **Scope:** the default `user` scope applies to all your projects. Add
  `--scope local` to enable the plugin only for you in one project.
- **Names:** skills and subagents have the `qa-framework:` namespace, for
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
- It links the skills into `~/.cursor/skills/` and the subagents into
  `~/.cursor/agents/`.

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

```bash
npm test && npm run typecheck && npm run format:check
npm run setup    # install from this checkout instead of GitHub
```

If you install from the checkout, Claude Code loads the plugin in place, and
the Cursor links point to the checkout. Your changes apply after
`/reload-plugins` or a window reload. After you change `src/mcp.ts`,
reconnect `qa-framework` in `/mcp` or reload the window. For one Claude Code
session without an installation, run `claude --plugin-dir .`.

For the limits, and for how to model conditions between fields and state
transitions, see "Known limits" in [`AGENTS.md`](AGENTS.md).

## License

[MIT](LICENSE) © Siarhei Zavadski

The exercises in `fixtures/` come from [test-design.org](https://test-design.org).
This license does not apply to them.
