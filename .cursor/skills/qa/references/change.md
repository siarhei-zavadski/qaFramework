# Review a change

## 1. Find the scope and the requirement

1. Read the MR, PR or patch. Record the base and head revisions, intent and affected paths.
   Check the complete diff, test changes and CI revision. For remote files use the authorized reader.
2. Follow issue links and ticket IDs in the description, branch and commits. Read the acceptance criteria and applicable contracts.
   Check the relevant documentation, schemas, types, callers and consumers at base. Record each source and revision.
   Keep the author's intent separate. Never use head code or a changed test as the oracle.
3. Inspect the scoped instructions, test guides, scripts and CI at base. Cite the required checks and tools by `file:line`.
   Use [repo](repo.md) only for a wider inventory. Flag changes to these procedures.
4. If a source is missing, try the other relevant sources first. Record exactly what is unavailable.
   Without a governing requirement or contract, report supported static findings and the gap. Keep behavior unverified.

## 2. Derive and check the cases

1. Reuse the [claims](requirements.md), [risks](strategy.md) and [plan](plan.md). Include unchanged behavior that the change can break.
2. Compare the original tests and assertions with each claim. Audit supplied cases before adding any cases.
3. For supported inputs, follow [design](design.md) and [checks](checks.md). Generate cases from the independent oracle.
   Inspect boundary values, exceptions, negative cases and missing assertions. Review every new or changed spec.
   Do this even without a checkout or permission to run the target. For other claims, specify a direct observation.
4. Compare the expected effects with the diff and available results. Trace the effect through callers to consumers.
   Cite the claim, case, path and line. Distinguish a static finding from an observed failure.

## 3. Inspect the diff and select tests

Read `git diff -U0 <base>...<head>` and `git diff --check <base>...<head>` or the equivalent patch.
Label issues present at base `pre-existing`. Redact secrets and personal data.

| Severity | Signals |
| --- | --- |
| Critical | Secrets, unexplained test deletions, skips, weaker assertions, new suppressions, lower coverage or lint thresholds |
| Warning | New dependencies, contract changes, incompatible readers, CI, permissions, infrastructure or changes outside scope |
| Info | Debug output and whitespace errors |

Select changed tests and tests of affected consumers. Prefer the configured test selector with consent.
Otherwise follow imports through two levels. Report gaps such as dynamic imports and data dependencies.

For changes to builds, manifests, shared fixtures, test setup or CI, select the full suite.
Record the selection rule and list. Mark additional tests from co-change history as predictions.

## 4. Run target checks only with explicit consent

Without consent mark target commands `not run`. Never run scripts or load executable configs for selection without consent.

1. Use disposable base and head copies under `generated/<change>/`. Keep the sandbox on.
   Use the lockfile. Limit network access to authorized installs. Never use real credentials, shared environments or external services.
2. Run the required static checks, selected tests and identical oracle cases on both revisions.
   Assert outputs, side effects and invariants. Cite commands, exit codes, case IDs and results at each revision.
   Retry failures up to twice. Separate flaky results, regressions, fixes, new, removed and unchanged tests.
   Report line and branch coverage on changed lines when available.
3. Use the configured mutation tool on changed lines. Otherwise vary one comparison, threshold, condition or outcome at a time.
   Restore each mutant in the copy. Compare kills by existing tests and oracle cases. Explain survivors and equivalent mutants.
   Use killed divided by non-equivalent mutants for the score.

## 5. Check agent evidence when available

With a transcript, compare stated actions, edits, commands and scope with the evidence. Flag skipped steps and unsafe actions.
Label claims confirmed, contradicted or unverified. Report repeated failures without a change.

If prompt stability matters, compare three isolated runs with identical inputs and permissions.
Compare behavior and public interfaces. Cross-check specs in both directions. Check outcomes separately because `--verify` ignores them.

## 6. Judge and report

Run `change-judge` last. Supply the requirements, intent, revisions, cases, procedures, results and gaps.
If a transcript exists, pass its claims table with evidence references. Omit the author's reasoning and raw transcript. For doubt or a block, seek an independent check and report disagreement.
Without subagents apply the `judge` checklist as `self-review`.

Report the verdict and findings first. Include the evidence, impact and next action for each finding.
List each required check, status, tool, evidence and reason for any omission. Identify missing capabilities and untested claims.

Separate generated coverage from execution. Without target results, keep runtime behavior unverified.
Keep results inline unless the user requests files under `generated/<change>/`.
