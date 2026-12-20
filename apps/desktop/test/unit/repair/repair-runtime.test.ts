// The start-notice runtime over real RPC (repair/server.ts + rpc/handlers/repair.ts + repair/service.ts, D2 20.12.2026):
// it serves only session.info and repair.state; the state names the problem, redacted; the journal forgets the problem
// once it is shown (2#4: the next start tries again by itself), except a keyring problem that boot.ts re-checks; a crash
// loop restarts by itself, at most twice an hour; a normal runtime answers active: false.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BootJournal, MAX_ATTEMPTS } from '../../../src/runtime/repair/journal.ts';
import { startRepairRuntime } from '../../../src/runtime/repair/server.ts';
import { RepairService } from '../../../src/runtime/repair/service.ts';
import { UpgradeError } from '../../../src/runtime/db/upgrade.ts';
import { memoryConnection } from '../rpc/memory-connection.ts';
import type { Host } from '../../../src/runtime/host.ts';
import type { RepairState, StartProblem } from '../../../src/shared/model/repair.ts';

function folder(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-notice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

function client(attach: (connection: ReturnType<typeof memoryConnection>['server']) => void) {
  const pair = memoryConnection();
  attach(pair.server);
  let id = 0;
  return async <T>(method: string, params?: unknown): Promise<T> => {
    const mine = ++id;
    const response = await new Promise<{ result?: unknown; error?: { code: string; message: string } }>((resolve) => {
      const off = pair.client.onFrame((frame) => { const reply = frame as { id?: number }; if (reply.id === mine) { off(); resolve(frame as never); } });
      pair.client.send(params === undefined ? { id: mine, method } : { id: mine, method, params });
    });
    if (response.error) throw Object.assign(new Error(response.error.message), response.error);
    return response.result as T;
  };
}

function host(): { host: Host; restarts: () => number } {
  let restarts = 0;
  const value = { kind: 'electron', app: { version: '0.9.0', packaged: true, resourcesDir: '.', dataDir: '.', executable: 'x' }, restart: async () => { restarts++; } } as unknown as Host;
  return { host: value, restarts: () => restarts };
}

test('the notice serves only session.info and repair.state; the problem is redacted; nothing else is callable', async (t) => {
  const dir = folder(t);
  const journal = new BootJournal({ dataDir: dir, now: () => 50 });
  journal.begin('0.9.0');
  const problem = journal.failed(new UpgradeError('backup_failed', 'not enough free space (api_key=sk-test-abcdefghijklmnopqrstuv)'), '0.9.0')!;
  assert.equal(problem.code, 'backup_failed');
  assert.doesNotMatch(problem.detail ?? '', /sk-test/, 'the error line is redacted');
  const notice = startRepairRuntime({ dataDir: dir, version: '0.9.0', host: host().host, journal, problem });
  t.after(() => notice.close());
  const call = client((connection) => notice.attach(connection));
  const session = await call<{ allowedMethods: string[] }>('session.info');
  assert.deepEqual(session.allowedMethods.sort(), ['repair.state', 'session.info']);
  const state = await call<RepairState>('repair.state');
  assert.equal(state.active, true);
  assert.equal(state.problem?.code, 'backup_failed');
  await assert.rejects(call('repair.retry'), 'no Try again any more');
  await assert.rejects(call('tasks.list'));
});

test('2#4: a shown problem is forgotten, so the next start runs normally instead of the same notice', (t) => {
  const dir = folder(t);
  const journal = new BootJournal({ dataDir: dir, now: () => 50 });
  journal.begin('0.9.0');
  const problem = journal.failed(new UpgradeError('backup_failed', 'disk full'), '0.9.0')!;
  assert.ok(journal.problem('0.9.0'), 'pinned until shown');
  new RepairService({ dataDir: dir, version: '0.9.0', host: {}, journal, problem, autoRetryMs: 0 });
  assert.equal(journal.problem('0.9.0'), undefined, 'the next start does not land on the notice again');
  assert.equal(journal.begin('0.9.0').problem, undefined);
});

test('a keyring problem stays for boot.ts to ask again (it opens by itself once the keyring answers)', (t) => {
  const dir = folder(t);
  const journal = new BootJournal({ dataDir: dir, now: () => 50 });
  const problem: StartProblem = { code: 'keyring_locked', version: '0.9.0', at: 1 };
  const service = new RepairService({ dataDir: dir, version: '0.9.0', host: {}, journal, problem, autoRetryMs: 0 });
  assert.deepEqual(service.state(), { active: true, problem });
});

test('a crash loop restarts by itself, at most twice an hour', async (t) => {
  const dir = folder(t);
  const journal = new BootJournal({ dataDir: dir, now: () => 50 });
  for (let i = 0; i < MAX_ATTEMPTS; i++) journal.begin('0.9.0');
  const problem = journal.failed(new Error('boom'), '0.9.0');
  assert.equal(problem?.code, 'crash_loop');
  const { host: h, restarts } = host();
  let now = 1_000_000;
  for (let round = 0; round < 3; round++) {
    new RepairService({ dataDir: dir, version: '0.9.0', host: h, journal, problem: problem!, autoRetryMs: 5, now: () => now });
    await new Promise((resolve) => setTimeout(resolve, 40));
    now += 60_000;
  }
  assert.equal(restarts(), 2, 'the third crash loop within the hour waits for the person');
  now += 3_600_000;
  new RepairService({ dataDir: dir, version: '0.9.0', host: h, journal, problem: problem!, autoRetryMs: 5, now: () => now });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(restarts(), 3, 'an hour later it tries again');
});

test('a normal start has no notice', (t) => {
  const dir = folder(t);
  const service = new RepairService({ dataDir: dir, version: '0.9.0', host: {}, journal: new BootJournal({ dataDir: dir }), autoRetryMs: 0 });
  assert.deepEqual(service.state(), { active: false });
});
