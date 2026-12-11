// 11.12.2026 (a Claude Code or Codex program removed while Autark ran): the finder kept the path of what it had found for the
// whole process, so the account card said "did not answer the account check" forever and nothing was installed until a restart.
// Now a found program is checked (accounts/executables.ts present) at every find: its files gone → the entry is dropped and the
// lookup runs again; nothing left → missing, which starts the self-install (accounts/cli-installs.ts).
// Owns: these assertions only. Never: a real CLI, installer or file (scripted files and processes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExecutableFinder, type FinderEnv } from '../../../src/runtime/accounts/executables.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { account, memoryFiles, testSupervisor } from '../engines/fakes.ts';
import { programGone, type CodexServer } from '../../../src/runtime/engines/codex/server.ts';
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

test('a Codex server whose program is gone is let go and its account reads "not installed"; one found elsewhere starts from there', async () => {
  const files = new Set(['/home/p/.local/bin/codex']);
  const finder = new ExecutableFinder(pc(files));
  await finder.find('codex');
  const calls: string[] = [];
  const server = { useExecutable: (e: { command: string }) => calls.push(`use ${e.command}`), dispose: async () => { calls.push('dispose'); } };
  const servers = new Map([['acc_1', server]]) as unknown as Map<string, CodexServer>;

  assert.equal(await programGone(finder, servers, 'acc_1'), false, 'still there');
  files.delete('/home/p/.local/bin/codex');
  files.add('/usr/bin/codex');
  assert.equal(await programGone(finder, servers, 'acc_1'), false, 'moved');
  assert.deepEqual(calls.slice(-1), ['use /usr/bin/codex']);
  files.delete('/usr/bin/codex');
  assert.equal(await programGone(finder, servers, 'acc_1'), true, 'gone');
  assert.deepEqual([calls.at(-1), servers.size], ['dispose', 0]);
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
