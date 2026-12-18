/** @fileoverview Exercise CLI-only setup with isolated host profiles. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {test, type TestContext} from 'node:test';

const bin = resolve(import.meta.dirname, '../../installer/qa-framework.mjs');

function sandbox(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'qa native '));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const env = {
    ...process.env,
    HOME: dir,
    USERPROFILE: dir,
    APPDATA: dir,
    CLAUDE_CONFIG_DIR: join(dir, '.claude'),
  };
  function run(...args: string[]) {
    return spawnSync(process.execPath, [bin, ...args], {
      env,
      cwd: dir,
      encoding: 'utf8',
      timeout: 30000,
    });
  }
  function ok(...args: string[]) {
    const child = run(...args);
    assert.equal(child.status, 0, child.stderr || String(child.error));
    return child.stdout;
  }
  return {dir, ok, run, env};
}

for (const hosts of [['claude'], ['cursor'], ['claude', 'cursor']]) {
  test('CLI-only lifecycle: ' + hosts.join(', '), t => {
    const {dir, ok, run} = sandbox(t);
    const flags = hosts.map(host => '--' + host);
    ok('install', '--cli-only', ...flags, '--dry-run');
    assert.deepEqual(readdirSync(dir), []);
    ok('install', '--cli-only', ...flags);
    const first = join(dir, '.' + hosts[0], 'qa-framework-cli/install.json');
    const before = statSync(first).mtimeMs;
    assert.match(ok('install', ...flags), /Already current/);
    assert.match(ok('update', ...flags), /Already current/);
    assert.equal(statSync(first).mtimeMs, before);
    mkdirSync(join(dir, 'src'));
    writeFileSync(
      join(dir, 'src/workflow.ts'),
      "throw Error('target script executed')",
    );
    const report = ok('doctor', ...flags);
    assert.match(report, /sha256=[a-f0-9]{64}/);
    assert.equal(report.match(/CLI verified/g)?.length, hosts.length);
    assert.doesNotMatch(report, /MCP server answers/);
    for (const host of hosts) {
      const root = join(dir, '.' + host);
      assert.equal(readdirSync(join(root, 'agents')).length, 3);
      assert.deepEqual(readdirSync(join(root, 'skills')), ['qa']);
      assert.equal(existsSync(join(root, 'mcp.json')), false);
      for (const agent of readdirSync(join(root, 'agents')))
        assert.ok(
          readFileSync(join(root, 'agents', agent), 'utf8').includes(
            '../qa-framework-cli/src/workflow.ts',
          ),
        );
      const entry = join(root, 'skills/qa/SKILL.md');
      const body = readFileSync(entry, 'utf8')
        .split('# QA from a single request')
        .at(-1)!;
      assert.ok(('# QA from a single request' + body).trim().length <= 3303);
      assert.match(
        readFileSync(entry, 'utf8'),
        /qa-framework-cli\/src\/workflow.ts/,
      );
      const cli = resolve(
        root,
        'skills/qa',
        '../../qa-framework-cli/src/workflow.ts',
      );
      const result = spawnSync(process.execPath, [cli, 'knowledge', 'stats'], {
        cwd: dir,
        encoding: 'utf8',
        env: {...process.env, PATH: ''},
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).inventory.count, 16);
      writeFileSync(join(root, 'agents/keep.md'), 'mine');
    }
    assert.equal(run('doctor', '--smoke', ...flags).status, 1);
    ok('uninstall', '--yes', ...flags, '--dry-run');
    assert.ok(existsSync(first));
    ok('uninstall', '--yes', ...flags);
    for (const host of hosts) {
      const root = join(dir, '.' + host);
      assert.deepEqual(readdirSync(join(root, 'agents')), ['keep.md']);
      assert.ok(!existsSync(join(root, 'skills/qa')));
      assert.ok(!existsSync(join(root, 'qa-framework-cli')));
    }
  });
}

test('update removes only intact retired files from a 0.6.0 installation', t => {
  const {dir, ok, run} = sandbox(t);
  ok('install', '--cli-only', '--cursor');
  const root = join(dir, '.cursor');
  const marker = join(root, 'qa-framework-cli/install.json');
  const saved = JSON.parse(readFileSync(marker, 'utf8'));
  const name = 'skills/qa/references/brief.md';
  const retired = [name, 'qa-framework-cli/.cursor/' + name];
  const content = 'old guide';
  saved.version = '0.6.0';
  const review = 'qa-framework-cli/src/qa/review.ts';
  for (const added of [review, 'qa-framework-cli/src/qa/dependencies.ts']) {
    rmSync(join(root, added));
    delete saved.hashes[added];
  }
  for (const file of retired) {
    writeFileSync(join(root, file), content);
    saved.hashes[file] = createHash('sha256').update(content).digest('hex');
  }
  writeFileSync(marker, JSON.stringify(saved));
  writeFileSync(join(root, name), 'user edit');
  assert.equal(run('update', '--cursor').status, 1);
  assert.equal(readFileSync(join(root, name), 'utf8'), 'user edit');
  writeFileSync(join(root, name), content);
  ok('update', '--cursor');
  const updated = JSON.parse(readFileSync(marker, 'utf8'));
  assert.ok(existsSync(join(root, review)));
  for (const file of retired) {
    assert.ok(!existsSync(join(root, file)));
    assert.ok(!Object.hasOwn(updated.hashes, file));
  }
  ok('doctor', '--cursor');
});

test('reinstall after uninstall preserves unmanaged runtime files', t => {
  const {dir, ok, run} = sandbox(t);
  const root = join(dir, '.cursor', 'qa-framework-cli');
  ok('install', '--cli-only', '--cursor');
  writeFileSync(join(root, 'mine.txt'), 'keep');
  ok('uninstall', '--yes', '--cursor');
  const retry = run('install', '--cli-only', '--cursor');
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /Move.*aside/);
  assert.deepEqual(readdirSync(root), ['mine.txt']);
  const backup = join(dir, 'saved');
  renameSync(root, backup);
  ok('install', '--cli-only', '--cursor');
  ok('doctor', '--cursor');
  assert.equal(readFileSync(join(backup, 'mine.txt'), 'utf8'), 'keep');
});

test('reject conflicts on either host before writing any file', t => {
  const {dir, run} = sandbox(t);
  const root = join(dir, '.cursor');
  mkdirSync(root);
  const file = join(root, 'mcp.json');
  const data = '{"mcpServers":{"qa-framework":{"command":"node","args":[]}}}';
  writeFileSync(file, data);
  const result = run('install', '--cli-only', '--claude', '--cursor');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing Cursor/);
  assert.equal(readFileSync(file, 'utf8'), data);
  assert.ok(!existsSync(join(dir, '.claude')));
  writeFileSync(file, '{"mcpServers":{}}');
  mkdirSync(join(root, 'agents'));
  writeFileSync(join(root, 'agents/change-judge.md'), 'mine');
  assert.equal(run('install', '--cli-only', '--cursor').status, 1);
  assert.equal(
    readFileSync(join(root, 'agents/change-judge.md'), 'utf8'),
    'mine',
  );
});

test('fail closed on modified files or a missing receipt', t => {
  const {dir, ok, run} = sandbox(t);
  ok('install', '--cli-only', '--cursor');
  const entry = join(dir, '.cursor/skills/qa/SKILL.md');
  writeFileSync(entry, 'edited');
  for (const command of ['update', 'doctor', 'uninstall']) {
    assert.equal(run(command, '--yes', '--cursor').status, 1);
    assert.equal(readFileSync(entry, 'utf8'), 'edited');
  }
  rmSync(join(dir, '.cursor/qa-framework-cli/install.json'));
  assert.equal(run('update', '--cursor').status, 1);
  assert.ok(!existsSync(join(dir, '.cursor/mcp.json')));
});

test('failed verification rolls back install and update, then allows a retry', t => {
  const {dir, env} = sandbox(t);
  const pkg = join(dir, 'package');
  const root = resolve(import.meta.dirname, '../..');
  for (const name of [
    'installer',
    'src',
    '.cursor',
    'fixtures',
    'package.json',
  ])
    cpSync(join(root, name), join(pkg, name), {recursive: true});
  const setup = (command: string) =>
    spawnSync(
      process.execPath,
      [
        join(pkg, 'installer/qa-framework.mjs'),
        command,
        '--cli-only',
        '--claude',
      ],
      {cwd: dir, env, encoding: 'utf8', timeout: 30000},
    );
  const entry = join(pkg, 'src/workflow.ts');
  const original = readFileSync(entry);
  const installed = join(dir, '.claude/qa-framework-cli');
  writeFileSync(entry, 'throw new Error("test");');
  assert.match(setup('install').stderr, /verification failed/);
  assert.ok(!existsSync(installed));
  assert.ok(!existsSync(join(dir, '.claude/skills/qa')));
  writeFileSync(entry, original);
  const retry = setup('install');
  assert.equal(retry.status, 0, retry.stderr);
  const marker = readFileSync(join(installed, 'install.json'));
  writeFileSync(entry, 'throw new Error("test");');
  assert.match(setup('update').stderr, /verification failed/);
  assert.deepEqual(readFileSync(join(installed, 'src/workflow.ts')), original);
  assert.deepEqual(readFileSync(join(installed, 'install.json')), marker);
  writeFileSync(entry, Buffer.concat([original, Buffer.from('\n')]));
  assert.equal(setup('update').status, 0);
  assert.deepEqual(
    readFileSync(join(installed, 'src/workflow.ts')),
    readFileSync(entry),
  );
});

test('reject an untrusted package before installing QA files', t => {
  const {dir, env} = sandbox(t);
  const pkg = join(dir, 'package');
  const root = resolve(import.meta.dirname, '../..');
  cpSync(join(root, 'installer'), join(pkg, 'installer'), {recursive: true});
  writeFileSync(
    join(pkg, 'package.json'),
    JSON.stringify({
      name: 'qa-framework',
      repository: 'github:other/repo',
      version: '1.0.0',
    }),
  );
  const result = spawnSync(
    process.execPath,
    [
      join(pkg, 'installer/qa-framework.mjs'),
      'install',
      '--cli-only',
      '--claude',
    ],
    {env, cwd: dir, encoding: 'utf8'},
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /pass --yes/);
  assert.ok(!existsSync(join(dir, '.claude')));
});
