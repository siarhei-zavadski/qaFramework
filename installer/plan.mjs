/** @fileoverview Select a planner for each requested host and command. */

import {isRemote} from './source.mjs';
import {
  planClaudeInstall,
  planClaudeUpdate,
  planClaudeUninstall,
} from './plan-claude.mjs';
import {
  planCursorInstall,
  planCursorUpdate,
  planCursorUninstall,
} from './plan-cursor.mjs';
import {note} from './steps.mjs';

/** @import {Harness, Options, Env, Step, Planner} from './types.mjs' */

/**
 * Collect all steps before an executor can make changes.
 * @param {Options} options
 * @param {Env} env
 * @returns {Step[]}
 */
export function planSteps(options, env) {
  /** @type {Step[]} */
  const steps = [];
  for (const harness of /** @type {Harness[]} */ (['claude', 'cursor'])) {
    if (!options[harness]) continue;
    const planner = PLANNERS[options.command]?.[harness];
    if (planner) planner(options, env, steps);
  }
  if (
    options.command === 'install' &&
    !isRemote(env.source) &&
    !steps.some(step => step.kind === 'stop')
  ) {
    steps.push(
      note(
        options.claude ? 'claude' : 'cursor',
        `Installed from ${env.source}: whatever it has checked out is live in every project.`,
      ),
    );
  }
  if (options.command === 'install' && options.claude && options.cursor) {
    steps.push(
      note(
        'cursor',
        'Cursor can also import the Claude Code plugin ("Include Third-Party ' +
          'Plugins, Skills, and Other Configs"), listing qa-framework twice: ' +
          'turn that setting off if it does.',
      ),
    );
  }
  return steps;
}

/** @type {Record<string, Record<Harness, Planner>>} */
const PLANNERS = {
  install: {claude: planClaudeInstall, cursor: planCursorInstall},
  update: {claude: planClaudeUpdate, cursor: planCursorUpdate},
  uninstall: {claude: planClaudeUninstall, cursor: planCursorUninstall},
};
