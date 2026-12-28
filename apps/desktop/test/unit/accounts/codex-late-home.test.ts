// A Codex turn and check still belong to their original login folder, even when the account id stays.
// Only synthetic accounts and readings. The two servers' pushes are exercised in engines/codex-moved-home.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { accountWatch } from '../../../src/runtime/agents/account-watch.ts';
import { recordAccountFailure, recordAccountSuccess } from '../../../src/runtime/accounts/failure.ts';
import { isPaidLock } from '../../../src/runtime/accounts/paid-lock.ts';
import { ACCOUNTS, harness, row } from './harness.ts';

const reading = (usedPercent: number, readAt: number) => ({ readAt, windows: [{ name: '5h', windowMinutes: 300, usedPercent }] });
const full = reading(100, 2);

function plan(t: TestContext) {
  const h = harness();
  t.after(async () => { await h.service.dispose(); h.db.close(); });
  const old = row('acc_plan', { provider: 'codex', auth: 'cli', home: path.join(ACCOUNTS, 'a'), limits: reading(20, 1) });
  const moved = { ...old, home: path.join(ACCOUNTS, 'b'), limits: reading(25, 1) };
  h.repo.save(old);
  return { ...h, old, moved, current: () => h.service.get(old.id)! };
}

test('a late Codex push cannot replace the new reading, but still stops the original turn from using paid extra usage', (t) => {
  const h = plan(t);
  let cuts = 0;
  const watch = accountWatch({ accounts: h.service, clock: h.clock } as never, { account: h.old, model: 'gpt-test' }, {
    cutPaid(error) { assert.ok(isPaidLock(error)); cuts++; }, cutSwitchedOff() { assert.fail(); },
  });
  h.repo.save(h.moved);
  h.service.updateLimits(h.old.id, full, h.old); // the server's own callback
  assert.equal(h.current().limits?.windows[0].usedPercent, 25);
  watch.limits(full); // the same report reaches the running turn
  assert.equal(cuts, 1);
  assert.equal(h.current().limits?.windows[0].usedPercent, 25);
  assert.equal(h.upserts.length, 0);
  h.service.updateLimits(h.old.id, full, { ...h.moved, home: h.moved.home + path.sep });
  assert.equal(h.current().limits?.windows[0].usedPercent, 100, 'the current server can still report');
});

test('a Codex check that began before the move returns the current account without storing a sign-out or quota', async (t) => {
  const h = plan(t);
  h.answers.set(h.old.id, { state: 'needs_login', limits: full });
  const check = h.service.check(h.old.id);
  assert.deepEqual(h.checks, [h.old.id]);
  h.repo.save(h.moved);
  const fresh = h.current();
  assert.deepEqual(await check, fresh);
  assert.deepEqual(h.current(), fresh);
  assert.equal(h.upserts.length, 0);
});

test('a late limit still explains a failed turn but cannot cool the new login; success cannot lift its hold', (t) => {
  const h = plan(t);
  const deps = { accounts: h.service, clock: h.clock };
  h.repo.save(h.moved);
  assert.equal(recordAccountFailure(deps, h.old, 'gpt-test', { text: '', stop: 'limit' }), 'limit');
  assert.equal(h.current().state, 'ok');
  h.service.setHold(h.old.id, { reason: 'billing', since: 1 });
  recordAccountSuccess(deps, h.old);
  assert.ok(h.current().hold);
  recordAccountSuccess(deps, h.moved);
  assert.equal(h.current().hold, undefined);
});
