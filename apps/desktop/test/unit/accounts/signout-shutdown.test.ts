// 5.1.17: a local CLI failure during quit, restart pause or suspend must not record a sign-out.
// An interrupted status check cannot record its result even after the hold ends.
// No real CLI, account, runtime or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachRelogin, recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { runStopSteps, stopSteps } from '../../../src/runtime/compose/lifecycle.ts';
import { afterPower } from '../../../src/runtime/main.ts';
import type { Core } from '../../../src/runtime/compose/services.ts';
import type { Network } from '../../../src/runtime/compose/network.ts';
import type { AccountCheck, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { MemoryLogger } from '../fakes.ts';
import { harness as accountHarness, row } from './harness.ts';

/** What Claude Code's turn said when its sign-in was rejected (engines/claude/engine.ts). */
const SIGNED_OUT: EngineTurnResult = { stop: 'error', text: '', error: { code: 'unavailable', message: 'Claude Code is not signed in for this account.' } } as unknown as EngineTurnResult;

/** The account service with a Claude Code plan signed in, and the sign-in reports it hands the relogin service. */
function plans(options?: Parameters<typeof accountHarness>[0]) {
  const h = accountHarness(options);
  h.repo.save(row('acc_claude', { provider: 'claude', auth: 'cli', state: 'ok', detected: true }));
  const reported: Account[] = [];
  attachRelogin(h.service, { signedOut: (account: Account) => { reported.push(account); } });
  const cut = () => recordAccountFailure({ accounts: h.service, clock: h.clock }, h.service.get('acc_claude')!, 'claude-opus-5-5', SIGNED_OUT);
  return { ...h, reported, cut };
}

/** Core and Network fakes for the stop steps up to the dispatcher (only those run): the account service, the dispatcher's stop as given. */
function stopParts(accounts: unknown, dispatcherStop: () => unknown): { core: Core; network: Network } {
  return { core: { services: { accounts }, dispatcher: { stop: dispatcherStop } } as unknown as Core, network: { restartPause: { close() {} } } as unknown as Network };
}

test('a turn the stop cuts with a sign-in error records no sign-out and creates no sign-in work', async () => {
  const h = plans();
  const cuts: Array<string | undefined> = [];
  const { core, network } = stopParts(h.service, () => { cuts.push(h.cut()); }); // the dispatcher's stop ends the running turn
  const steps = stopSteps(core, network);
  await runStopSteps(steps.slice(0, steps.findIndex((step) => step.name === 'dispatcher') + 1), new MemoryLogger());
  assert.deepEqual(cuts, ['signed_out'], 'the turn did end with the sign-in error');
  assert.equal(h.service.get('acc_claude')!.state, 'ok', 'no sign-out recorded while the runtime stops');
  assert.equal(h.reported.length, 0, 'no sign-in work');
  h.answers.set('acc_claude', { state: 'needs_login', message: 'Sign in to Claude Code.' });
  await h.service.check('acc_claude', true); // a status check that ends inside the stop
  assert.equal(h.service.get('acc_claude')!.state, 'ok');
  assert.equal(h.reported.length, 0);
  await h.service.dispose();
});

test('a PC going to sleep records no sign-out until it is awake again; then a real one counts', async () => {
  const h = plans();
  const parts = powerParts(h.service);
  afterPower('suspend', parts);
  h.cut();
  assert.equal(h.service.get('acc_claude')!.state, 'ok', 'asleep: a failing CLI is no sign-out');
  assert.equal(h.reported.length, 0);
  afterPower('resume', parts);
  h.cut();
  assert.equal(h.service.get('acc_claude')!.state, 'needs_login', 'awake: the sign-out counts again');
  assert.deepEqual(h.reported.map((account) => account.id), ['acc_claude']);
  await h.service.dispose();
});

test('a real sign-in error on a running PC still becomes the sign-in work', async () => {
  const h = plans();
  assert.equal(h.cut(), 'signed_out');
  assert.equal(h.service.get('acc_claude')!.state, 'needs_login');
  assert.deepEqual(h.reported.map((account) => account.id), ['acc_claude']);
  await h.service.dispose();
});

function powerParts(accounts: ReturnType<typeof plans>['service']): Parameters<typeof afterPower>[1] {
  return { scheduler: { arm() {} }, mesh: { reconnect() {} }, monitor: { resume() {} }, refreshPeer() {}, accounts };
}

for (const reason of ['sleep', 'restart'] as const) {
  test(`an in-flight login check crossing ${reason} cannot store its result after the hold ends`, async (t) => {
    const reply = Promise.withResolvers<AccountCheck>();
    const h = plans({ checkAccount: () => reply.promise });
    t.after(() => h.service.dispose());
    const before = h.service.get('acc_claude')!;
    const pending = h.service.check(before.id, true);
    assert.deepEqual(h.checks, [before.id], 'the engine check had already started');

    if (reason === 'sleep') {
      const parts = powerParts(h.service);
      afterPower('suspend', parts);
      afterPower('resume', parts);
    } else {
      h.service.stopping('restart');
      h.service.stopping('restart', false);
    }
    reply.resolve({ state: 'needs_login', message: 'Sign in to Claude Code.' });
    assert.deepEqual(await pending, before);
    assert.deepEqual(h.service.get(before.id), before);
    assert.deepEqual(h.upserts, [], 'no write or account event from the interrupted check');
    assert.equal(h.reported.length, 0, 'no sign-in work from the interrupted check');

    await h.service.check(before.id, true);
    assert.equal(h.service.get(before.id)!.state, 'needs_login');
    assert.deepEqual(h.reported.map((account) => account.id), [before.id], 'the same finding from a fresh check counts');
  });
}

test('resume clears only the sleep hold; checks and turn reports stay held until the restart pause ends', async (t) => {
  const h = plans();
  t.after(() => h.service.dispose());
  const parts = powerParts(h.service);
  const id = 'acc_claude';
  h.answers.set(id, { state: 'needs_login' });

  h.service.stopping('restart');
  afterPower('suspend', parts);
  afterPower('resume', parts);
  assert.equal((await h.service.check(id, true)).state, 'ok');
  h.cut();
  assert.equal(h.service.get(id)!.state, 'ok');
  assert.deepEqual(h.checks, [], 'no engine check starts during the remaining hold');
  assert.equal(h.reported.length, 0);

  h.service.stopping('restart', false);
  assert.equal((await h.service.check(id, true)).state, 'needs_login');
  assert.deepEqual(h.reported.map((account) => account.id), [id]);
});
