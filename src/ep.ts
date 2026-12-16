/** @fileoverview EP command and public exports. */

import {runTechnique} from './cli/io.ts';
import {analyzePartitions} from './design/ep.ts';

export {
  analyzePartitions,
  representative,
  partitionValues,
} from './design/ep.ts';

if (import.meta.main) runTechnique(analyzePartitions);
