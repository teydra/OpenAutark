// 11.12.2026 (a Claude Code or Codex program removed while Autark ran): the finder kept the path of what it had found for the
// whole process, so the account card said "did not answer the account check" forever and nothing was installed until a restart.
// Now a found program is checked (accounts/executables.ts present) at every find: its files gone → the entry is dropped and the
// lookup runs again; nothing left → missing, which starts the self-install (accounts/cli-installs.ts). A Codex server asks the
// finder at every start (engines/codex/server.ts), so it never starts from a path of its own that is gone.
// Owns: these assertions only. Never: a real CLI, installer or file (scripted files and processes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExecutableFinder, type FinderEnv } from '../../../src/runtime/accounts/executables.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { account, fakeSpawn, memoryFiles, testSupervisor, turnInput } from '../engines/fakes.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { claudeCli } from '../engines/claude-fixture.ts';

/** A PC whose files come and go: `files` is what exists right now. */
function pc(files: Set<string>): FinderEnv {
  const here = async (file: string) => { if (!files.has(file)) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); };
  return {
    platform: 'linux', env: { PATH: '/usr/bin' }, home: '/home/p',
    fs: {
      stat: async (file) => { await here(file); return { isFile: () => true, isDirectory: () => false }; },
      access: async (file) => here(file), readdir: async () => [], readFile: async () => '',
    },
  };
}

test('a program that is removed while the app runs is not found at its cached path any more', async () => {
  const files = new Set(['/home/p/.local/bin/claude']);
  const finder = new ExecutableFinder(pc(files));
  assert.equal((await finder.find('claude'))?.command, '/home/p/.local/bin/claude');

  files.delete('/home/p/.local/bin/claude');
  assert.equal(await finder.find('claude'), null, 'gone: no stale path');

  files.add('/usr/bin/claude'); // installed again elsewhere: the "not found" is believed for a minute, a forced lookup (the install) finds it
  assert.equal((await finder.find('claude', { force: true }))?.command, '/usr/bin/claude');
});

test('a program moved to another place while the app runs is found there at the next use', async () => {
  const files = new Set(['/home/p/.local/bin/claude']);
  const finder = new ExecutableFinder(pc(files));
  await finder.find('claude');
  files.delete('/home/p/.local/bin/claude');
  files.add('/usr/bin/claude');
  assert.equal((await finder.find('claude'))?.command, '/usr/bin/claude');
});

test('Codex: a server whose process ended and whose program is gone reads "not installed" at its next start, and the next turn starts nothing', async () => {
  const files = new Set(['/home/p/.local/bin/codex']);
  const finder = new ExecutableFinder(pc(files));
  const { spawn, calls } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (!msg.method) return;
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'fake' } });
      else if (msg.id !== undefined) child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
    };
  });
  const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder, cwd: '/engine-cwd', version: '0.2.0', idleMs: 10 });
  const link = await engine.realtime(account({ id: 'acc_gone' })); // the account's server starts its process from the program found
  link.hold()();
  assert.deepEqual(calls.map((call) => call.command), ['/home/p/.local/bin/codex']);
  await new Promise((resolve) => setTimeout(resolve, 60)); // idle: its process ended, its server stays (with the old path, before)

  files.delete('/home/p/.local/bin/codex');
  const check = await engine.checkAccount(account({ id: 'acc_gone' }));
  assert.deepEqual([check.state, check.missing, check.message], ['error', true, 'Codex is not installed.'], 'the self-install starts from this');
  const turn = await engine.run(turnInput({ account: account({ id: 'acc_gone' }) }).input);
  assert.deepEqual([turn.stop, turn.error?.code], ['error', 'unavailable']);
  assert.equal(calls.length, 1, 'no process started from a path that is gone');
  await engine.dispose();
});

test('the Claude account check says "not installed" (missing) once the program is gone', async () => {
  const files = new Set(['/home/p/.local/bin/claude']);
  const finder = new ExecutableFinder(pc(files));
  const claude = claudeCli();
  const engine = new ClaudeEngine({ supervisor: testSupervisor(claude.spawn), finder, tempDir: '/fake-temp', files: memoryFiles().files, env: {} });
  await finder.find('claude');

  files.delete('/home/p/.local/bin/claude');
  const check = await engine.checkAccount(account({ id: 'acc_gone', provider: 'claude', auth: 'cli' }));
  assert.deepEqual([check.state, check.missing, check.message], ['error', true, 'Claude Code is not installed.']);
  await engine.dispose();
});
