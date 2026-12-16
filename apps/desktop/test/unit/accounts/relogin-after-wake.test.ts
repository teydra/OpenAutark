// 3.1.167: after this PC starts, wakes or is online again, a plan found signed out waits for the login sync of the linked
// PCs that share it (their claim: all they had is here) – at most SYNC_WAIT_MS – and becomes sign-in work only while it is
// still signed out after one more check. Without a linked PC, or long after the wake, the work comes at once as before.
// Owns: these assertions only. Never: a real sync, CLI or timer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { Relogin, SYNC_WAIT_MS } from '../../../src/runtime/accounts/relogin.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Timers } from '../../../src/runtime/flow/timers.ts';

const SIGNED_OUT = { stop: 'error', text: '', error: { code: 'unavailable', message: 'Claude Code is not signed in.' } } as unknown as EngineTurnResult;
const TITLE = 'Sign in to Claude Max again';

function account(id: string, extra: Partial<Account> = {}): Account {
  return { id, provider: 'claude', label: 'Claude Max', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: true, createdAt: 0, ...extra };
}

class Timers1 implements Timers {
  armed: Array<{ fn: () => void; id: number }> = [];
  private seq = 0;
  set(fn: () => void) { const id = ++this.seq; this.armed.push({ fn, id }); return id; }
  clear(handle: unknown) { this.armed = this.armed.filter((timer) => timer.id !== handle); }
  fire() { const due = this.armed; this.armed = []; for (const timer of due) timer.fn(); }
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

function rig(options: { linked?: boolean; checkNow?: (id: string) => void } = {}) {
  const h = harness();
  const store = new Map([account('acc_a'), account('acc_b', { provider: 'codex', label: 'Codex work' })].map((item) => [item.id, item]));
  const checked: string[] = [];
  const service = {
    list: () => [...store.values()],
    get: (id: string) => store.get(id),
    markLimited: () => {},
    markUnavailable: (id: string, state: 'needs_login' | 'error') => {
      const current = store.get(id);
      if (!current || current.state === state) return false;
      const next = { ...current, state };
      store.set(id, next);
      h.bus.emit('account.upserted', next);
      return true;
    },
    checkNow: async (id: string) => { checked.push(id); options.checkNow?.(id); },
  };
  Object.assign(h.services, { accounts: service });
  h.org.add(agent('ag_boss', 'Mia', { mode: 'manager' }));
  const devices = new DevicesRepo(h.db);
  devices.upsert({ id: 'dev_here', name: 'desk', kind: 'pc', role: 'home', fingerprint: 'fp_here', addresses: [], caps: {}, status: 'online', self: true });
  if (options.linked !== false) devices.upsert({ id: 'dev_other', name: 'notebook', kind: 'pc', role: 'home', fingerprint: 'fp_other', addresses: [], caps: {}, status: 'online', self: false });
  const timers = new Timers1();
  const relogin = new Relogin({ services: () => h.services, timers });
  relogin.watch();
  const set = (id: string, patch: Partial<Account>) => { const next = { ...store.get(id)!, ...patch }; store.set(id, next); h.bus.emit('account.upserted', next); };
  const fail = (id: string) => recordAccountFailure({ accounts: service, clock: h.clock, notifications: h.services.notifications, relogin }, store.get(id)!, 'claude-x', SIGNED_OUT);
  const wake = () => { h.clock.advance(8 * 3600_000); for (const listener of h.powerListeners) listener('resume'); };
  const work = () => h.tasks.list({}).filter((task) => task.title === TITLE);
  return { ...h, store, relogin, timers, set, fail, wake, work, checked };
}

test('after a wake, a sign-out waits for the linked PC; the login it brings means no sign-in work at all', async () => {
  const r = rig();
  r.wake();
  assert.equal(r.fail('acc_a'), 'signed_out');
  assert.equal(r.work().length, 0, 'no task while the linked PC may still bring the login');
  r.set('acc_a', { state: 'ok' }); // the login sync wrote the newer login, its check signed the plan in again
  r.relogin.claimed('dev_other');
  r.clock.advance(SYNC_WAIT_MS);
  r.timers.fire();
  await settled();
  assert.equal(r.work().length, 0, 'nobody is woken for a sign-out the sync repaired');
});

test('the linked PC\'s claim ends the wait: the account is checked once more, then the work while still signed out', async () => {
  const r = rig();
  r.wake();
  r.fail('acc_a');
  assert.equal(r.work().length, 0);
  r.relogin.claimed('dev_other');
  await settled();
  assert.deepEqual(r.checked, ['acc_a'], 'checked after the check a login that arrived queued');
  assert.equal(r.work().length, 1, 'still signed out after the sync: one task');
});

test('a login that arrived with the claim signs the plan in during that check: no work', async () => {
  const r = rig({ checkNow: (id) => r.set(id, { state: 'ok' }) });
  r.wake();
  r.fail('acc_a');
  r.relogin.claimed('dev_other');
  await settled();
  assert.equal(r.work().length, 0);
});

test('a linked PC that never answers: the work comes after SYNC_WAIT_MS', async () => {
  const r = rig();
  r.wake();
  r.fail('acc_a');
  r.clock.advance(SYNC_WAIT_MS - 1000);
  assert.equal(r.work().length, 0);
  r.clock.advance(1000);
  r.timers.fire();
  await settled();
  assert.equal(r.work().length, 1);
});

test('the app start counts like a wake', async () => {
  const r = rig();
  r.fail('acc_a');
  assert.equal(r.work().length, 0, 'right after the start the linked PCs are not caught up yet');
  r.relogin.claimed('dev_other');
  await settled();
  assert.equal(r.work().length, 1);
});

test('no linked PC sharing the plan: the work comes at once, as before', () => {
  const r = rig({ linked: false });
  r.wake();
  r.fail('acc_a');
  assert.equal(r.work().length, 1);
});

test('a plan not shared with others still waits for the person\'s own PC, never for another person\'s (U14)', () => {
  const own = rig();
  own.set('acc_a', { thisPcOnly: true });
  own.wake();
  own.fail('acc_a');
  assert.equal(own.work().length, 0, 'the person\'s own PC may still bring the login');

  const other = rig({ linked: false });
  new DevicesRepo(other.db).upsert({ id: 'dev_her', name: 'hers', kind: 'pc', role: 'home', fingerprint: 'fp_her', addresses: [], caps: {}, status: 'online', self: false, personId: 'per_lena000001' });
  other.set('acc_a', { thisPcOnly: true });
  other.wake();
  other.fail('acc_a');
  assert.equal(other.work().length, 1);
});

test('a sign-out long after the wake comes at once, as before', () => {
  const r = rig();
  r.wake();
  r.relogin.claimed('dev_other');
  r.clock.advance(SYNC_WAIT_MS);
  r.fail('acc_a');
  assert.equal(r.work().length, 1);
});

test('after the claim, a sign-out in the same window comes at once; the next wake waits again', async () => {
  const r = rig();
  r.wake();
  r.relogin.claimed('dev_other');
  r.fail('acc_a');
  assert.equal(r.work().length, 1);
  r.wake();
  r.fail('acc_b');
  assert.equal(r.tasks.list({}).filter((task) => task.title === 'Sign in to Codex work again').length, 0, 'a new wake: the claim of before counts no more');
});
