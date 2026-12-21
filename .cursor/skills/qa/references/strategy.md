# Derive checks from behavior

1. Identify the actor, initial state, trigger, constraints, effects and consumers for each claim.
   Check local terms, units and conventions. For static artifacts, identify the property and its governing standard.
2. Describe a credible failure, its impact and the observation that would expose it.
   Prioritize severe effects, changed behavior, previous failures and weak evidence.
3. Follow the effect to the consumer. Include forbidden effects, partial failures and loss of state.

## Choose a technique

Use any domain method that reveals the fault. Combine methods only when each changes the input, action or observation.
Use distinct checks for different effects. Keep unspecified outcomes open.

| Risk | Check |
| --- | --- |
| Different classes | Use equivalence partitioning. Include invalid classes and isolate each fault. |
| Threshold or precision | Use boundary value analysis at the limit and adjacent steps. Check units, equality and rounding. |
| Conditions, exceptions or priorities | Use a decision table. Change one decisive condition at a time. |
| Interactions | Use pairwise or targeted higher strength. Exclude only impossible combinations. |
| History or retries | Check transitions, forbidden actions, repetition, interruption and recovery. |
| Transformation | Reconcile individual IDs and totals. Check duplicates and omissions. |
| No exact output | Use a supported invariant or relation. Limit conclusions to that property. |
| Qualitative effect | Apply stated criteria to a representative task. Identify the evaluator and required evidence. |

## Choose tools by capability

Inspect the available tools, permissions and side effects. Prefer read-only checks and reuse evidence for the same scope and version.
Use [design](design.md) only for supported inputs. Test other effects directly, including focus or state after reload.
A screenshot alone cannot show an interaction. A plan cannot show the effective state.

Distinguish permission, obligation, attempt and outcome. For "A only if B", test A without B.
Zero events alone prove neither a ban nor a failure. Check the trigger, eligible attempt or effective policy.

## Challenge the result

Map claims to checks, assertions, observations and gaps. Find a plausible fault that could pass every check.
Check for shared errors in the oracle, weak assertions and differences in scope.
If a premise changes, revisit the affected claims and their dependents.

Stop when additional techniques expose no further material risk and each claim has evidence or a named gap.
Give the next action for each gap. Keep model coverage separate from execution.
