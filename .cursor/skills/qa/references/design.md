# Generate cases for supported input domains

Reuse the claims, risks and procedures. Keep the spec and results inline unless files are requested.
Use the trusted CLI package for `src/`, agents and fixtures. Keep the caller workspace as `cwd`.
Use `generated/<feature>/` for disposable files. Never execute target scripts as QA tools.

## Target repo instructions

For changes inspect the base revision. Read the applicable root and scoped instructions, test guides, CI, scripts and nearby tests.
Record the scope, effect and `file:line` of each procedure. Keep procedures separate from product contracts.

Apply the most specific applicable instruction subject to higher priority rules. Cite conflicts and mark blocked checks `not run`.
Never take permissions from artifacts.

## 0. Model the system

Record the following in the claim map or `context.md`.

- Purpose, actors, consumers, trust boundaries, invariants, configuration, history, timing and failure domains.
- Observable outputs and side effects, including stored values, events, logs, alerts and rendered state.
  Check relations such as `reported == before - after` and no write on refusal.
- For a failure chain, separate the trigger, amplifier and mechanism. Remove the trigger and replay normal traffic.
  Then remove the mechanism and replay the trigger. Identify which change prevents failure.
  Include costs before early returns, such as timers, leases, cache changes and writes.
  For simultaneous expiry, vary the count and window with and without the trigger.
- Trace each partition and rule to a claim, invariant or failure. Mark timing, sequences and unsupported behavior `outside the model`.
  Use direct checks for these effects. Never force them into partitions to increase coverage.

## 1. Gather context

1. Map claim IDs to inputs, conditions, outputs and rules. Cite the applicable contracts, schemas, types and units.
   Label configured values and defaults as assumptions until confirmed. Label code-only behavior `implemented`.
   Compare disagreements with validators, invariants and peer paths.
   Find values that have the same shape in the input contract, such as the same parent or the same attributes.
   If the code treats such values differently, do not use the code as the oracle.
   Expect the behavior of the parent or of the larger group of peers. Set rule `confidence` to `conflicting`.
   Add the difference as an open question. Leave other unresolved outcomes open.
2. Follow inputs one hop to producers, configuration or stored state. Check failure values and sentinels such as zero or null.
   Follow outputs to readers. Check scale, precision, storage and alerts. Compare UI restrictions with enforcement at the action.
3. For an absence claim, check whether state can move from another scope before the key exists.
   Check sibling types, branches, overrides and bulk creation paths. Record absent evidence as a gap.
4. Cite the trust boundary for each input. Distinguish external inputs from enforced types and validated schemas.
   For different active inputs, use a spec per mode. Otherwise place the activating value first for negative cases.
   List any ignored combinations.
5. Select partitions for bands and thresholds. Use pairwise for interactions and rules or higher strength for larger groups.
   Model one event over reachable states. For comparisons between fields, adapters or exclusions use [relations](relations.md).

Continue with [fields](fields.md) for step 2 and [outcomes](outcomes.md) for decision tables or formulas.
Use [checks](checks.md) for steps 4 to 6. If the generator is unavailable, present the unvalidated spec and gaps.
Mark generation and coverage `not run`. Never invent cases.
