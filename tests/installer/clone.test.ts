/** @fileoverview Preserve work in Cursor clones before update or uninstall. */

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {detectClone} from '../../installer/detect.mjs';

function checkout(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-clone-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  function git(...args: string[]) {
    return execFileSync('git', args, {cwd: dir, encoding: 'utf8'}).trim();
  }
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  git('commit', '--allow-empty', '-m', 'base');
  git('remote', 'add', 'origin', dir);
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('branch', '--set-upstream-to=origin/main');
  return {dir, git, dirty: () => detectClone(dir, true).dirty};
}

test('an inactive branch protects commits until origin contains them', t => {
  const {git, dirty} = checkout(t);
  git('checkout', '-q', '-b', 'draft');
  git('commit', '--allow-empty', '-m', 'local work');
  git('checkout', '-q', 'main');
  assert.equal(dirty(), true);
  git('update-ref', 'refs/remotes/origin/draft', 'draft');
  assert.equal(dirty(), false);
});

test('a tag can be the only reference to a local commit', t => {
  const {git, dirty} = checkout(t);
  git('tag', 'released');
  assert.equal(dirty(), false);
  git('checkout', '-q', '--detach');
  git('commit', '--allow-empty', '-m', 'experiment');
  git('tag', 'saved');
  git('checkout', '-q', 'main');
  assert.equal(dirty(), true);
});

test('a linked checkout depends on the clone even with a detached HEAD', t => {
  const {git, dirty} = checkout(t);
  const linked = mkdtempSync(join(tmpdir(), 'qa-linked-'));
  t.after(() => rmSync(linked, {recursive: true, force: true}));
  git('worktree', 'add', '--quiet', '--detach', linked);
  assert.equal(dirty(), true);
});

test('a clean status can hide edits to assume-unchanged files', t => {
  const {dir, git, dirty} = checkout(t);
  writeFileSync(join(dir, 'notes'), 'original');
  git('add', 'notes');
  git('commit', '-m', 'tracked file');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal(dirty(), false);
  git('update-index', '--assume-unchanged', 'notes');
  writeFileSync(join(dir, 'notes'), 'local edits');
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(dirty(), true);
});

test('a gone upstream blocks removal even if another branch has the commit', t => {
  const {git, dirty} = checkout(t);
  git('update-ref', 'refs/remotes/origin/other', 'HEAD');
  git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(dirty(), true);
});

test('ignored project data blocks removal without blocking updates', t => {
  const {dir, git, dirty} = checkout(t);
  writeFileSync(join(dir, '.git/info/exclude'), 'projects/\ngenerated/\n');
  for (const folder of ['projects', 'generated']) {
    mkdirSync(join(dir, folder));
    const file = join(dir, folder, 'draft.json');
    writeFileSync(file, '{}');
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(dirty(), true);
    assert.equal(detectClone(dir, true, 'update').dirty, false);
    assert.equal(detectClone(dir, true, 'doctor').dirty, false);
    rmSync(file);
    assert.equal(dirty(), false);
  }
});

test('a different upstream would make update pull from the wrong remote', t => {
  const {dir, git} = checkout(t);
  git('remote', 'add', 'other', dir);
  git('update-ref', 'refs/remotes/other/main', 'HEAD');
  git('branch', '--set-upstream-to=other/main');
  assert.equal(detectClone(dir, true, 'update').dirty, true);
});

test('a clean checkout behind origin can still be updated', t => {
  const {dir, git} = checkout(t);
  git('commit', '--allow-empty', '-m', 'upstream');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('reset', '--soft', 'HEAD^');
  assert.equal(detectClone(dir, true, 'update').dirty, false);
});

test('a broken branch prevents a clean result when history cannot be read', t => {
  const {dir, git, dirty} = checkout(t);
  const missing = '1'.repeat(git('rev-parse', 'HEAD').length);
  writeFileSync(join(dir, '.git/refs/heads/broken'), missing + '\n');
  assert.equal(dirty(), true);
});

test('untracked files, stashes and a missing upstream still block removal', t => {
  const {dir, git, dirty} = checkout(t);
  assert.equal(dirty(), false);
  git('config', 'status.showUntrackedFiles', 'no');
  writeFileSync(join(dir, 'notes'), 'draft');
  assert.equal(dirty(), true);
  git('stash', 'push', '--include-untracked');
  assert.equal(dirty(), true);
  git('stash', 'drop');
  assert.equal(dirty(), false);
  git('branch', '--unset-upstream');
  assert.equal(dirty(), true);
});
