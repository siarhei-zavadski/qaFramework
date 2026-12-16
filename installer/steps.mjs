/** @fileoverview Shared preconditions and messages for setup plans. */

/** @import {Harness, Env, Step} from './types.mjs' */

/**
 * @param {Env} env
 * @param {Step[]} steps
 */
export function needsGit(env, steps) {
  if (env.git) return true;
  steps.push(stop('cursor', '`git` is not on PATH; this needs a clone'));
  return false;
}

/** @param {Env} env */
export function noManifests(env) {
  return `Incomplete QA installation at ${env.root} or ${env.source}. Check the plugin manifests, runtime files and QA skill references.`;
}

/**
 * @param {Harness} harness
 * @param {string} text
 * @returns {Step}
 */
export function note(harness, text) {
  return {kind: 'note', harness, text};
}

/**
 * @param {Harness} harness
 * @param {string} text
 * @returns {Step}
 */
export function skip(harness, text) {
  return {kind: 'skip', harness, text};
}

/**
 * @param {Harness} harness
 * @param {string} text
 * @returns {Step}
 */
export function stop(harness, text) {
  return {kind: 'stop', harness, text};
}
