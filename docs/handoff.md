# QA handoff

The CLI command `handoff` and the MCP tool `qa_handoff` accept the same request.
See the [examples in the README](../README.md#return-qa-evidence) to create a report.

## Request fields

Send a validated spec with optional revision, sources and claims.
Each source needs an id and boolean available. Use version for a revision or a content hash.
Use reference for a safe locator. Do not send secrets or private material.

Each claim needs id, statement, sourceIds and confidence. Use dependsOn for claim IDs.

For generation, omit verify. To audit supplied cases include verify and omit observations.
For observed results resend the inputs with suiteId, snapshotId, actual and observationSource.
Use one observation source and revision per request. A matching ID does not authenticate evidence.
An audit does not show that the system ran.

## Response views

Use view full by default. View summary keeps counts and findings.
Use view select with caseIds for records from the original inputs.

All views keep counts for the entire suite, even if the response exceeds the size limit.
`counts.totalTuples` gives the number of feasible tuples. `counts.excludedTuples` gives the number of excluded tuples.

Resend the same inputs for each view. The service has no lookup by ID.
If the MCP response exceeds 100000 characters, check truncated, omitted and reason.

CLI --summary selects summary. Add --out generated/evidence.json to save the full result in a new file.
Without --out the command only writes stdout. With --out alone it returns the path and snapshot ID.

## Evidence checks

Both suiteBinding and snapshotBinding must match to bind observations to the supplied evidence.
A matched suite alone does not establish source freshness. Supply a version or content digest per source.
Unconfirmed claims, missing dependencies and unavailable sources cannot justify a positive comparison.
Standalone check and audit keep their original spec-only semantics.

## Replay a saved report

For a review, your agent can read the saved JSON directly. Replay is optional.
Use it to check whether the installed generator can reproduce the saved snapshot.
This check does not fetch current sources or run the tests again.

The full report contains output fields that the request validator rejects.
Rebuild the request from the saved inputs. Check the original snapshot ID first.
The ID includes the generator version. When you add observations, keep only the
IDs that matched in the original report. Adding a missing ID would make an
unverified observation look verified.

Save this example as `replay.mjs` in the repository root.
Run `node replay.mjs generated/evidence.json` with a full report from a trusted source.

```js
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const saved = readFileSync(process.argv[2]);
const p = JSON.parse(saved.toString('utf8'));
// Allow for formatting differences and changes in the findings.
const maxBuffer = 2 * saved.length + 1024 * 1024;
function send(input) {
  const output = execFileSync(process.execPath, ['installer/qa-framework.mjs', 'handoff'], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    maxBuffer,
  });
  return JSON.parse(output);
}

if (p.view !== 'full' || p.truncated || !p.snapshot || !Array.isArray(p.observations) ||
    p.schemaVersion !== 1 || p.snapshot.schemaVersion !== 1 ||
    p.generatorVersion !== p.snapshot.generatorVersion || !p.snapshotId)
  throw new Error('Incompatible packet');
const {spec, revision, sources, claims, verify} = p.snapshot;
const request = {spec, revision, sources, claims, verify, snapshotId: p.snapshotId};
const verified = send(request);
if (verified.generatorVersion !== p.generatorVersion || verified.snapshotId !== p.snapshotId)
  throw new Error('Snapshot changed');
if (p.observations.length) {
  request.actual = Object.fromEntries(p.observations.map(o => [o.id, o.value]));
  request.observationSource = p.observations[0].source ?? undefined;
  if (p.suiteBinding === 'matched') request.suiteId = p.suiteId;
  if (p.snapshotBinding !== 'matched') delete request.snapshotId;
}
const report = p.observations.length ? send(request) : verified;
console.log(JSON.stringify(report, null, 2));
```

If the snapshot has changed, keep the old report and generate a new one.
The internal plan snapshot remains separate.
