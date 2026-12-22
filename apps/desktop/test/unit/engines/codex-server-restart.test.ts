// engines/codex/server.ts: a running app-server restarts between turns – never during one – when its home's login file
// changed (it then runs on the login that is there) or when PowerShell 7 arrived after it started (Windows); a reading
// makes no start/stop cycle (Einfach-Runde 2, point 2).
// Owns: these assertions. Never starts a real binary (scripted app-server over fakes.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

test('the app-server starts with the server-wide config only and CODEX_HOME set to the account\'s home', async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-home-'));
  try {
    const fake = appServer();
    const server = codexServer(home, fake);
    await server.rpc();
    assert.ok(fake.calls[0].args.includes('project_root_markers=[]'));
    assert.ok(!fake.calls[0].args.some((arg) => arg.startsWith('mcp_servers')), 'nothing of a person\'s config.toml is named');
    assert.equal(fake.calls[0].options.env?.CODEX_HOME, home);
    await server.dispose();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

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

test('a Windows app-server started before PowerShell 7 was there restarts between turns once it is', { skip: process.platform !== 'win32' ? 'Windows only' : undefined }, async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-home-'));
  try {
    const user = path.join(home, 'local', 'Microsoft', 'powershell');
    const env = { PATH: path.join(home, 'nothing'), LOCALAPPDATA: path.join(home, 'local'), ProgramFiles: path.join(home, 'programs') };
    const fake = appServer();
    const server = codexServer(home, fake, env);
    const first = await server.rpc();
    assert.equal(await server.rpc(), first, 'no PowerShell 7 yet: the same process');
    const end = server.beginTurn();
    mkdirSync(user, { recursive: true });
    writeFileSync(path.join(user, 'pwsh.exe'), '');
    assert.equal(await server.rpc(), first, 'a turn runs: never cut');
    end();
    const fresh = await server.rpc();
    assert.notEqual(fresh, first, 'between turns: restarted');
    assert.equal(fake.calls.length, 2);
    assert.ok(String(fake.calls[1].options.env?.PATH).endsWith(`;${user}`), 'the new process has PowerShell 7 last on PATH');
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

// 22.12.2026 (engines/cli-update.ts): Codex changed on this PC – an own copy came, or the copy was updated in place at the same path.
test('renew(): the running process restarts at its next moment without a turn or reading, from what the finder names now', async (t) => {
  const fake = appServer();
  let command = '/bin/codex';
  const server = new CodexServer({
    key: 'acc_test', finder: { find: async () => ({ command, prefixArgs: [], path: command }) },
    supervisor: testSupervisor(fake.spawn), cwd: '/data/engine-cwd', version: '0.2.0', env: { PATH: '/bin' },
  });
  t.after(() => server.dispose());
  server.renew();
  assert.equal(server.stale, false, 'nothing runs: nothing to renew');
  const first = await server.rpc();
  assert.equal(await server.rpc(), first, 'a renew before the start is not kept');

  command = '/programs/codex/0.180.0/codex';
  const end = server.beginTurn();
  server.renew();
  assert.equal(server.stale, true);
  assert.equal(await server.rpc(), first, 'a turn runs: never cut');
  assert.equal(first.isClosed, false);
  end();
  const fresh = await server.rpc();
  assert.notEqual(fresh, first, 'between turns: restarted');
  assert.equal(first.isClosed, true);
  assert.equal(server.stale, false, 'the start resets it');
  assert.equal(await server.rpc(), fresh, 'no further restart');

  server.renew(); // updated in place: the same path, another program
  const third = await server.reading(async (rpc) => {
    assert.notEqual(rpc, fresh, 'a reading that starts is such a moment too');
    server.renew(); // and once more while it reads
    assert.equal(await server.rpc(), rpc, 'a reading runs: never cut either');
    return rpc;
  });
  assert.equal(fresh.isClosed, true);
  assert.equal(third.isClosed, false, 'work took it over during the reading');
  const fourth = await server.rpc();
  assert.notEqual(fourth, third, 'after the reading: restarted');
  assert.equal(third.isClosed, true);
  assert.deepEqual(fake.calls.map((call) => call.command), ['/bin/codex', ...Array(3).fill('/programs/codex/0.180.0/codex')]);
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

test('an idle reading starts a process for itself alone, which ends right after it: its input closes, no idle timer, no kill', async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-read-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const fake = readingServer();
  const logged: string[] = [];
  const server = new CodexServer({
    key: 'acc_test', home, finder: { find: async () => ({ command: '/bin/codex', prefixArgs: [], path: '/bin/codex' }) },
    supervisor: testSupervisor(fake.spawn), cwd: '/data/engine-cwd', version: '0.2.0', env: { PATH: '/bin' }, idleMs: 20,
    log: (message) => logged.push(message),
  });
  t.after(() => server.dispose());
  assert.deepEqual(await server.reading((rpc) => rpc.request('account/read')), { account: null });
  assert.equal(server.running, false, 'the reading\'s process is no longer the server\'s');
  assert.equal(fake.calls[0].child.stdin.writableEnded, true, 'its input closed');
  await until(() => fake.calls[0].child.exitCode !== null);
  assert.equal(fake.calls[0].child.exitCode, 0, 'it exited by itself');
  assert.equal(fake.calls[0].child.killed, false, 'never killed');
  await server.reading((rpc) => rpc.request('account/read'));
  assert.equal(fake.calls.length, 2, 'the next reading starts its own process again (15 min later in the app)');
  await until(() => fake.calls[1].child.exitCode !== null);
  assert.deepEqual(logged, [], 'the normal end of a reading\'s process warns nothing');
});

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

function idleServer(fake: ReturnType<typeof fakeSpawn>): CodexServer {
  return new CodexServer({
    key: 'acc_test', finder: { find: async () => ({ command: '/bin/codex', prefixArgs: [], path: '/bin/codex' }) },
    supervisor: testSupervisor(fake.spawn), cwd: '/data/engine-cwd', version: '0.2.0', env: { PATH: '/bin' }, idleMs: 20,
  });
}

test('a read callback outliving its worker cannot delay idle shutdown of the replacement', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer();
  const server = idleServer(fake);
  t.after(() => server.dispose());
  await server.rpc();
  await server.reading(async (rpc) => {
    const pending = rpc.request('account/read');
    fake.calls[0].child.exit(1);
    await assert.rejects(pending, /connection closed/);
    const replacement = await server.rpc();
    assert.notEqual(replacement, rpc);
    t.mock.timers.tick(19);
    assert.equal(server.current, replacement);
    t.mock.timers.tick(1);
    assert.equal(replacement.isClosed, true, 'the replacement shuts down while the old callback is still running');
  });
});

test('a late read completion after disposal cannot release an active reader on the replacement', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = idleServer(readingServer());
  t.after(() => server.dispose());
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const old = server.reading(() => { started.resolve(); return finish.promise; });
  await started.promise;
  await server.dispose();
  const replacement = await server.rpc();
  await server.reading(async () => {
    finish.resolve();
    await old;
    t.mock.timers.tick(20);
    assert.equal(server.current, replacement);
  });
  t.mock.timers.tick(20);
  assert.equal(server.running, false);
});

test('idle shutdown waits for a pending read and a turn that joins it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = idleServer(readingServer());
  t.after(() => server.dispose());
  const work = await server.rpc();
  const end = await server.reading(async (rpc) => {
    const pending = rpc.request('account/read');
    t.mock.timers.tick(20);
    assert.deepEqual(await pending, { account: null });
    assert.equal(server.current, work);
    return server.beginTurn();
  });
  t.mock.timers.tick(20);
  assert.equal(server.current, work, 'the turn still holds the worker');
  end();
  await server.reading(async () => { t.mock.timers.tick(20); });
  assert.equal(server.current, work);
  t.mock.timers.tick(20);
  assert.equal(server.running, false, 'idle shutdown resumes even when no turn joins the read');
});

test('work arms the idle shutdown; a reading that cannot start the server warns nothing', async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-read-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const fake = readingServer();
  const server = new CodexServer({
    key: 'acc_test', home, finder: { find: async () => ({ command: '/bin/codex', prefixArgs: [], path: '/bin/codex' }) },
    supervisor: testSupervisor(fake.spawn), cwd: '/data/engine-cwd', version: '0.2.0', env: { PATH: '/bin' }, idleMs: 20,
  });
  t.after(() => server.dispose());
  await server.rpc();
  await until(() => !server.running);
  assert.equal(server.running, false, 'a process work used ends after its idle time');

  const logged: string[] = [];
  const mute = readingServer({ noInit: true });
  const silent = new CodexServer({
    key: 'acc_test', home, finder: { find: async () => ({ command: '/bin/codex', prefixArgs: [], path: '/bin/codex' }) },
    supervisor: testSupervisor(mute.spawn), cwd: '/data/engine-cwd', version: '0.2.0', env: { PATH: '/bin' }, log: (message) => logged.push(message),
  });
  const failed = silent.reading((rpc) => rpc.request('account/read'));
  await until(() => mute.calls.length > 0); // the server spawns after its file checks – one tick was a race on a slow disk
  mute.calls[0].child.exit(1); // it dies before it answers initialize
  await assert.rejects(failed);
  assert.deepEqual(logged, [], 'the monitor counts a failed reading; no warning');
});
