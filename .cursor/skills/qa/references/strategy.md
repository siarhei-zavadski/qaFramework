# Derive checks from behavior

1. Identify each claim's actor, initial state, trigger, constraints, effects and consumers.
   Check local terms, units and conventions. For static artifacts, identify property and standard.
2. Describe plausible failure, impact and observable evidence. Prioritize severe effects, changes, past failures and weak evidence.
3. Trace effects to consumers, including forbidden effects, partial failures and state loss.

## Choose a technique

Use any domain method that reveals the fault. Combine methods only when each changes the input, action or observation.
Separate effects. Leave unspecified outcomes open.

| Risk | Check |
| --- | --- |
| Classes | Equivalence partitioning with invalid classes and isolated faults |
| Threshold or precision | Boundary value analysis at and beside limits, units, equality, rounding |
| Conditions, exceptions, priorities | Decision table with one decisive change per check |
| Interactions | Pairwise or targeted higher strength, excluding only impossible combinations |
| History or retries | Transitions, forbidden actions, repetition, interruption, recovery |
| Transformation | Reconcile individual IDs and totals. Check duplicates and omissions. |
| No exact output | Limit conclusions to a supported invariant or relation. |
| Qualitative effect | Apply stated criteria to a representative task. Identify evaluator and evidence requirements. |

## Choose tools by capability

Check access, permissions and side effects. Prefer read-only checks.
Reuse evidence only at identical scope and version.

Use [design](design.md) only for supported inputs. Check other effects directly, including focus or state after reload.
Screenshots alone cannot show interactions. Plans cannot show effective state.

Distinguish permission, obligation, attempt and outcome. For "A only if B", test A without B. B alone neither authorizes nor requires A.
Zero events alone prove neither ban nor failure. Check trigger, eligible attempt or effective policy.

## Challenge the result

Map claims to checks, assertions, observations and gaps. Find a fault all checks could miss.
Check shared oracle errors, weak assertions and scope differences.
After premise changes, revisit affected claims and dependents.

Stop when further methods expose no further material risk and each claim has evidence or a named gap.
Give each gap a next action. Separate model coverage from execution.
