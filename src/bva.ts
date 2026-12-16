/** @fileoverview BVA command and public exports. */

import {runTechnique} from './cli/io.ts';
import {analyzeBoundaries} from './design/bva.ts';

export {analyzeBoundaries, boundaryValues} from './design/bva.ts';

if (import.meta.main) runTechnique(analyzeBoundaries);
