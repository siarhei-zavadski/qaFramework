# Analyzing a system repository

Use a local path or authorized reader at the requested revision. Report access gaps.
Never run, build or install from the target repo. Read templates such as `.env.example`, never a real `.env`.
Never copy keys, passwords, tokens or credentialed connection strings.

- Cite each technology, value and doc item by `file:line`, official versioned URL or user answer.
  Question unsupported items. Include only detected technologies and their cases.
- Separate versioned docs from settings per component.
  Label settings `configured, confirm as requirement` and defaults `product default, not configured in repo`.
  Assume both until user confirmation.
- Keep results inline unless files are requested and available.
  Rebuild files each run under the caller's `generated/`. Use the kebab-case folder name for `<project>`.
  Never store target details in the qaFramework repo.

### 1. Inventory

Read root and scoped `AGENTS.md` files, guides, test conventions and CI workflows.
In `components.md`, separate applicable procedures with scope and `file:line` from requirement claims.

Use glob and grep. For large repos, use an available read-only explore subagent with `file:line` evidence.

| Source | Check |
| --- | --- |
| `docker-compose*`, `Dockerfile` | services, images, versions, ports, env templates |
| k8s, helm | replicas, probes, resources, HPA, Ingress, Services |
| terraform (`*.tf`) | load balancers, caches, databases, queues, multi-AZ |
| nginx, HAProxy, Envoy | upstreams, timeouts, rate limits, caching, TLS |
| dependency manifests | Redis, Kafka, AMQP, DB drivers, HTTP frameworks |
| app config | TTLs, pool sizes, retries, timeouts, flags |
| OpenAPI or Swagger | endpoints, types, `minLength`/`maxLength`, `enum`, required |
| DB migrations, schemas | types, lengths, scale, `NOT NULL`, `CHECK`, unique keys, other column readers |

Derive partitions from OpenAPI and migrations. Cite requirement conflicts. Record unresolved outcomes as gaps.

Start requested `generated/<project>/components.md` with a stack table of role, product, version and `file:line`.
Give each component a section with product, version, evidence, labeled settings with `file:line` and questions.
Identify the input trust boundary (untrusted, typed or schema-validated).
Question unknown versions. In step 2, label latest docs for these as assumptions.

### 2. Read the docs for each technology

For each detected version, read official docs and add the following.

```markdown
#### Docs: <product> <version>
- Dimension: <setting or input that changes behaviour>: <technique hint: BVA at a threshold, set partitions, transition table, formula> (<doc URL>)
- Failure mode: <documented failure or risk>; trigger: <what starts or multiplies the work>; mechanism: <state change that exhausts the resource>; amplifier: <other load, or none> (<doc URL>)
- Question: <what the requirement or config must answer> (<doc URL or file:line>)
- Gap: <what the CLI can't model: sequences, timing, execution>
```

Drop unsourced dimensions, failure modes and questions.
If normal traffic activates the mechanism without its trigger, list the mechanism as primary and the trigger separately.
See [design](design.md) step 0, failure chain.

### 3. Design tests for each component

Use [strategy](strategy.md) for direct checks. For each component with input domains, use one `test-case-designer`.
Supply the component section, applicable procedures and feature `<project>/<component>`.
Without subagents, follow [design](design.md) per component in turn.
For files, use `generated/<project>/<component>/`.

1. Model scenario parameters as inputs. A fixed script is one case. Open sequences are gaps.
2. Fix one comparison side from `components.md` as an assumption. Model bands at TTL-1, TTL and TTL+1 per configuration spec.
3. For small cross domains, list combinations as rules.
4. Model one transition over reachable configurations with a decision table ([design](design.md) step 2). Report sequences as gaps.
5. Use `=` formulas for computed values and literal rules for thresholds.
6. Put injection strings, malformed names and oversized inputs in `invalid` with one fault per case.
   For string lengths, see [design](design.md) step 2.
7. For simultaneous expiry after bulk starts, restarts or shared notices, vary item count and expiry window.
   Record cost per timeout, TTL or lease expiry, including replication.

Use `when` for equality with a label or list of alternatives. The engine cannot model comparisons, `pow`, `mod`, time or sequences.

### 4. Review

Run `test-spec-reviewer` per spec with the requirement and component context.
Without subagents, use `.cursor/agents/test-spec-reviewer.md` or MCP section `review` and label the result `self-review`.
On `revise`, fix the spec and generate again.

### 5. Report

Follow [checks](checks.md) step 6 across components. Sort findings by severity. Identify each affected claim, component and case.
Report system execution as `not run`. Include the stack table, `components.md` path, cases and paths per component, questions and gaps.
List each `configured` and `product default` value to confirm with its source.
