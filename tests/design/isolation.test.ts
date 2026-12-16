/** @fileoverview Generate cases with access only to the model and design code. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';

const child = spawnSync(
  process.execPath,
  [
    '--permission',
    `--allow-fs-read=${resolve('src/model')}`,
    `--allow-fs-read=${resolve('src/design')}`,
    '--input-type=module',
    '--eval',
    `
    import {parseSpec} from './src/model/spec.ts';
    import {paramsFromSpec} from './src/design/inputs.ts';
    import {generateCases} from './src/design/generate.ts';
    const spec = parseSpec({fields:[{name:'tier', type:'enum', values:['free','pro'],invalid:[]}]});
    const cases = generateCases(paramsFromSpec(spec), spec);
    console.log(JSON.stringify(cases.map(c => c.input.tier).sort()));
  `,
  ],
  {encoding: 'utf8'},
);
assert.equal(child.status, 0, child.stderr);
assert.deepEqual(JSON.parse(child.stdout), ['free', 'pro']);
