# Derive checks from behavior

1. Identify each claim's actor, initial state, trigger, constraints, effects and consumers.
   Check local terms, units and conventions. For static artifacts, identify the property and standard.
2. Describe a plausible failure, impact and observable evidence. Prioritize severe effects, changes, past failures and weak evidence.
3. Trace effects to consumers, including forbidden effects, partial failures and state loss.

## Choose a technique

Use any domain method that reveals the fault. Combine methods only when each changes the input, action or observation.
Use distinct checks for different effects. Keep unspecified outcomes open.

| Risk | Check |
| --- | --- |
| Different classes | Use equivalence partitioning with invalid classes. Isolate each fault. |
| Threshold or precision | Use boundary value analysis at and beside the limit. Check units, equality and rounding. |
| Conditions, exceptions or priorities | Use a decision table. Vary one decisive condition per check. |
| Interactions | Use pairwise or targeted higher strength. Exclude only impossible combinations. |
| History or retries | Check transitions, forbidden actions, repetition, interruption and recovery. |
| Transformation | Reconcile individual IDs and totals. Check duplicates and omissions. |
| No exact output | Use a supported invariant or relation. Limit conclusions to that property. |
| Qualitative effect | Apply stated criteria to a representative task. Identify the evaluator and required evidence. |

## Choose tools by capability

Check tool access, permissions and side effects. Prefer read-only checks.
Reuse evidence only for the same scope and version.

Use [design](design.md) only for supported inputs. Check other effects directly, including focus or state after reload.
Screenshots alone cannot show interactions. Plans cannot show effective state.

Distinguish permission, obligation, attempt and outcome. For "A only if B", test A without B.
Zero events alone prove neither a ban nor a failure. Check the trigger, eligible attempt or effective policy.

## Challenge the result

Map claims to checks, assertions, observations and gaps. Find a plausible fault all checks could miss.
Check for shared oracle errors, weak assertions and scope differences.
If a premise changes, revisit affected claims and their dependents.

Stop when more techniques expose no further material risk and each claim has evidence or a named gap.
Give each gap a next action. Separate model coverage from execution.
