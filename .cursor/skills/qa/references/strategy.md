# Derive checks from behavior

## Understand an unfamiliar system

1. Describe the smallest part of the system that can satisfy or violate the claim.
   Identify who or what acts, the initial state, trigger, constraints, observable effects and affected consumers.
   For a static artifact, identify the properties to inspect and the standard they must meet.
2. Learn the local terms, units, identities and lifecycle from the supplied sources.
   Inspect applicable project skills, rules, contracts, conventions and examples. Record which source justifies each interpretation.
   Keep the same scope and version. Do not invent a default when a local rule is missing.
3. For each important outcome, describe a credible failure and its impact.
   Identify an observation that differs between the correct and faulty versions.
   Start with high impact, changed behavior, previous failures and weak evidence.
4. Follow a claim across boundaries if a local check could hide the failure.
   Check the final effect where the consumer observes it. Include forbidden effects and partial failure.

## Choose a technique for each risk

Start with the simplest check that exposes the risk. Show an input or action and the observation that distinguishes success from failure.
For static reviews, identify the artifact and comparison criterion. Keep unknown expectations open.

The table is a starting point. Choose any domain method beyond it when the risk calls for one.
Combine methods on one check only if each changes the input, action or observation. Use separate checks for distinct effects.

| Property of the claim | Candidate technique | Challenge |
| --- | --- | --- |
| Distinct types of behavior | Equivalence partitioning (EP) | Include invalid classes. Isolate one fault at a time. |
| Ordered threshold or precision | Boundary value analysis (BVA) | Check the limit and adjacent steps. Watch units, rounding and equality. |
| Conditions, exceptions or priorities | Decision table | Cover each outcome. Change one decisive condition with the others held. |
| Several dimensions | Pairwise or targeted higher strength | Check interactions. Exclude only impossible combinations. |
| History, order or retries | State transitions and sequences | Try forbidden transitions, repetition, interruption and recovery. |
| Transformation or conservation | Independent calculation, reconciliation or an invariant | Compare individual items and totals. Check duplicates and omissions. |
| No exact reference output | A property or a relation between two results | Derive the relation from a source. Limit the conclusion to that property. |
| Subjective or qualitative outcome | A review against stated criteria or a representative task | Name the evaluator and required evidence. Leave undefined criteria open. |

Use [design](design.md) only for the part that the generator can represent.
Keep other checks in the same report. Never turn arbitrary objects into enum values for a coverage score.

## Choose tools by capability

1. Name the evidence you need before you select a tool. Inspect what the host provides and what the project already uses.
   Reuse trustworthy evidence for the same scope. A direct comparison can suffice.
2. Choose the simplest authorized tool that can observe the effect at the required level.
   Check its inputs, permissions, side effects, scope and output. Prefer read-only methods.
   Use only the necessary data. Never make external changes as part of this review.
3. Check what the result actually shows. A screenshot shows appearance. An interaction trace can show which action produced a change.
   Distinguish permission, obligation, attempt and outcome. Zero completed actions alone cannot establish that the action was unavailable.
   Check demand, a scheduled event, an eligible attempt or the effective policy before claiming failure.
   A plan describes intent. A snapshot can show effective state. A summary can hide a skipped step.
4. If the tool is missing, find equivalent evidence or state exactly which observation is missing.
   A weaker check supports a narrower conclusion. Record the source, version and limits.

## Find gaps and adapt

1. Map each claim to its technique, check, assertion, evidence and status.
   Separate missing requirements, missing checks, missing execution and observed failures.
2. Try to describe an incorrect result that could still pass every check.
   Look for missing states, weak assertions, a shared error in the oracle, or a difference in scope.
3. Choose a check that distinguishes this faulty behavior from the requirement. If none is possible, record the missing evidence.
   Reuse a check that already exposes the fault. Stop adding methods when they expose no further material risk.
   If results contradict a premise, revisit that premise.
   Reuse unaffected work. Stop when each claim has adequate evidence or a named gap with a next action.
4. Report counts for claims, modeled combinations and observed results separately.
   Never turn tuple coverage or a successful tool exit into a product verdict.
