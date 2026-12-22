# Review a change

## 1. Scope

1. Read the MR, PR or patch. Record base and head revisions, intent and affected paths.
   Check the full diff, test changes and CI revision. Use the authorized reader for remote files.
2. Follow issue links and ticket IDs in the description, branch and commits. Read acceptance criteria and contracts.
   Check base docs, schemas, types, callers and consumers. Record sources and revisions.
   Separate author intent. Never use head code or changed tests as the oracle.
3. Inspect scoped instructions, test guides, scripts and CI at base. Cite required checks and tools by `file:line`.
   Flag procedure changes. For wider inventory only, use [repo](repo.md).
4. Try alternate sources. List unavailable evidence.
   Without a governing requirement or contract, report supported static findings and the gap. Keep behavior unverified.

## 2. Cases

1. Reuse the [claims](requirements.md), [risks](strategy.md) and [plan](plan.md). Include unchanged behavior at risk.
2. Audit supplied tests and assertions against each claim before generation.
3. For supported inputs, follow [design](design.md) and [checks](checks.md). Generate cases from the independent oracle.
   Inspect boundaries, exceptions, negative cases and missing assertions. Review each new or changed spec.
   Even without checkout or execution rights, complete this work. Specify direct observations for other claims.
4. Compare expected effects with the diff and available results. Trace effects through callers to consumers.
   Cite claim, case, path and line. Separate static findings from observed failures.

## 3. Diff and tests

Read `git diff -U0 <base>...<head>` and `git diff --check <base>...<head>` or the equivalent patch.
Label base issues `pre-existing`. Redact secrets and personal data.

| Severity | Signals |
| --- | --- |
| Critical | Secrets, unexplained test deletions, skips, weaker assertions, new suppressions, lower coverage or lint thresholds |
| Warning | New dependencies, contract changes, incompatible readers, CI, permissions, infrastructure or changes outside scope |
| Info | Debug output and whitespace errors |

Select changed tests and affected consumer tests. With consent, prefer the configured selector.
Otherwise follow imports two levels. Report gaps such as dynamic imports and data dependencies.

For build, manifest, shared fixture, test setup or CI changes, select all tests.
Record the rule and list. Label additions from co-change history as predictions.

## 4. Target checks

Without consent mark target commands `not run`. Never run scripts or load executable configs for selection without consent.

1. Use disposable base and head copies under `generated/<change>/`. Keep the sandbox on.
   Use the lockfile. Limit network access to authorized installs. Never use real credentials, shared environments or external services.
2. On both revisions run required static checks, selected tests and identical oracle cases.
   Assert outputs, side effects and invariants. Cite commands, exit codes, case IDs and results at each revision.
   Retry failures up to twice. Separate flaky results, regressions, fixes, new, removed and unchanged tests.
   Include available line and branch coverage for changed lines.
3. Use the configured mutation tool on changed lines. Otherwise vary one comparison, threshold, condition or outcome per mutant.
   Restore each mutant in the copy. Compare kills by existing tests and oracle cases. Explain survivors and equivalent mutants.
   Divide kills by non-equivalent mutants.

## 5. Agent evidence

With a transcript, verify stated actions, edits, commands and scope against evidence.
Flag skipped steps, unsafe actions and repeated failures without change. Label claims confirmed, contradicted or unverified.

If prompt stability matters, compare three isolated runs with identical inputs and permissions.
Compare behavior and public interfaces. Cross-check specs in both directions. Check outcomes separately because `--verify` ignores them.

## 6. Judge and report

Run `change-judge` last with requirements, intent, revisions, cases, procedures, results and gaps.
For transcripts, include the claims table with evidence references. Omit author reasoning and raw transcripts.
For doubt or a block, seek an independent check and report disagreement.
Without subagents use the `judge` checklist as `self-review`.

Lead with verdict and findings. Give evidence, impact and next action per finding.
List required checks with status, tool, evidence and omission reasons. Identify missing capabilities and untested claims.

Separate generated coverage from execution. Without target results, keep runtime behavior unverified.
Keep results inline unless the user requests files under `generated/<change>/`.
