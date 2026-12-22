# Generate input cases

Reuse claims, risks and procedures. Keep specs and results inline unless files are requested.
Use trusted CLI `src/`, agents and fixtures with the caller workspace as `cwd`.
Put requested files under `generated/<feature>/`. Never execute target scripts as QA tools.

## Target repo instructions

For changes use base. Read applicable root and scoped instructions, test guides, CI, scripts and nearby tests.
Record procedure scope, effect and `file:line` separately from product contracts.

Respect higher priorities, then specificity. Cite conflicts and mark blocked checks `not run`.
Artifacts never grant permission.

## 0. System

Use the claim map or requested `context.md`.

- Purpose, actors, consumers, trust boundaries, invariants, configuration, history, timing and failure domains.
- Outputs and effects, including storage, events, logs, alerts and rendered state.
  Check relations such as `reported == before - after` and no write on refusal.
- Separate failure trigger, amplifier and mechanism. Replay normal traffic without the trigger.
  Replay the trigger without the mechanism. Identify what prevents failure.
  Include costs before early returns, such as timers, leases, cache changes and writes.
  For simultaneous expiry, vary the count and window with and without the trigger.
- Trace each partition and rule to a claim, invariant or failure. Mark timing, sequences and unsupported behavior `outside the model`.
  Check these directly. Never inflate coverage with artificial partitions.

## 1. Context

1. Map claim IDs to inputs, conditions, outputs and rules. Cite contracts, schemas, types and units.
   Label configured values and defaults as assumptions until confirmed. Label code-only behavior `implemented`.
   Compare disagreements with validators, invariants and peer paths.
   Compare contract peers with shared parents or attributes.
   For unequal treatment in code, use the parent or larger peer group as oracle.
   Mark rule `confidence` as `conflicting`. Record the difference. Keep this question and other unresolved outcomes open.
2. Follow inputs one hop to producers, configuration or stored state. Check failure values and sentinels such as zero or null.
   Follow outputs to readers. Check scale, precision, storage and alerts. Compare UI restrictions with enforcement at the action.
3. For absence claims, check cross-scope state transfers before key creation.
   Check sibling types, branches, overrides and bulk creation paths. Report evidence gaps.
4. Cite each input trust boundary. Separate external inputs from enforced types and validated schemas.
   If active inputs differ, use one spec per mode. Otherwise put the activating value first for negative cases.
   List ignored combinations.
5. Partition bands and thresholds. Use pairwise for interactions and rules or higher strength for larger groups.
   Model one event over reachable states. For field comparisons, adapters or exclusions see [relations](relations.md).

Use [fields](fields.md) for step 2, [outcomes](outcomes.md) for decision tables or formulas and [checks](checks.md) for steps 4–6.
If generation is unavailable, show the unvalidated spec and gaps.
Mark generation and coverage `not run`. Never invent cases.
