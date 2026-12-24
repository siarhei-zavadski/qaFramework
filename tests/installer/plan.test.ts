/** @fileoverview Choose setup steps from detected state. */

import assert from 'node:assert/strict';
import childProcess, {execFileSync} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {test} from 'node:test';
import {readFileSync, writeFileSync} from 'node:fs';
import {
  detectClaude,
  detectClone,
  readMcpFile,
} from '../../installer/detect.mjs';
import {verifyResult} from '../../installer/verify.mjs';
import {tempDir} from '../helpers.ts';
import {join} from 'node:path';
import {
  choose,
  doctor,
  parseArgs,
  parseJsonc,
  parseResult,
  planSteps,
  pluginRoot,
  resolveSource,
  runSteps,
  type Env,
} from '../../installer/setup.mjs';
import {oldSkills} from './legacy.ts';

const repo = process.cwd();
const home = '/home/u/.cursor';
const pluginDir = `${home}/plugins/local/qa-framework`;
const copyDir = `${home}/qa-framework`;
const absent = (path: string) => ({
  path,
  state: 'absent' as const,
  origin: undefined,
  dirty: false,
});
type LinkState = Env['cursor']['links'][number]['state'];
const links = (root: string, state: LinkState = 'missing') => [
  {
    path: `${home}/skills/qa`,
    target: `${root}/.cursor/skills/qa`,
    state,
    otherRoot: state === 'other-root' ? '/old/qaFramework' : undefined,
  },
  {
    path: `${home}/agents/change-judge.md`,
    target: `${root}/.cursor/agents/change-judge.md`,
    state,
    otherRoot: state === 'other-root' ? '/old/qaFramework' : undefined,
  },
];
const cursorEnv = (root = repo): Env['cursor'] => ({
  home: true,
  cli: 'agent',
  cliVersion: '2026.10.22',
  localPlugins: false,
  plugin: absent(pluginDir),
  copy: absent(copyDir),
  root,
  mcpFile: `${home}/mcp.json`,
  mcpState: 'missing',
  mcpServer: undefined,
  mcpOtherRoot: undefined,
  mcpError: undefined,
  mcpComments: false,
  links: links(root),
  extraLinks: [],
  marketplaceCopies: [],
});
const fakeEnv = (over: Partial<Env> = {}): Env => ({
  root: repo,
  mode: 'checkout',
  hasManifests: true,
  source: repo,
  cloneUrl: repo,
  sourceDirty: false,
  git: true,
  tty: false,
  cwd: '/work/app',
  node: '/usr/bin/node',
  claude: {version: '2.1.317', marketplaces: [], plugins: []},
  cursor: cursorEnv(),
  ...over,
});
const withCursor = (over: Partial<Env['cursor']>) =>
  fakeEnv({cursor: {...cursorEnv(), ...over}});

const cached = tempDir('qaf-old-cursor-');
writeFileSync(
  join(cached, 'package.json'),
  JSON.stringify({name: 'qa-framework', version: '0.5.4', qaRuntimeLayout: 2}),
);
const stale = verifyResult(
  {kind: 'verify', harness: 'cursor', mode: 'config'},
  withCursor({root: cached}),
);
assert.equal(stale.ok, false);
assert.match(stale.message, /0\.5\.4.*refresh/i);
const userPlugin = {
  id: 'qa-framework@siarhei-zavadski',
  scope: 'user',
  enabled: true,
  installPath: '/cache/qa-framework',
  readFromFolder: undefined,
  projectPath: undefined,
};
const ourMarket = {name: 'siarhei-zavadski', source: 'directory', path: repo};
const withClaude = (
  plugins: Env['claude']['plugins'],
  marketplaces: Env['claude']['marketplaces'] = [ourMarket],
) => fakeEnv({claude: {version: '2.1.317', marketplaces, plugins}});
type Steps = ReturnType<typeof planSteps>;
const plan = (argv: string[], env: Env) => planSteps(parseArgs(argv), env);
const kinds = (steps: Steps) => steps.map(s => s.kind);
const runs = (steps: Steps) =>
  steps.flatMap(s => (s.kind === 'run' ? [[s.cmd, ...s.args].join(' ')] : []));
const edits = (steps: Steps) =>
  steps.flatMap(s => {
    if (s.kind === 'link') return [`link ${s.path} ${s.target}`];
    if (s.kind === 'unlink') return [`unlink ${s.path}`];
    if (s.kind === 'mcp-set')
      return [`mcp ${s.server.command} ${s.server.args}`];
    if (s.kind === 'mcp-remove' || s.kind === 'remove') return [s.kind];
    return [];
  });
const texts = (steps: Steps) =>
  steps.map(s => ('text' in s ? s.text : '')).join('\n');
const stops = (steps: Steps) => kinds(steps).filter(k => k === 'stop').length;

// Checkout, admin blocks local plugins: Claude installs in place, Cursor gets
// the user config pointing at the checkout.
const both = plan(['--claude', '--cursor'], fakeEnv());
assert.deepEqual(runs(both), [
  `claude plugin install qa-framework --marketplace ${repo} --scope user -y --json`,
]);
assert.deepEqual(edits(both), [
  `mcp /usr/bin/node ${join(repo, 'src', 'mcp.ts')}`,
  `link ${home}/skills/qa ${repo}/.cursor/skills/qa`,
  `link ${home}/agents/change-judge.md ${repo}/.cursor/agents/change-judge.md`,
]);
// Local plugins allowed: the plugin clone instead.
const allowed = withCursor({localPlugins: true});
assert.deepEqual(runs(plan(['--cursor'], allowed)), [
  `git clone --quiet ${repo} ${pluginDir}`,
]);
assert.deepEqual(edits(plan(['--cursor'], allowed)), []);
assert.match(
  texts(plan(['--cursor', '--cursor-mode', 'plugin'], fakeEnv())),
  /admin blocks local plugins/,
);
assert.match(
  texts(
    plan(
      ['--cursor'],
      withCursor({localPlugins: true, links: links(repo, 'ours')}),
    ),
  ),
  /still link qa-framework/,
);
// GitHub: Claude from owner/repo; Cursor config from a stable clone.
const github = fakeEnv({
  mode: 'package',
  source: 'siarhei-zavadski/qaFramework',
  cloneUrl: 'https://github.com/siarhei-zavadski/qaFramework.git',
  cursor: cursorEnv(copyDir),
});
const fromGithub = plan(['--claude', '--cursor'], github);
assert.deepEqual(runs(fromGithub), [
  'claude plugin install qa-framework --marketplace siarhei-zavadski/qaFramework --scope user -y --json',
  `git clone --quiet https://github.com/siarhei-zavadski/qaFramework.git ${copyDir}`,
]);
assert.equal(
  edits(fromGithub)[0],
  `mcp /usr/bin/node ${join(copyDir, 'src', 'mcp.ts')}`,
);
assert.deepEqual(
  runs(plan(['--claude', '--scope', 'project'], github)).map(r =>
    r.split(' ').slice(1, 4).join(' '),
  ),
  ['plugin marketplace add', 'plugin install qa-framework@siarhei-zavadski'],
);
// An insteadOf rewrite turns the clone's origin into ssh://: still ours.
const sshCopy = {
  ...absent(copyDir),
  state: 'clone' as const,
  origin: 'ssh://git@github.com/siarhei-zavadski/qaFramework.git',
};
assert.equal(
  stops(
    plan(['--cursor'], {
      ...github,
      cursor: {...cursorEnv(copyDir), copy: sshCopy},
    }),
  ),
  0,
);
assert.equal(stops(plan(['--claude'], {...github, hasManifests: false})), 1);
assert.equal(stops(plan(['--cursor'], {...github, hasManifests: false})), 1);
assert.equal(stops(plan(['--claude', '--scope', 'project'], fakeEnv())), 1);
const foreign = withClaude(
  [],
  [{name: 'siarhei-zavadski', source: 'github', repo: 'x/y'}],
);
assert.deepEqual(kinds(plan(['--claude'], foreign)), ['stop']);
const wrongSource = withClaude([userPlugin], foreign.claude.marketplaces);
assert.deepEqual(kinds(plan(['update', '--claude'], wrongSource)), ['stop']);
assert.deepEqual(
  kinds(plan(['update', '--claude'], withClaude([userPlugin], []))),
  ['stop'],
);
assert.equal(
  stops(
    plan(
      ['--claude'],
      fakeEnv({claude: {version: '2.1.200', marketplaces: [], plugins: []}}),
    ),
  ),
  1,
);

// Claude: installed is a no-op, disabled gets enabled, uninstall cleans up.
const installed = withClaude([userPlugin]);
assert.deepEqual(runs(plan(['--claude'], installed)), []);
assert.deepEqual(
  runs(plan(['--claude'], withClaude([{...userPlugin, enabled: false}]))),
  ['claude plugin enable qa-framework@siarhei-zavadski --scope user --json'],
);
assert.deepEqual(runs(plan(['uninstall', '--claude'], installed)), [
  'claude plugin uninstall qa-framework@siarhei-zavadski --scope user --json',
  'claude plugin marketplace remove siarhei-zavadski --json',
]);
// Plugin already gone, marketplace left over: still removed.
assert.deepEqual(runs(plan(['uninstall', '--claude'], withClaude([]))), [
  'claude plugin marketplace remove siarhei-zavadski --json',
]);
// Someone else's marketplace of that name is never removed.
const uninstallUser =
  'claude plugin uninstall qa-framework@siarhei-zavadski --scope user --json';
assert.deepEqual(runs(plan(['uninstall', '--claude'], wrongSource)), [
  uninstallUser,
]);
assert.deepEqual(kinds(plan(['uninstall', '--claude'], fakeEnv())), ['skip']);

// Use the detector as well as the planner, without launching a host.
function inventory(
  plugins: string,
  ok = true,
  markets = JSON.stringify([ourMarket]),
) {
  const claude = detectClaude((cmd, args) => {
    assert.equal(cmd, 'claude');
    const success = args[1] !== 'list' || ok;
    let stdout = plugins;
    if (args[0] === '--version') stdout = '2.1.317';
    if (args[1] === 'marketplace') stdout = markets;
    return {ok: success, status: success ? 0 : 1, stdout, stderr: ''};
  });
  return fakeEnv({claude});
}
const cleanup = (env: Env) => plan(['uninstall', '--claude'], env);
for (const unavailable of [
  inventory('[]', false),
  inventory(''),
  inventory('{'),
  inventory('{}'),
  inventory('[null]'),
  inventory('[{}]'),
  inventory(JSON.stringify([{...userPlugin, id: 'missing-marketplace'}])),
  inventory(JSON.stringify([{...userPlugin, enabled: 'false'}])),
  inventory(JSON.stringify([{...userPlugin, projectPath: 3}])),
]) {
  const steps = cleanup(unavailable);
  assert.deepEqual(runs(steps), []);
  assert.match(texts(steps), /marketplace kept/i);
  assert.deepEqual(kinds(plan(['update', '--claude'], unavailable)), ['stop']);
}
const userList = JSON.stringify([userPlugin]);
for (const unknownMarket of [
  inventory(userList, true, 'not json'),
  withClaude([userPlugin], [ourMarket, ...foreign.claude.marketplaces]),
  withClaude(
    [userPlugin],
    [{...foreign.claude.marketplaces[0], installLocation: repo}],
  ),
]) {
  assert.deepEqual(runs(cleanup(unknownMarket)), [uninstallUser]);
  for (const command of ['install', 'update']) {
    assert.deepEqual(kinds(plan([command, '--claude'], unknownMarket)), [
      'stop',
    ]);
  }
}
assert.deepEqual(runs(cleanup(inventory(JSON.stringify([userPlugin, null])))), [
  uninstallUser,
]);
const another = {...userPlugin, enabled: false, id: 'other@siarhei-zavadski'};
assert.deepEqual(runs(cleanup(inventory(JSON.stringify([another])))), []);
assert.deepEqual(
  runs(cleanup(inventory(JSON.stringify([userPlugin, another])))),
  [uninstallUser],
);
for (const remaining of [
  [],
  [{...another, id: 'other@siarhei-zavadski-extra'}],
]) {
  assert.deepEqual(runs(cleanup(inventory(JSON.stringify(remaining)))), [
    'claude plugin marketplace remove siarhei-zavadski --json',
  ]);
}
test('marketplace cleanup checks the live source and dependents after confirmation', t => {
  const env = inventory('[]');
  const steps = cleanup(env);
  const options = parseArgs(['uninstall', '--claude']);
  let calls = 0;
  let removals = 0;
  let plugins = '[]';
  let markets = JSON.stringify([ourMarket]);
  t.mock.method(childProcess, 'spawnSync', (cmd: string, args: string[]) => {
    calls++;
    assert.equal(cmd, 'claude');
    const ok = (stdout: string) => ({status: 0, stdout, stderr: ''});
    if (args[0] === '--version') return ok('2.1.317');
    if (args[1] === 'list') return ok(plugins);
    if (args[2] === 'list') return ok(markets);
    assert.deepEqual(args, [
      'plugin',
      'marketplace',
      'remove',
      'siarhei-zavadski',
      '--json',
    ]);
    removals++;
    return ok(
      JSON.stringify({command: 'remove', outcome: 'ok', message: 'removed'}),
    );
  });
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  assert.ok(runSteps(steps, {...options, dryRun: true}, env));
  assert.equal(calls, 0);
  for (plugins of [
    JSON.stringify([another]),
    JSON.stringify([userPlugin]),
    '{',
  ]) {
    assert.equal(runSteps(steps, options, env), false);
  }
  plugins = '[]';
  markets = JSON.stringify(foreign.claude.marketplaces);
  assert.equal(runSteps(steps, options, env), false);
  assert.equal(removals, 0);
  markets = JSON.stringify([ourMarket]);
  assert.ok(runSteps(steps, options, env));
  assert.equal(removals, 1);
});

// Another project's local install: update and uninstall leave it alone.
const elsewhere = {
  ...userPlugin,
  scope: 'local',
  installPath: '/cache/qa-framework',
  projectPath: '/work/other',
};
const localPlugin = {...elsewhere, projectPath: '/work/app'};
for (const other of [elsewhere, userPlugin, {...another, scope: 'project'}]) {
  const scoped = withClaude([localPlugin, other]);
  assert.deepEqual(
    runs(plan(['uninstall', '--claude', '--scope', 'local'], scoped)),
    [
      'claude plugin uninstall qa-framework@siarhei-zavadski --scope local --json',
    ],
  );
}
const copiedUser = {...userPlugin};
assert.deepEqual(
  runs(plan(['update', '--claude'], withClaude([elsewhere, copiedUser]))),
  [
    'claude plugin marketplace update siarhei-zavadski --json',
    'claude plugin update qa-framework@siarhei-zavadski --scope user --json',
  ],
);
assert.deepEqual(
  runs(plan(['uninstall', '--claude'], withClaude([elsewhere, copiedUser]))),
  ['claude plugin uninstall qa-framework@siarhei-zavadski --scope user --json'],
);
const inPlace = {...userPlugin, readFromFolder: repo};
assert.equal(pluginRoot(inPlace), repo);
assert.deepEqual(runs(plan(['update', '--claude'], withClaude([inPlace]))), []);

// Cursor config in place: install skips, uninstall removes only ours.
const ourServer = {
  command: '/opt/node',
  args: [`${join(repo, 'src', 'mcp.ts')}`],
};
const configured = withCursor({
  mcpState: 'ours',
  mcpServer: ourServer,
  links: links(repo, 'ours'),
});
assert.deepEqual(edits(plan(['--cursor'], configured)), []);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], configured)), [
  'mcp-remove',
  `unlink ${home}/skills/qa`,
  `unlink ${home}/agents/change-judge.md`,
]);
// A Node upgrade left a dead command: install and update rewrite it.
const staleHome = tempDir('qaf-stale-node-');
const mcpFile = join(staleHome, 'mcp.json');
const previous = {
  ...ourServer,
  command: join(staleHome, 'gone', 'node'),
  env: {LANG: 'be_BY.UTF-8'},
  disabled: true,
};
const other = {command: 'other'};
writeFileSync(
  mcpFile,
  JSON.stringify({mcpServers: {'qa-framework': previous, other}}),
);
const staleNode = withCursor({
  mcpFile,
  ...readMcpFile(mcpFile, repo, '/usr/bin/node'),
  links: links(repo, 'ours'),
});
assert.equal(staleNode.cursor.mcpState, 'stale-node');
assert.deepEqual(edits(plan(['--cursor'], staleNode)), [
  `mcp /usr/bin/node ${join(repo, 'src', 'mcp.ts')}`,
]);
const update = parseArgs(['update', '--cursor']);
const updateSteps = planSteps(update, staleNode);
assert.deepEqual(edits(updateSteps), [
  `mcp /usr/bin/node ${join(repo, 'src', 'mcp.ts')}`,
]);
const repair = updateSteps.filter(s => s.kind === 'mcp-set');
assert.ok(runSteps(repair, update, staleNode));
assert.deepEqual(parseJsonc(readFileSync(mcpFile, 'utf8')).value, {
  mcpServers: {'qa-framework': {...previous, command: staleNode.node}, other},
});
// The checkout moved: dangling entries are replaced, then removed on uninstall.
const moved = withCursor({
  mcpState: 'dangling',
  mcpServer: {command: '/opt/node', args: ['/old/qaFramework/src/mcp.ts']},
  links: links(repo, 'dangling'),
});
assert.deepEqual(edits(plan(['--cursor'], moved)), [
  `mcp /usr/bin/node ${join(repo, 'src', 'mcp.ts')}`,
  `unlink ${home}/skills/qa`,
  `link ${home}/skills/qa ${repo}/.cursor/skills/qa`,
  `unlink ${home}/agents/change-judge.md`,
  `link ${home}/agents/change-judge.md ${repo}/.cursor/agents/change-judge.md`,
]);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], moved)), [
  'mcp-remove',
  `unlink ${home}/skills/qa`,
  `unlink ${home}/agents/change-judge.md`,
]);
// Installed from another live checkout: install stops naming its --source.
const otherRoot = withCursor({
  mcpState: 'other-root',
  mcpServer: {command: '/opt/node', args: ['/old/qaFramework/src/mcp.ts']},
  mcpOtherRoot: '/old/qaFramework',
  links: links(repo, 'other-root'),
});
assert.equal(stops(plan(['--cursor'], otherRoot)), 1);
assert.match(
  texts(plan(['--cursor'], otherRoot)),
  /--source \/old\/qaFramework/,
);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], otherRoot)), []);
assert.match(
  texts(plan(['uninstall', '--cursor'], otherRoot)),
  /--source \/old\/qaFramework/,
);
// Doctor warns once about the other install instead of failing on its links.
const doctorLines: string[] = [];
const log = console.log;
console.log = (line: string) => doctorLines.push(line);
const otherRootOk = doctor(parseArgs(['doctor', '--cursor']), {
  ...otherRoot,
  cursor: {...otherRoot.cursor, cli: undefined},
});
console.log = log;
assert.ok(otherRootOk, doctorLines.join('\n'));
assert.equal(doctorLines.filter(line => line.includes('--source')).length, 1);
const upgrading = withCursor({
  mcpState: 'ours',
  mcpServer: ourServer,
  links: [links(repo)[0], links(repo, 'ours')[1]],
  extraLinks: oldSkills.map(name => ({
    path: `${home}/skills/${name}`,
    target: `${repo}/.cursor/skills/${name}`,
    state: 'ours',
    otherRoot: undefined,
  })),
});
assert.deepEqual(edits(plan(['update', '--cursor'], upgrading)), [
  `link ${home}/skills/qa ${repo}/.cursor/skills/qa`,
  ...oldSkills.map(name => `unlink ${home}/skills/${name}`),
]);
assert.ok(
  stops(
    plan(['install', '--cursor'], withCursor({links: links(repo, 'foreign')})),
  ) > 0,
);
// Update adds links for new skills and drops links for removed ones.
const grown = withCursor({
  mcpState: 'ours',
  mcpServer: ourServer,
  links: [
    ...links(repo, 'ours'),
    {
      ...links(repo)[0]!,
      path: `${home}/skills/new`,
      target: `${repo}/.cursor/skills/new`,
    },
  ],
  extraLinks: [
    {
      path: `${home}/skills/renamed`,
      target: `${home}/skills/renamed`,
      state: 'dangling',
      otherRoot: undefined,
    },
  ],
});
assert.deepEqual(edits(plan(['update', '--cursor'], grown)), [
  `link ${home}/skills/new ${repo}/.cursor/skills/new`,
  `unlink ${home}/skills/renamed`,
]);
assert.ok(
  edits(plan(['uninstall', '--cursor'], grown)).includes(
    `unlink ${home}/skills/renamed`,
  ),
);
// An ignored draft must survive even if origin starts tracking its path.
const origin = tempDir('qaf origin ');
const local = tempDir('qaf plugin ');
function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {cwd, encoding: 'utf8'}).trim();
}
git(origin, 'init', '-q', '-b', 'main');
git(origin, 'config', 'user.name', 'Test');
git(origin, 'config', 'user.email', 'test@example.invalid');
git(origin, 'config', 'commit.gpgSign', 'false');
writeFileSync(join(origin, '.gitignore'), 'draft.json\n');
git(origin, 'add', '.gitignore');
git(origin, 'commit', '-m', 'base');
git(origin, 'clone', '-q', origin, local);
const ignored = join(local, 'draft.json');
writeFileSync(ignored, 'local');
function updateClone() {
  const plugin = detectClone(local, true, 'update');
  const env = fakeEnv({
    source: origin,
    cloneUrl: origin,
    cursor: {...cursorEnv(origin), plugin},
  });
  const commands = planSteps(update, env).filter(s => s.kind === 'run');
  assert.ok(commands.length);
  return runSteps(commands, update, env);
}
git(origin, 'commit', '--allow-empty', '-m', 'unrelated update');
assert.equal(updateClone(), true);
const safeHead = git(origin, 'rev-parse', 'HEAD');
assert.equal(git(local, 'rev-parse', 'HEAD'), safeHead);
writeFileSync(join(origin, 'draft.json'), 'upstream');
git(origin, 'add', '-f', 'draft.json');
git(origin, 'commit', '-m', 'track draft');
assert.equal(updateClone(), false);
assert.equal(readFileSync(ignored, 'utf8'), 'local');
assert.equal(git(local, 'rev-parse', 'HEAD'), safeHead);

// A foreign clone no longer blocks updating ours.
const foreignPlugin = {
  ...absent(pluginDir),
  state: 'clone' as const,
  origin: '/elsewhere/qaFramework',
};
const oursCopy = {
  ...absent(copyDir),
  state: 'clone' as const,
  origin: 'https://github.com/siarhei-zavadski/qaFramework.git',
};
const mixed = {
  ...github,
  cursor: {
    ...cursorEnv(copyDir),
    plugin: foreignPlugin,
    copy: oursCopy,
    links: links(copyDir, 'ours'),
  },
};
const mixedUpdate = planSteps(update, mixed);
assert.equal(stops(mixedUpdate), 0);
assert.deepEqual(runs(mixedUpdate), [
  'git fetch --quiet origin',
  'git merge --ff-only --quiet --no-overwrite-ignore @{upstream}',
]);
assert.deepEqual(edits(mixedUpdate), [
  `mcp /usr/bin/node ${join(copyDir, 'src', 'mcp.ts')}`,
]);
assert.ok(mixedUpdate.some(s => s.kind === 'verify' && s.mode === 'config'));

// A clone alone is not consent to reconnect a removed config.
const disconnected = {...cursorEnv(copyDir), copy: oursCopy};
const conflict = {
  ...disconnected,
  links: [links(copyDir, 'foreign')[0], links(copyDir)[1]],
};
for (const cursor of [disconnected, conflict]) {
  const skipped = planSteps(update, {...github, cursor});
  assert.deepEqual(kinds(skipped), ['skip', 'note']);
  assert.match(texts(skipped), /no managed links or MCP entry/);
}
const blocked = planSteps(update, {
  ...github,
  cursor: {...conflict, mcpState: 'ours'},
});
assert.deepEqual(kinds(blocked), ['stop']);
assert.match(texts(blocked), /skills\/qa already exists/);

// An independent plugin still updates when the config clone is disconnected.
const pluginOnly = planSteps(update, {
  ...github,
  cursor: {...conflict, plugin: {...oursCopy, path: pluginDir}},
});
assert.deepEqual(
  pluginOnly.filter(s => s.kind === 'run').map(s => s.cwd),
  [pluginDir, pluginDir],
);
assert.deepEqual(edits(pluginOnly), []);
assert.deepEqual(
  pluginOnly.filter(s => s.kind === 'verify').map(s => s.mode),
  ['plugin'],
);
const wrongCopy = {
  ...github,
  cursor: {
    ...cursorEnv(copyDir),
    copy: {...foreignPlugin, path: copyDir},
    links: links(copyDir, 'ours'),
  },
};
assert.equal(stops(plan(['update', '--cursor'], wrongCopy)), 1);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], wrongCopy)), []);
const otherServer = withCursor({
  mcpState: 'foreign',
  mcpServer: {command: 'node', args: ['/x/mcp.ts']},
});
assert.equal(stops(plan(['--cursor'], otherServer)), 1);
assert.deepEqual(edits(plan(['uninstall', '--cursor'], otherServer)), []);
assert.equal(stops(plan(['--cursor'], withCursor({mcpComments: true}))), 1);
assert.equal(
  stops(plan(['--cursor'], withCursor({mcpState: 'invalid', mcpError: 'x'}))),
  1,
);
// An unreadable mcp.json doesn't block removing the links.
assert.deepEqual(
  edits(
    plan(
      ['uninstall', '--cursor'],
      withCursor({mcpState: 'invalid', links: links(repo, 'ours')}),
    ),
  ),
  [`unlink ${home}/skills/qa`, `unlink ${home}/agents/change-judge.md`],
);
assert.equal(
  stops(plan(['--cursor'], withCursor({links: links(repo, 'foreign')}))),
  1,
);
assert.deepEqual(kinds(plan(['uninstall', '--cursor'], fakeEnv())), ['skip']);
// A plugin clone: unpublished work is refused, clean is removed.
const clone = {...absent(pluginDir), state: 'clone' as const, origin: repo};
assert.equal(
  stops(
    plan(
      ['uninstall', '--cursor'],
      withCursor({plugin: {...clone, dirty: true}}),
    ),
  ),
  1,
);
assert.deepEqual(
  edits(plan(['uninstall', '--cursor'], withCursor({plugin: clone}))),
  ['remove'],
);
// A clone can be replaced while the installer waits for confirmation.
const replaced = tempDir('qaf-replaced-');
const before = withCursor({plugin: {...clone, path: replaced}});
const uninstall = parseArgs(['uninstall', '--cursor']);
const removal = planSteps(uninstall, before);
const draft = join(replaced, 'notes.txt');
writeFileSync(draft, 'keep');
assert.equal(runSteps(removal, uninstall, before), false);
assert.equal(readFileSync(draft, 'utf8'), 'keep');

assert.deepEqual(
  parseJsonc('{"a": "x,}//", // note\n "b": [1, 2,], /* c */}'),
  {value: {a: 'x,}//', b: [1, 2]}, comments: true, error: undefined},
);
assert.deepEqual(parseJsonc('﻿{"a": 1,\n}').value, {a: 1});
assert.deepEqual(parseJsonc('  \n').value, {});
assert.match(String(parseJsonc('{"a": 1}}').error), /position 8/);
await assert.rejects(
  choose(parseArgs([]), fakeEnv()),
  /pass --claude, --cursor/,
);
assert.equal(parseResult('').ok, false);
assert.equal(parseResult('warning\nnot json').ok, false);
assert.deepEqual(
  parseResult('x\n{"command":"install","outcome":"ok","message":"Installed"}'),
  {ok: true, message: 'Installed'},
);
assert.equal(
  parseResult('{"command":"install","outcome":"failed","message":"m"}').ok,
  false,
);
assert.throws(() => parseArgs(['--scope', 'team']), /--scope must be one of/);
assert.throws(() => parseArgs(['--nope']), /unknown argument --nope/);
// --source: owner/repo is always GitHub, paths can be absolute, dot or home relative, and
// option-like values are refused.
assert.deepEqual(resolveSource(repo, 'checkout', repo, {}), {
  source: repo,
  cloneUrl: repo,
});
assert.deepEqual(resolveSource(repo, 'checkout', 'src/x', {}), {
  source: 'src/x',
  cloneUrl: 'https://github.com/src/x.git',
});
assert.equal(
  resolveSource(repo, 'checkout', 'github:a/b', {}).cloneUrl,
  'https://github.com/a/b.git',
);
assert.equal(
  resolveSource(repo, 'checkout', './src', {}).source,
  join(repo, 'src'),
);
assert.throws(
  () => resolveSource(repo, 'checkout', './missing', {}),
  /no such/,
);
assert.throws(
  () => resolveSource(repo, 'checkout', '--upload-pack=x', {}),
  /unsafe/,
);
assert.throws(
  () => resolveSource(repo, 'checkout', 'ext::sh', {}),
  /use a path/,
);
assert.match(
  texts(plan(['--cursor'], fakeEnv())),
  /whatever it has checked out is live/,
);
