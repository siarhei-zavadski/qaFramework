/** @fileoverview Plan Claude Code operations and marketplace changes. */

import {
  PLUGIN,
  MARKETPLACE,
  PLUGIN_ID,
  MIN_CLAUDE,
  isRemote,
  relevantPlugins,
  installedAt,
  sameSource,
  describeSource,
  compareVersions,
} from './source.mjs';
import {noManifests, note, skip, stop} from './steps.mjs';

/** @import {Env, RunStep, Step, Planner} from './types.mjs' */

/** @type {Planner} */
export function planClaudeInstall(options, env, steps) {
  if (!claudeUsable(env, steps)) return;
  const scope = options.scope ?? 'user';
  const remote = isRemote(env.source);
  if (scope === 'project' && !remote) {
    steps.push(
      stop(
        'claude',
        '--scope project commits the plugin for everyone in this repo, and a ' +
          'local path would not resolve for them: use --scope local, or ' +
          '--source siarhei-zavadski/qaFramework',
      ),
    );
    return;
  }
  if (!checkMarketplace(env, steps, 'install')) return;
  const here = installedAt(env, scope);
  if (here.some(p => p.enabled)) {
    steps.push(skip('claude', `already installed at ${scope} scope`));
  } else if (here.length) {
    steps.push(
      claudeRun(env, [
        'plugin',
        'enable',
        PLUGIN_ID,
        '--scope',
        scope,
        '--json',
      ]),
    );
  } else if (scope === 'project') {
    steps.push(
      claudeRun(env, [
        'plugin',
        'marketplace',
        'add',
        env.source,
        '--scope',
        'project',
        '--json',
      ]),
      claudeRun(env, [
        'plugin',
        'install',
        PLUGIN_ID,
        '--scope',
        'project',
        '--json',
      ]),
      note(
        'claude',
        'Each person who opens this project trusts the folder once; Claude ' +
          'Code then starts the qa-framework MCP server automatically.',
      ),
    );
  } else {
    steps.push(
      claudeRun(env, [
        'plugin',
        'install',
        PLUGIN,
        '--marketplace',
        env.source,
        '--scope',
        scope,
        '-y',
        '--json',
      ]),
    );
  }
  steps.push(
    {kind: 'verify', harness: 'claude', scope},
    note(
      'claude',
      'Run /reload-plugins in open sessions or start a new one (the desktop ' +
        'app needs a new session for MCP tools). Skills and subagents are ' +
        'named qa-framework:<name>.',
    ),
  );
}

/** @type {Planner} */
export function planClaudeUpdate(options, env, steps) {
  if (!claudeUsable(env, steps)) return;
  const installed = relevantPlugins(env).filter(
    p => options.scope === undefined || p.scope === options.scope,
  );
  if (!installed.length) {
    steps.push(skip('claude', 'not installed'));
    return;
  }
  const scopes = [
    ...new Set(
      installed.filter(p => p.readFromFolder === undefined).map(p => p.scope),
    ),
  ];
  for (const plugin of installed) {
    if (plugin.readFromFolder === undefined) continue;
    steps.push(
      skip(
        'claude',
        `${plugin.scope} scope loads in place from ${plugin.readFromFolder}: ` +
          'run /reload-plugins; after editing src/mcp.ts, reconnect ' +
          'qa-framework in /mcp',
      ),
    );
  }
  if (!scopes.length || !checkMarketplace(env, steps, 'update')) return;
  steps.push(
    claudeRun(env, ['plugin', 'marketplace', 'update', MARKETPLACE, '--json']),
  );
  for (const scope of scopes) {
    steps.push(
      claudeRun(env, [
        'plugin',
        'update',
        PLUGIN_ID,
        '--scope',
        scope,
        '--json',
      ]),
    );
  }
  steps.push(
    note(
      'claude',
      'Restart Claude Code if a new version was installed; a GitHub install ' +
        'only updates when `version` in plugin.json changes.',
    ),
  );
}

/** @type {Planner} */
export function planClaudeUninstall(options, env, steps) {
  if (!env.claude.version) {
    steps.push(skip('claude', 'Claude Code (`claude`) is not on PATH'));
    return;
  }
  const scope = options.scope ?? 'user';
  const all = relevantPlugins(env);
  const here = installedAt(env, scope);
  if (!here.length && env.claude.pluginListFailed) {
    steps.push(
      stop('claude', 'Cannot verify the plugin list. Marketplace kept.'),
    );
    return;
  }
  if (!here.length) {
    const elsewhere = [...new Set(all.map(p => p.scope))];
    const hint = elsewhere.length
      ? ` (installed at ${elsewhere.join(', ')} scope: pass --scope)`
      : '';
    steps.push(skip('claude', `not installed at ${scope} scope${hint}`));
  } else {
    steps.push(
      claudeRun(env, [
        'plugin',
        'uninstall',
        PLUGIN_ID,
        '--scope',
        scope,
        '--json',
      ]),
    );
  }
  // Marketplace removal uninstalls every plugin it supplies, across projects.
  const {market, uncertain, matchesSource} = marketplace(env);
  if (env.claude.pluginListFailed || uncertain) {
    steps.push(
      note(
        'claude',
        'Marketplace kept because the listing is incomplete or ambiguous.',
      ),
    );
    return;
  }
  if (!market) return;
  const others = env.claude.plugins.filter(
    p => p.id.endsWith(`@${MARKETPLACE}`) && !here.includes(p),
  );
  if (!matchesSource) {
    steps.push(
      note(
        'claude',
        `Kept the ${MARKETPLACE} marketplace: added from ${describeSource(market)}.`,
      ),
    );
  } else if (others.length) {
    const scopes = [...new Set(others.map(p => p.scope))].join(', ');
    steps.push(
      note(
        'claude',
        `Marketplace kept because plugins remain at ${scopes} scope.`,
      ),
    );
  } else {
    steps.push({
      ...claudeRun(env, [
        'plugin',
        'marketplace',
        'remove',
        MARKETPLACE,
        '--json',
      ]),
      recheckMarketplace: true,
    });
  }
}

/**
 * @param {Env} env
 * @param {Step[]} steps
 */
function claudeUsable(env, steps) {
  const version = env.claude.version;
  if (!version) {
    steps.push(
      stop(
        'claude',
        'Claude Code (`claude`) is not on PATH: install it or leave out Claude Code',
      ),
    );
    return false;
  }
  if (compareVersions(version, MIN_CLAUDE) < 0) {
    steps.push(
      stop(
        'claude',
        `Claude Code ${version} found; this needs ${MIN_CLAUDE} or later ` +
          '(run `claude update`)',
      ),
    );
    return false;
  }
  if (!env.hasManifests) {
    steps.push(stop('claude', noManifests(env)));
    return false;
  }
  if (env.claude.pluginListFailed) {
    steps.push(stop('claude', 'Cannot verify the plugin list.'));
    return false;
  }
  return true;
}

/**
 * Marketplace commands address one name. Only compare source fields, since
 * another path such as the install location does not identify the source.
 * @param {Env} env
 */
function marketplace(env) {
  const matches = env.claude.marketplaces.filter(m => m.name === MARKETPLACE);
  const {repo, url, path, source} = matches[0] ?? {};
  return {
    market: matches[0],
    matchesSource: sameSource({repo, url, path, source}, env.source),
    uncertain: env.claude.marketplaceListFailed || matches.length > 1,
  };
}

/**
 * Check again after confirmation and any plugin uninstall. No dependent,
 * including our own plugin, should still be installed at this point.
 * @param {Env} env
 */
export function canRemoveMarketplace(env) {
  const {market, uncertain, matchesSource} = marketplace(env);
  return Boolean(
    market &&
    !uncertain &&
    matchesSource &&
    !env.claude.pluginListFailed &&
    !env.claude.plugins.some(p => p.id.endsWith(`@${MARKETPLACE}`)),
  );
}

/**
 * @param {Env} env
 * @param {Step[]} steps
 * @param {'install' | 'update'} command
 */
function checkMarketplace(env, steps, command) {
  const {market, uncertain, matchesSource} = marketplace(env);
  if (uncertain || (!market && command === 'update')) {
    steps.push(
      stop(
        'claude',
        `Cannot verify the source of the ${MARKETPLACE} marketplace.`,
      ),
    );
    return false;
  }
  if (!market || matchesSource) return true;
  steps.push(
    stop(
      'claude',
      `a marketplace named ${MARKETPLACE} is already added from another ` +
        `source (${describeSource(market)}). Remove it with ` +
        `\`claude plugin marketplace remove ${MARKETPLACE}\` (this also ` +
        'uninstalls its plugins), or pass the same --source',
    ),
  );
  return false;
}

/**
 * @param {Env} env
 * @param {string[]} args
 * @returns {RunStep}
 */
function claudeRun(env, args) {
  return {
    kind: 'run',
    harness: 'claude',
    cmd: 'claude',
    args,
    cwd: env.cwd,
    json: true,
  };
}
