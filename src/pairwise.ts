/** @fileoverview Pairwise command and public exports. */

import {run} from './cli/io.ts';
import {main} from './cli/pairwise.ts';

export {isRow} from './model/values.ts';
export {merge, validDomains} from './design/inputs.ts';
export {coveringRows, report, type Report} from './design/tuples.ts';
export {
  excludedBy,
  baseRow,
  maskWarnings,
  validateAuditModel,
  generateCases,
  generateSuite,
  type Case,
} from './design/generate.ts';

if (import.meta.main) run(main);
