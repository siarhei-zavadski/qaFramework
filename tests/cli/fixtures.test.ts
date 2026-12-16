/** @fileoverview Examples with independent expected outcomes. */

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {cli, tempDir} from '../helpers.ts';

// The adapter examples in fixtures/ run with --adapter, change no spec value,
// and their expected outcomes match the requirement in each adapter's header.
const fixtureDir = tempDir('qaf-fixtures-');
function fixtureCases(name: string) {
  const out = join(fixtureDir, `${name}.json`);
  const result = cli(
    'pairwise',
    '--spec',
    `fixtures/${name}.spec.json`,
    '--adapter',
    `fixtures/${name}.adapter.mjs`,
    '--out',
    out,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /toInput changes/);
  return JSON.parse(
    readFileSync(out.replace(/\.json$/, '.system.json'), 'utf8'),
  ).cases;
}
for (const {id, valid, expected, input} of fixtureCases('usage-limit')) {
  const {quota, used} = input;
  const badQuota = !(Number.isInteger(quota) && quota >= 1 && quota <= 1000);
  const badUsed = !(Number.isInteger(used) && used >= 0 && used <= quota);
  if (valid) {
    assert.ok(!badQuota && !badUsed, id);
    const accepted = used / quota <= 0.8;
    assert.equal(expected, accepted ? 'accepted' : 'rejected:over-limit', id);
  } else {
    assert.ok(badQuota !== badUsed || (badQuota && used === 0), id);
  }
}

function breaker(events: string[]) {
  let state = 'CLOSED';
  let fails = 0;
  for (const event of events) {
    if (!['fail', 'success', 'reset'].includes(event)) {
      return 'error:unknown-event';
    }
    if (event === 'reset') {
      if (state !== 'OPEN') return 'error:transition';
      state = 'HALF_OPEN';
    } else if (state === 'OPEN') return 'error:open';
    else if (event === 'success') [state, fails] = ['CLOSED', 0];
    else if (state === 'HALF_OPEN' || ++fails === 3) state = 'OPEN';
  }
  return state === 'CLOSED' ? `CLOSED/${fails}` : state;
}
for (const {id, expected, input} of fixtureCases('circuit-breaker')) {
  assert.equal(expected, breaker(input.events), id);
}
