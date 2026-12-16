# Analyzing a system repository

Use a local path or an authorized reader for the requested revision. Use the available equivalents of file search and cite gaps. Without file access, keep results inline. Use the folder name in kebab-case for `<project>`.

## Rules

- **Sources only**: each technology, value and doc item cites a repo `file:line`, an official doc URL with its version, or the user's answer. Any other item is a question, never a default.
- **Configured is not required**: label config values `configured, confirm as requirement`, and product-doc values `product default, not configured in repo`. Both are spec assumptions until the user confirms them.
- **Docs and config stay apart** in each component section: what the docs say at that version, and what this repo configures (TTL, limits, replicas).
- **Disposable**: all output goes under the caller's `generated/`, and each run builds it again. Nothing about the analyzed system goes into the qaFramework repo.
- **Read-only**: never run, build or install from the target repo. Read only templates such as `.env.example`, never a real `.env`. Never copy secrets: keys, passwords, tokens and connection strings with credentials.
- **Only what is found**: make no component or case for a technology that the inventory did not find.

## Workflow

### 1. Inventory

First follow **Target repo instructions** in [design](design.md). Read the root and scoped `AGENTS.md` files, project guides, test conventions and CI workflows. Record the applicable procedures in `components.md` with their scope and `file:line`. Keep them separate from the requirement claims.

Search the repo with glob and grep. For a large repo, use a read-only explore subagent if available. Require `file:line` evidence.

| Look in | For |
| --- | --- |
| `docker-compose*`, `Dockerfile` | services, images and versions, ports, env templates |
| k8s manifests, helm charts | replicas, probes, resources, HPA, Ingress, Services |
| terraform (`*.tf`) | load balancers, caches, databases, queues, multi-AZ |
| nginx, HAProxy, Envoy | upstreams, timeouts, rate limits, caching, TLS |
| dependency manifests (`package.json`, `pom.xml`, `go.mod`, ...) | Redis, Kafka, AMQP, DB drivers, HTTP frameworks |
| app config (`application.yml`, `settings.*`, `.env.example`) | TTLs, pool sizes, retries, timeouts, flags |
| OpenAPI or Swagger | endpoints, field types, `minLength`/`maxLength`, `enum`, required |
| DB migrations, schemas | column types, lengths, scale, `NOT NULL`, `CHECK`, unique keys, other readers of a column |

Use OpenAPI and migrations to identify partitions. Cite any conflict with the requirement and mark unresolved outcomes as gaps.

Write `generated/<project>/components.md`. Start with a stack table: role, product, version and evidence `file:line`. Then write a section for each component:

- product, version and evidence
- trust boundary: untrusted inputs, or inputs that are typed or validated by a schema
- configured values with `file:line` and label
- the questions that you found

An unknown version is a question. Step 2 then reads the latest docs and states this as an assumption.

### 2. Read the docs for each technology

For each technology, read the official docs for the detected version and add:

```markdown
#### Docs: <product> <version>
- Dimension: <setting or input that changes behaviour>: <technique hint: BVA at a threshold, set partitions, transition table, formula> (<doc URL>)
- Failure mode: <documented failure or risk>; trigger: <what starts or multiplies the work>; mechanism: <state change that exhausts the resource>; amplifier: <other load, or none> (<doc URL>)
- Question: <what the requirement or config must answer> (<doc URL or file:line>)
- Gap: <what the CLI can't model: sequences, timing, execution>
```

Drop each Dimension, Failure mode or Question that has no source. If normal traffic fires a mechanism without its trigger, the mechanism is the primary failure mode. The trigger is then a separate failure mode ([design](design.md) step 0, failure chain).

### 3. Design tests for each component

Use [strategy](strategy.md) to select direct checks. For components with input domains, use one `test-case-designer` per component. Give it the component section, applicable procedures and the feature `<project>/<component>`. Without subagents, follow [design](design.md) yourself for each component in turn. Put each result in `generated/<project>/<component>/`. Select the applicable patterns:

1. **Scenario parameters as inputs**: a fixed script ("write, wait `d` ms, read from a replica") is one case, and its parameters are the inputs. Open-ended sequences are gaps.
2. **Fix one side of a comparison** ("age vs TTL"): use the constant from `components.md` as an assumption. Model the other side as bands at TTL-1, TTL and TTL+1. Another configuration is another spec.
3. **Small cross domains** (W and R with N = 3): list the combinations as rules.
4. **A single transition** is a decision table over reachable configurations ([design](design.md) step 2). Sequences are gaps.
5. **Computed values** (availability, capacity, traffic share) are `=` formulas. Threshold outcomes are literal rules.
6. **Shared negative sets**: put injection strings, malformed names and oversized inputs in `invalid`, with one fault for each case. For string length limits, see step 2 of [design](design.md).
7. **Armed together**: one event (bulk start, restart, one shared notice) sets a fixed timeout, TTL or lease for many items. This is a scenario. Its inputs are the count armed at the same time and the window in which their expiries fall. The cost of each expiry, for example a persisted or replicated write, is a component value.

The engine limits are the limits of the skill. `when` is equality for each field, with a label or a list of labels for "A or B". There is no comparison, `pow` or `mod`, and no time or sequences.

### 4. Review

Run `test-spec-reviewer` on each spec with the requirement and component context. Without subagents, use `.cursor/agents/test-spec-reviewer.md` or MCP section `review` and label the result `self-review`. On `revise`, fix the spec and generate again.

### 5. Report

Give the findings from step 6 of [checks](checks.md) across all components, by severity. Identify each affected claim, component and case. State that system execution was `not run` in this read-only review. Include these items:

- the stack table and the `components.md` path
- for each component, the cases (as in step 6 of [checks](checks.md)) and the paths
- each `configured` and `product default` value to confirm, with its source
- the questions and gaps
