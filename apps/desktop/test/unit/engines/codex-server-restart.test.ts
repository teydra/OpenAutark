// engines/codex/server.ts: a running app-server restarts between turns – never during one – when its home's login file
// changed (it then runs on the login that is there) or when PowerShell 7 arrived after it started (Windows); a reading
// makes no start/stop cycle (Einfach-Runde 2, point 2).
// Owns: these assertions. Never starts a real binary (scripted app-server over fakes.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CodexServer } from '../../../src/runtime/engines/codex/server.ts';
import { fakeSpawn, testSupervisor } from './fakes.ts';

/** A scripted app-server that answers initialize. */
function appServer() {
  return fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'codex_cli_rs/0.167.0' } });
    };
  });
}

function codexServer(home: string, fake: ReturnType<typeof fakeSpawn>, env: NodeJS.ProcessEnv = { PATH: '/bin' }): CodexServer {
  return new CodexServer({
    key: 'acc_test', home, finder: { find: async () => ({ command: '/bin/codex', prefixArgs: [], path: '/bin/codex' }) },
    supervisor: testSupervisor(fake.spawn), cwd: '/data/engine-cwd', version: '0.2.0', env,
  });
}

test('a running app-server restarts between turns when its login file changed, never during a turn', async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-home-'));
  try {
    writeFileSync(path.join(home, 'auth.json'), '{"tokens":{"refresh_token":"a"}}');
    writeFileSync(path.join(home, 'config.toml'), 'model = "x"\n');
    const fake = appServer();
    const server = codexServer(home, fake);
    const first = await server.rpc();
    writeFileSync(path.join(home, 'config.toml'), 'model = "y"\n# longer\n');
    assert.equal(await server.rpc(), first, 'another file of the home: the same process');
    const end = server.beginTurn();
    writeFileSync(path.join(home, 'auth.json'), '{"tokens":{"refresh_token":"newer one"}}');
    assert.equal(await server.rpc(), first, 'a turn runs: never cut');
    end();
    const fresh = await server.rpc();
    assert.notEqual(fresh, first, 'between turns: restarted');
    assert.equal(fake.calls.length, 2);
    assert.equal(await server.rpc(), fresh, 'started with it: no further restart');
    await server.dispose();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// R63 (03.12.2026): a full code-mode host failed every script of an account for hours – steady turns left no moment between them.
test('recycle(): the process restarts between turns, or after the grace time during turns, whose threads hear it closed', async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const fake = appServer();
  const logged: string[] = [];
  const server = new CodexServer({
    key: 'acc_test', home, finder: { find: async () => ({ command: '/bin/codex', prefixArgs: [], path: '/bin/codex' }) },
    supervisor: testSupervisor(fake.spawn), cwd: '/data/engine-cwd', version: '0.2.0', env: { PATH: '/bin' }, recycleGraceMs: 20,
    log: (message) => logged.push(message),
  });
  t.after(() => server.dispose());
  server.recycle('code-mode host full');
  assert.deepEqual(logged, [], 'nothing runs: nothing to restart');

  const first = await server.rpc();
  server.recycle('code-mode host full');
  assert.notEqual(await server.rpc(), first, 'no turn runs: restarted at the next call');
  assert.equal(fake.calls.length, 2);

  const second = server.current!;
  const end = server.beginTurn();
  const heard: string[] = [];
  server.register('thr_1', { onNotification: (note) => heard.push(note.method), onServerRequest: async () => undefined });
  server.recycle('code-mode host full');
  server.recycle('code-mode host full');
  assert.equal(await server.rpc(), second, 'a turn runs: not cut at once');
  await until(() => !server.running);
  assert.equal(second.isClosed, true, 'after the grace time it restarts during the turn');
  assert.deepEqual(heard, ['workforce/closed'], 'the running turn ends as a closed connection and runs again');
  end();
  assert.notEqual(await server.rpc(), second);
  assert.equal(fake.calls.length, 3, 'one restart for both recycles');
  assert.deepEqual(logged, ['codex app-server restarts', 'codex app-server restarts', 'codex app-server restarts during turns']);
});

// Einfach-Runde 2, point 2 (29.11.: idle stop 12:53:57, cold start "account-check" 12:54:00, stop 13:04:00, start 13:04:03 …):
// a reading never makes a start/stop cycle – it reads on the running process, or on one of its own that ends right after it.

/** An app-server that answers every request and, like Codex, exits once its input closes (`stays`: it ignores that). */
function readingServer(options: { stays?: boolean; slow?: () => Promise<void>; noInit?: boolean } = {}) {
  return fakeSpawn(({ child }) => {
    if (!options.stays) child.stdin.on('end', () => setImmediate(() => child.exit(0)));
    child.onLine = (msg) => {
      if (msg.id === undefined) return;
      if (msg.method === 'initialize' && options.noInit) return;
      if (msg.method === 'initialize') { child.send({ id: msg.id, result: { userAgent: 'codex_cli_rs/0.167.0' } }); return; }
      void (options.slow?.() ?? Promise.resolve()).then(() => child.send({ id: msg.id, result: { account: null } }));
    };
  });
}

const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); };

test('a reading uses the running server and leaves it running; work that joins a reading\'s process keeps it', async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-read-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fake = readingServer({ slow: () => gate });
  const server = codexServer(home, fake);
  t.after(() => server.dispose());
  const reading = server.reading((rpc) => rpc.request('account/read'));
  await until(() => fake.calls[0]?.child.lines.length >= 2);
  const work = await server.rpc(); // a turn starts while the reading's request is out
  release();
  await reading;
  assert.equal(server.current, work, 'work took the process over: it stays');
  assert.equal(fake.calls[0].child.stdin.writableEnded, false);
  await server.reading((rpc) => rpc.request('account/read'));
  assert.equal(fake.calls.length, 1, 'a reading on the running server starts nothing');
  assert.equal(server.current, work);
});
