// The repository a cloud machine starts from, made with this PC's real git: exactly the files written for it, the runner with
// Unix line ends whatever this PC checks out, and a second start leaves nothing of the first.
// Owns: nothing in production. Never uploads anything.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GitRunner } from '../../../src/runtime/git/exec.ts';
import { HOOK_SECONDS, makeJobBundle } from '../../../src/runtime/cloud/job-bundle.ts';
import { CloudMachines } from '../../../src/runtime/cloud/machines.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { GIT_SKIP, git, gitEnv, holdFolder } from '../git/helpers.ts';
import { memoryDb } from '../store/helpers.ts';
import { FakeClock } from './fake.ts';

const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../resources/cloud/runner.mjs');

function setup(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'autark-job-bundle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = gitEnv(root);
  const paths = { data: path.join(root, 'data'), workspace: path.join(root, 'workspace'), temp: path.join(root, 'temp') };
  for (const dir of Object.values(paths)) mkdirSync(dir);
  writeFileSync(path.join(paths.workspace, 'customers.csv'), 'not for the cloud');
  const windows = path.join(root, 'runner.mjs'); // as a Windows checkout may have it
  writeFileSync(windows, readFileSync(RUNNER, 'utf8').replaceAll('\r\n', '\n').replaceAll('\n', '\r\n'));
  const runner = new GitRunner({ paths, env, timeoutMs: 1 } as never); // a busy PC: the usual limit is over before git has begun
  const out = path.join(paths.data, 'cloud', 'repo');
  return { env, paths, windows, runner, out };
}

test('the repository holds the runner, its key and two hooks, and nothing else', { skip: GIT_SKIP }, async (t) => {
  const { env, windows, runner, out } = setup(t);
  await makeJobBundle(runner, { out, runner: windows, key: 'first-key' });
  writeFileSync(path.join(out, 'left-behind.txt'), 'x');
  await makeJobBundle(runner, { out, runner: windows, key: 'second-key' });

  const files = git(out, ['ls-tree', '-r', '--name-only', 'HEAD'], env).trim().split('\n').sort();
  assert.deepEqual(files, ['.autark/machine.json', '.autark/runner.mjs', '.claude/settings.json', '.gitattributes', 'CLAUDE.md']);
  assert.equal(git(out, ['status', '--porcelain', '--ignored'], env), '');
  assert.equal(git(out, ['rev-list', '--count', '--all'], env).trim(), '1');
  assert.doesNotMatch(git(out, ['show', 'HEAD:.autark/runner.mjs'], env), /\r/);
  assert.equal(git(out, ['show', 'HEAD:.gitattributes'], env), '* -text\n');
  assert.deepEqual(JSON.parse(git(out, ['show', 'HEAD:.autark/machine.json'], env)), { key: 'second-key' });
  assert.match(git(out, ['log', '-1', '--format=%an <%ae>'], env), /^Autark <cloud@autark\.invalid>/);
  const settings = JSON.parse(git(out, ['show', 'HEAD:.claude/settings.json'], env));
  assert.equal(settings.hooks.UserPromptSubmit[0].hooks[0].timeout, HOOK_SECONDS);
  assert.match(settings.hooks.SessionStart[0].hooks[0].command, /runner\.mjs hook session$/);
});

test('three starts requested together get ready while an earlier terminal still has the repository as its cwd', { skip: GIT_SKIP }, async (t) => {
  const { env, runner, out } = setup(t);
  mkdirSync(out, { recursive: true });
  const held = holdFolder(out);
  const folder = statSync(out, { bigint: true }).ino; // Unix allows removing a cwd, but that would give us a different directory
  const clock = new FakeClock();
  const done = Promise.withResolvers<void>();
  const machines = new CloudMachines({
    kv: new KvRepo(memoryDb()), clock, account: () => 'acc_one', off: () => false, log: { warn: () => {} },
    changed: () => { if (!machines.startsNow()) done.resolve(); },
    bundle: async (key) => { await makeJobBundle(runner, { out, runner: RUNNER, key }); return out; },
    channel: {
      start: async (machine, cwd) => {
        assert.equal(statSync(cwd, { bigint: true }).ino, folder);
        assert.deepEqual(JSON.parse(git(cwd, ['show', 'HEAD:.autark/machine.json'], env)), { key: machine.key });
        return `session_${machine.id}`;
      },
      send: async () => {},
      look: async () => ({ markers: [{ kind: 'ready', at: clock.now(), fields: {} }], turnOver: true }),
    },
  });
  try {
    machines.start();
    machines.further('acc_one', () => true);
    machines.further('acc_one', () => true);
    await done.promise;
    assert.deepEqual(machines.list().map((m) => m.detail ?? m.state), ['ready', 'ready', 'ready']);
  } finally { machines.close(); await held.release(); }
});

test('a link at the repository root cannot turn cleanup on another folder', { skip: GIT_SKIP }, async (t) => {
  const { paths, runner, out } = setup(t);
  mkdirSync(path.dirname(out), { recursive: true });
  symlinkSync(paths.workspace, out, 'junction');
  await assert.rejects(makeJobBundle(runner, { out, runner: RUNNER, key: 'k' }), /must not be a link/);
  assert.equal(readFileSync(path.join(paths.workspace, 'customers.csv'), 'utf8'), 'not for the cloud');
});

test('without git the machine says so', async () => {
  await assert.rejects(makeJobBundle({ resolve: () => undefined } as never, { out: 'x', runner: RUNNER, key: 'k' }), { name: 'CloudError', why: 'no_git' });
});
