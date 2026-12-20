// CLI sign-ins (accounts/sign-in.ts) at shutdown: a finished sign-in checks its account, but
// dispose() – the 'sign-ins' stop step, after the account monitor stopped and right before the
// child processes and the database – closes the open ones without starting a check, and a check
// still running then is not followed by reading the account (the database may be closed by then).
// The 5-minute stop of a headless sign-in counts from the person's last call for the page (Sara 08.12.2026).
// Owns: these assertions only. Never: real CLIs, accounts or network (timers only mocked).

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { AWAY_MS, LOGIN_MS, SignIns } from '../../../src/runtime/accounts/sign-in.ts';
import { SIGN_IN_ENDED } from '../../../src/shared/model/providers.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, tick } from '../engines/fakes.ts';

/** SignIns with fake CLIs; each account check waits until the test ends it. */
function signIns() {
  const { spawn, calls } = fakeSpawn();
  const checks: string[] = [];
  const reads: string[] = [];
  const pending: Array<() => void> = [];
  const service = new SignIns({
    finder: fakeFinder({ codex: '/bin/codex', claude: '/bin/claude' }), supervisor: testSupervisor(spawn), env: {}, now: () => 0, urlWaitMs: 0,
    label: (provider) => provider,
    check: (id) => { checks.push(id); return new Promise<void>((resolve) => pending.push(resolve)); },
    state: (id) => { reads.push(id); return 'ok'; },
  });
  return { service, calls, checks, reads, pending };
}

test('a finished sign-in checks its account; dispose() closes an open one and starts no check', async () => {
  const h = signIns();
  await h.service.login(account({ id: 'acc_done' }));
  h.calls[0].child.exit(0);
  await tick();
  assert.deepEqual(h.checks, ['acc_done'], 'the sign-in ended: its account is checked');
  h.pending.shift()!();
  await tick();
  assert.deepEqual(h.reads, ['acc_done']);

  await h.service.login(account({ id: 'acc_open', provider: 'claude' }));
  await h.service.dispose();
  await tick();
  assert.equal(h.calls[1].child.killed, true, 'the open sign-in process is closed');
  assert.deepEqual(h.checks, ['acc_done'], 'no account check during shutdown');
  assert.deepEqual(h.reads, ['acc_done']);
});

test('dispose() while a sign-in check runs: the account is not read after it', async () => {
  const h = signIns();
  await h.service.login(account({ id: 'acc_late' }));
  h.calls[0].child.exit(0);
  await tick();
  assert.deepEqual(h.checks, ['acc_late']);
  await h.service.dispose();
  h.pending.shift()!(); // the monitor's stop() ends a waiting check
  await tick();
  assert.deepEqual(h.reads, [], 'shut down meanwhile: the account is not read');
});

test('the person asking for the page again starts the 5-minute stop over; an agent\'s call does not', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const h = signIns();
  const codex = account({ id: 'acc_wait' });
  await h.service.login(codex);
  mock.timers.tick(LOGIN_MS - 39_000);
  await h.service.login(codex); // "Open sign-in page" 39 s before the end
  assert.equal(h.calls.length, 1, 'the same process, no new sign-in');
  mock.timers.tick(39_000);
  await tick();
  assert.equal(h.calls[0].child.killed, false, 'still running: its time started over');
  await h.service.login(codex, false); // an agent's accounts.sign_in
  mock.timers.tick(LOGIN_MS - 39_000);
  await tick();
  assert.equal(h.calls[0].child.killed, true, 'five minutes after the person\'s last call it stops');
  await h.service.dispose();
});

test('the person\'s plan button starts a fresh sign-in: the old CLI ends silently, a new one opens the browser (Stanislaus 20.12.2026)', async () => {
  const settle = async () => { for (let i = 0; i < 10; i += 1) await tick(); };
  const { spawn, calls } = fakeSpawn();
  const failed: Array<[string, string]> = [];
  const service = new SignIns({
    finder: fakeFinder({ codex: '/bin/codex' }), supervisor: testSupervisor(spawn), env: {}, now: () => 0, urlWaitMs: 0,
    label: (provider) => provider, check: async () => {}, state: () => 'needs_login', failed: (id, message) => { failed.push([id, message]); },
  });
  const codex = account({ id: 'acc_closed' });
  await service.login(codex); // the browser this opened was closed by accident
  await service.login(codex, true, false, true);
  await settle();
  assert.equal(calls.length, 2, 'a new CLI starts, which opens a new browser window');
  assert.equal(calls[0].child.killed, true, 'the old sign-in ends');
  assert.equal(calls[1].child.killed, false);
  assert.deepEqual(failed, [], 'the replaced sign-in reports no failure into the new one');
  await service.login(codex, false, false, true); // an agent's call never restarts the person's sign-in
  assert.equal(calls.length, 2);
  calls[1].child.exit(1);
  await settle();
  assert.deepEqual(failed, [['acc_closed', SIGN_IN_ENDED]], 'the new sign-in still reports its own end');
  await service.dispose();
});

test('the runtime is the sign-in\'s one clock: a stop or a CLI that quit says why; one that worked says nothing (Vera 08.12.2026)', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const settle = async () => { for (let i = 0; i < 10; i += 1) await tick(); };
  const { spawn, calls } = fakeSpawn();
  let state = 'needs_login';
  const failed: Array<[string, string]> = [];
  const service = new SignIns({
    finder: fakeFinder({ codex: '/bin/codex' }), supervisor: testSupervisor(spawn), env: {}, now: () => 0, urlWaitMs: 0,
    label: (provider) => provider, check: async () => {}, state: () => state as never, failed: (id, message) => { failed.push([id, message]); },
  });
  await service.login(account({ id: 'acc_clock' }));
  mock.timers.tick(LOGIN_MS);
  await settle();
  assert.equal(calls[0].child.killed, true);
  assert.deepEqual(failed, [['acc_clock', 'Sign-in stopped after waiting 5 minutes. Press Start again and use the new link – an older link no longer works.']], 'the stop names its real duration');

  await service.login(account({ id: 'acc_quit' }));
  calls[1].child.exit(1);
  await settle();
  assert.deepEqual(failed.at(-1), ['acc_quit', SIGN_IN_ENDED], 'a CLI that quit early is no silent wait either');

  state = 'ok';
  await service.login(account({ id: 'acc_ok' }));
  calls[2].child.exit(0);
  await settle();
  assert.equal(failed.length, 2, 'a sign-in that worked reports nothing');

  state = 'error'; // Claude Free: signed in, the plan just can't run turns – it did finish (Vera 08.12.2026)
  await service.login(account({ id: 'acc_free' }));
  calls[3].child.exit(0);
  await settle();
  assert.equal(failed.length, 2, 'a finished sign-in in any other state is no "closed before it finished"');

  state = 'needs_login';
  await service.login(account({ id: 'acc_far' }), true, true); // from the phone: the device code lives 15 minutes
  mock.timers.tick(LOGIN_MS);
  await settle();
  assert.equal(calls[4].child.killed, false, 'an away sign-in waits longer');
  mock.timers.tick(AWAY_MS - LOGIN_MS);
  await settle();
  assert.deepEqual(failed.at(-1), ['acc_far', 'Sign-in stopped after waiting 15 minutes. Press Start again and use the new link – an older link no longer works.']);
  await service.dispose();
});

test('each sign-in start and end writes one line with ids only: ok, cancelled, or failed with its reason', async () => {
  const { spawn, calls } = fakeSpawn();
  const lines: Array<[string, Record<string, unknown> | undefined]> = [];
  const states: Record<string, 'ok' | 'needs_login'> = { acc_ok: 'ok' };
  const service = new SignIns({
    finder: fakeFinder({ codex: '/bin/codex' }), supervisor: testSupervisor(spawn), env: {}, now: () => 0, urlWaitMs: 0,
    label: (provider) => provider, check: async () => {}, state: (id) => states[id] ?? 'needs_login',
    log: { debug: () => {}, info: (message, data) => { lines.push([message, data]); }, warn: () => {}, error: () => {} },
  });
  const run = async (id: string, end: () => unknown) => {
    await service.login(account({ id, email: 'sam@example.com' }));
    await end();
    await tick();
    await tick();
  };
  await run('acc_ok', () => calls[0].child.exit(0));
  await run('acc_gone', () => service.cancel('acc_gone'));
  await run('acc_no', () => calls[2].child.exit(1));
  await assert.rejects(service.login(account({ id: 'acc_missing', provider: 'claude' })));

  const who = (id: string, provider = 'codex') => ({ account: id, provider });
  assert.deepEqual(lines, [
    ['sign-in started', who('acc_ok')], ['sign-in ended', { ...who('acc_ok'), result: 'ok' }],
    ['sign-in started', who('acc_gone')], ['sign-in ended', { ...who('acc_gone'), result: 'cancelled' }],
    ['sign-in started', who('acc_no')], ['sign-in ended', { ...who('acc_no'), result: 'failed', reason: 'program ended (exit 1), account needs_login' }],
    ['sign-in ended', { ...who('acc_missing', 'claude'), result: 'failed', reason: 'the program is not installed' }],
  ]);
});
