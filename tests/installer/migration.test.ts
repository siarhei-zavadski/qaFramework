/** @fileoverview Install, upgrade and remove in isolated homes. */

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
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
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {entry, qaRoot} from '../plugin.ts';
import {oldSkills} from './legacy.ts';

const repo = process.cwd();
const native = readFileSync(`${qaRoot}/SKILL.md`, 'utf8');
// Exercise detection, migration, MCP handshake and cleanup in an isolated HOME.
if (process.platform !== 'win32') {
  for (const failure of [
    'init',
    'exit',
    'worker',
    'nested-worker',
    'module',
    'nested',
    'reference',
  ]) {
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
          env: {HOME: home, USERPROFILE: home, PATH: home},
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
        assert.equal(
          readlinkSync(join(skills, skill)),
          join(source, '.cursor', 'skills', skill),
        );
    } finally {
      rmSync(home, {recursive: true, force: true});
    }
  }
  for (const kind of ['foreign-link', 'directory', 'incomplete', 'clean']) {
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
        symlinkSync(resolve('.cursor/skills', oldSkills[i]), path);
      const qa = join(skills, 'qa');
      const foreign = join(tempHome, 'other', '.cursor', 'skills', 'qa');
      if (kind === 'foreign-link') symlinkSync(foreign, qa);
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
            env: {HOME: tempHome, USERPROFILE: tempHome, PATH: tempHome},
            encoding: 'utf8',
            timeout: 20000,
          },
        );
        assert.equal(proc.status, status, proc.stdout + proc.stderr);
      };
      if (kind === 'clean') {
        setup('update', 0);
        assert.equal(readFileSync(join(qa, 'SKILL.md'), 'utf8'), native);
        assert.ok(oldSkills.every(name => !readdirSync(skills).includes(name)));
        setup('install', 0);
      } else {
        for (const command of ['install', 'update']) {
          setup(command, 1);
          assert.equal(readFileSync(config, 'utf8'), original);
          if (kind === 'incomplete')
            assert.ok(!readdirSync(skills).includes('qa'));
          for (const [i, path] of old.entries())
            assert.equal(
              readlinkSync(path),
              resolve('.cursor/skills', oldSkills[i]),
            );
        }
      }
      setup('uninstall', 0);
      if (kind === 'foreign-link') assert.equal(readlinkSync(qa), foreign);
      if (kind === 'directory')
        assert.equal(readFileSync(join(qa, 'note'), 'utf8'), 'preserve');
      if (kind === 'clean') assert.ok(!readdirSync(skills).includes('qa'));
    } finally {
      rmSync(tempHome, {recursive: true, force: true});
    }
  }
}
