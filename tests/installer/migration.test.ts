/** @fileoverview Install, upgrade and remove in isolated homes. */

import assert from 'node:assert/strict';
import childProcess, {spawnSync} from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import os, {tmpdir} from 'node:os';
import {join, resolve, toNamespacedPath} from 'node:path';
import {test, type TestContext} from 'node:test';
import {
  detect,
  parseArgs,
  planSteps,
  runSteps,
} from '../../installer/setup.mjs';
import {tempDir} from '../helpers.ts';
import {entry, qaRoot} from '../plugin.ts';
import {oldSkills} from './legacy.ts';

const repo = process.cwd();
const native = readFileSync(`${qaRoot}/SKILL.md`, 'utf8');
const skillLink = process.platform === 'win32' ? 'junction' : 'dir';

// Windows can allow skill junctions while denying file symlinks for agents.
// Probe the filesystem separately so installer failures always fail the test.
function unavailableLink(type: 'junction' | 'dir' | 'file') {
  if (process.platform !== 'win32') return false;
  const dir = mkdtempSync(join(tmpdir(), 'qa-link-'));
  try {
    const target = join(dir, 'target');
    if (type === 'file') writeFileSync(target, 'agent');
    else mkdirSync(target);
    symlinkSync(target, join(dir, 'link'), type);
    return false;
  } catch (error) {
    if (
      error instanceof Error &&
      'syscall' in error &&
      error.syscall === 'symlink' &&
      'code' in error &&
      ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code))
    )
      return `Windows cannot create ${type} links (${error.code})`;
    throw error;
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

const noSkills = unavailableLink(skillLink);
const noAgents = noSkills || unavailableLink('file');

function assertSkillLink(path: string, target: string) {
  assert.equal(toNamespacedPath(readlinkSync(path)), toNamespacedPath(target));
}

function isolatedEnv(home: string) {
  return {HOME: home, USERPROFILE: home, APPDATA: home, PATH: home};
}

function cursorHome(t: TestContext) {
  const home = tempDir('qaf-ownership-');
  const cursor = join(home, '.cursor');
  mkdirSync(cursor);
  const log: string[] = [];
  t.mock.method(console, 'log', (line: string) => log.push(line));
  t.mock.method(os, 'homedir', () => home);
  const spawn = t.mock.method(childProcess, 'spawnSync', () => ({
    status: 1,
    stdout: '',
    stderr: '',
  }));
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  assert.equal(spawnSync, spawn);
  return {cursor, file: join(cursor, 'mcp.json'), log, spawn};
}

for (const command of ['install', 'update', 'uninstall']) {
  test(`Cursor ${command} edits only the MCP entry seen at preflight`, t => {
    const {cursor, file, log} = cursorHome(t);
    const options = parseArgs([
      command,
      '--cursor',
      '--cursor-mode',
      'config',
      '--source',
      repo,
    ]);
    const server = {
      command: command === 'update' ? join(cursor, 'gone') : process.execPath,
      args: [resolve('src/mcp.ts')],
      env: {LANG: 'en'},
    };
    const previous = command === 'install' ? undefined : server;
    writeFileSync(
      file,
      JSON.stringify({mcpServers: {'qa-framework': previous}}),
    );
    const env = detect(options);
    const edits = planSteps(options, env).filter(
      step => step.kind === 'mcp-set' || step.kind === 'mcp-remove',
    );
    assert.equal(edits.length, 1);
    const other = {command: 'keep'};
    const config = (entry: unknown) =>
      JSON.stringify({keep: true, mcpServers: {other, 'qa-framework': entry}});
    for (const changed of [
      config({...server, args: ['foreign.ts']}),
      config({...server, env: {LANG: 'de'}}),
      config(null),
      ...(previous ? [config(undefined)] : []),
      '// preserve\n' + config(previous),
      '{"mcpServers":[]}',
      '{"mcpServers":',
    ]) {
      writeFileSync(file, changed);
      assert.equal(runSteps(edits, options, env), false, changed);
      assert.match(log.at(-1) ?? '', /changed since preflight/);
      assert.equal(readFileSync(file, 'utf8'), changed);
    }
    // Unrelated changes do not invalidate the edit and must survive it.
    writeFileSync(file, config(previous));
    assert.ok(runSteps(edits, options, env));
    const expected =
      command === 'uninstall'
        ? undefined
        : {
            ...previous,
            command: env.node,
            args: server.args,
          };
    assert.deepEqual(
      JSON.parse(readFileSync(file, 'utf8')),
      JSON.parse(config(expected)),
    );
  });
}

test(
  'Cursor keeps obsolete links if plugin verification fails after config succeeds',
  {skip: noSkills},
  t => {
    const {cursor, file, log, spawn} = cursorHome(t);
    const skills = join(cursor, 'skills');
    mkdirSync(skills);
    const old = join(skills, oldSkills[0]);
    const target = resolve('.cursor/skills', oldSkills[0]);
    symlinkSync(target, old, skillLink);
    symlinkSync(resolve(qaRoot), join(skills, 'qa'), skillLink);
    writeFileSync(
      file,
      JSON.stringify({
        mcpServers: {
          'qa-framework': {
            command: process.execPath,
            args: [resolve('src/mcp.ts')],
          },
        },
      }),
    );
    const options = parseArgs(['update', '--cursor', '--source', repo]);
    const env = detect(options);
    env.cursor.links = env.cursor.links.filter(
      link => link.path === join(skills, 'qa'),
    );
    // Model a plugin clone that disappears before verification. Skip the fetch.
    env.cursor.plugin = {...env.cursor.plugin, state: 'clone', origin: repo};
    const steps = planSteps(options, env).filter(step => step.kind !== 'run');
    assert.ok(steps.some(step => step.kind === 'unlink' && step.path === old));
    spawn.mock.restore();
    syncBuiltinESMExports();
    assert.equal(runSteps(steps, options, env), false);
    assert.match(log.join('\n'), /MCP server answers.*not this install/s);
    assertSkillLink(old, target);
  },
);

for (const failure of [
  'init',
  'exit',
  'worker',
  'nested-worker',
  'module',
  'nested',
  'reference',
]) {
  const preflight = ['module', 'nested', 'reference'].includes(failure);
  const skip = preflight ? noSkills : noAgents;
  test(`Cursor keeps old links on ${failure} failure`, {skip}, () => {
    const home = mkdtempSync(join(tmpdir(), 'qa-mcp-failure-'));
    try {
      const source = join(home, 'source');
      for (const path of [
        '.cursor',
        '.claude-plugin',
        '.cursor-plugin',
        'src',
        'fixtures',
        'package.json',
      ])
        cpSync(path, join(source, path), {recursive: true});
      const skills = join(home, '.cursor', 'skills');
      mkdirSync(skills, {recursive: true});
      for (const skill of oldSkills)
        symlinkSync(
          join(source, '.cursor', 'skills', skill),
          join(skills, skill),
          skillLink,
        );
      // The server can list tools and a guide even after an initialization
      // error, or it can fail as it exits. Neither permits link cleanup.
      const replies = [
        {
          id: 1,
          ...(failure === 'init'
            ? {error: {code: -32603, message: 'init failed'}}
            : {
                result: {
                  protocolVersion: '2025-06-18',
                  capabilities: {tools: {}},
                  serverInfo: {name: 'qa-framework', version: 'test'},
                },
              }),
        },
        {
          id: 2,
          result: {
            tools: [
              'bva',
              'ep',
              'pairwise',
              'qa_check',
              'qa_workflow',
              'qa_plan',
            ].map(name => ({name})),
          },
        },
        {id: 3, result: {content: [{type: 'text', text: 'qa_check'}]}},
      ]
        .map(response => JSON.stringify({jsonrpc: '2.0', ...response}))
        .join('\n');
      const server = join(source, 'src', 'mcp.ts');
      if (failure === 'module') rmSync(join(source, 'src', 'plan.ts'));
      else if (failure === 'nested')
        rmSync(join(source, 'src', 'qa', 'plan.ts'));
      else if (failure === 'reference')
        rmSync(join(source, '.cursor/skills/qa/references/plan.md'));
      else if (failure === 'worker' || failure === 'nested-worker')
        writeFileSync(
          join(source, 'src', failure === 'worker' ? '' : 'qa', 'plan.ts'),
          'throw new Error("worker fault");',
        );
      else
        writeFileSync(
          server,
          `process.stdin.resume();console.log(${JSON.stringify(replies)});process.exitCode=${failure === 'exit' ? 1 : 0}`,
        );
      const file = join(home, '.cursor', 'mcp.json');
      const original = JSON.stringify({
        mcpServers: {
          'qa-framework': {command: process.execPath, args: [server]},
        },
      });
      writeFileSync(file, original);
      const result = spawnSync(
        process.execPath,
        [entry, 'update', '--cursor', '--source', source, '--yes'],
        {
          env: isolatedEnv(home),
          encoding: 'utf8',
          timeout: 20000,
        },
      );
      assert.equal(result.status, 1, result.stdout + result.stderr);
      const log = result.stdout + result.stderr;
      if (failure === 'init') assert.match(log, /MCP error on request 1/);
      else if (failure === 'exit')
        assert.match(log, /MCP server exited with 1/);
      else if (failure === 'worker' || failure === 'nested-worker')
        assert.match(log, /qa_check response.*qa_plan response/);
      else {
        assert.match(log, /Incomplete QA installation/);
        assert.ok(!readdirSync(skills).includes('qa'));
      }
      assert.equal(readFileSync(file, 'utf8'), original);
      for (const skill of oldSkills)
        assertSkillLink(
          join(skills, skill),
          join(source, '.cursor', 'skills', skill),
        );
    } finally {
      rmSync(home, {recursive: true, force: true});
    }
  });
}
for (const kind of [
  'foreign-link',
  'directory',
  'incomplete',
  'clean',
  'installed',
]) {
  const skip = kind === 'clean' ? noAgents : noSkills;
  test(`Cursor migration and uninstall with ${kind} state`, {skip}, () => {
    const tempHome = mkdtempSync(join(tmpdir(), 'qa-migration-'));
    try {
      let installer = entry;
      if (kind === 'incomplete') {
        const copy = join(tempHome, 'incomplete');
        for (const name of [
          'installer',
          '.claude-plugin',
          '.cursor-plugin',
          'package.json',
          'src',
          'fixtures',
          '.cursor',
        ]) {
          cpSync(name, join(copy, name), {recursive: true});
        }
        writeFileSync(
          join(copy, '.cursor/skills/qa/SKILL.md'),
          'Incomplete entry',
        );
        installer = join(copy, 'installer', 'qa-framework.mjs');
      }
      const cursor = join(tempHome, '.cursor');
      const skills = join(cursor, 'skills');
      mkdirSync(skills, {recursive: true});
      const config = join(cursor, 'mcp.json');
      // An absent MCP entry distinguishes a preflight refusal from a late
      // failure after an incomplete installer has already edited the file.
      const original =
        kind === 'incomplete'
          ? '{"mcpServers":{}}'
          : JSON.stringify({
              mcpServers: {
                'qa-framework': {
                  command: process.execPath,
                  args: [resolve('src/mcp.ts')],
                },
              },
            });
      writeFileSync(config, original);
      const old = oldSkills.map(name => join(skills, name));
      for (const [i, path] of old.entries())
        symlinkSync(resolve('.cursor/skills', oldSkills[i]), path, skillLink);
      const qa = join(skills, 'qa');
      const foreign = join(tempHome, 'other', '.cursor', 'skills', 'qa');
      if (kind === 'foreign-link') symlinkSync(foreign, qa, skillLink);
      if (kind === 'installed') symlinkSync(resolve(qaRoot), qa, skillLink);
      if (kind === 'directory') {
        mkdirSync(qa);
        writeFileSync(join(qa, 'note'), 'preserve');
      }
      const setup = (command: string, status: number) => {
        const proc = spawnSync(
          process.execPath,
          [
            installer,
            command,
            '--source',
            repo,
            '--cursor',
            '--cursor-mode',
            'config',
            '--yes',
          ],
          {
            env: isolatedEnv(tempHome),
            encoding: 'utf8',
            timeout: 20000,
          },
        );
        assert.equal(proc.status, status, proc.stdout + proc.stderr);
        return proc.stdout + proc.stderr;
      };
      if (kind === 'clean') {
        assert.match(setup('update', 0), /MCP server answers/);
        assertSkillLink(qa, resolve(qaRoot));
        assert.equal(readFileSync(join(qa, 'SKILL.md'), 'utf8'), native);
        assert.ok(oldSkills.every(name => !readdirSync(skills).includes(name)));
        setup('install', 0);
      } else if (kind !== 'installed') {
        for (const command of ['install', 'update']) {
          const log = setup(command, 1);
          assert.match(
            log,
            kind === 'incomplete'
              ? /Incomplete QA installation/
              : /already exists/,
          );
          assert.equal(readFileSync(config, 'utf8'), original);
          if (kind === 'incomplete')
            assert.ok(!readdirSync(skills).includes('qa'));
          for (const [i, path] of old.entries())
            assertSkillLink(path, resolve('.cursor/skills', oldSkills[i]));
        }
      }
      setup('uninstall', 0);
      assert.ok(oldSkills.every(name => !readdirSync(skills).includes(name)));
      assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), {
        mcpServers: {},
      });
      if (kind === 'foreign-link') assertSkillLink(qa, foreign);
      if (kind === 'directory')
        assert.equal(readFileSync(join(qa, 'note'), 'utf8'), 'preserve');
      if (kind === 'clean' || kind === 'installed')
        assert.ok(!readdirSync(skills).includes('qa'));
    } finally {
      rmSync(tempHome, {recursive: true, force: true});
    }
  });
}
