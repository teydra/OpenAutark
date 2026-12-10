// A plan the provider refused for a payment problem (06.12.2026): the engines classify it (engines/billing.ts – Claude
// Code's 'billing_error' or narrow words, never "billing" alone or a used-up limit), accounts/failure.ts switches the
// account off with a 'billing' hold and its words (the switch of Settings › Models, AccountService.setHold), once a to-do,
// the hold survives a fresh read (migration 129, repo) and shows in app.status / accounts.update / the Settings row, and
// the next turn that succeeds on it clears the hold.
// Owns: these assertions only. Never: a real Claude Code binary, network or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { accountFailure, recordAccountFailure, recordAccountSuccess } from '../../../src/runtime/accounts/failure.ts';
import { holdState } from '../../../src/runtime/accounts/plan-hold.ts';
import { billingError, billingText } from '../../../src/runtime/engines/billing.ts';
import { orderText } from '../../../src/runtime/tools/builtin/account-steer.ts';
import { billingHint, stateLabel } from '../../../src/ui/settings/providers.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { turnInput } from '../engines/fakes.ts';
import { claudeAccount, claudeSetup } from '../engines/claude-fixture.ts';
import { setup as acpSetup } from '../engines/acp-fixture.ts';
import { harness, row } from './harness.ts';

const NOW = Date.UTC(2026, 11, 6, 20, 40);
const failed = (said: string) => ({ stop: 'error', text: '', error: billingError('Anthropic', said) }) as unknown as EngineTurnResult;

test('billing words: narrow phrases only – a used-up limit, "billing" alone or a billing period are no payment problem', () => {
  for (const yes of ['Your subscription is past due.', 'Your subscription has expired', 'Payment failed for your plan', 'Your card was declined', 'Please update your payment method', 'Subscription paused', 'billing_error: billing issue']) {
    assert.equal(billingText(yes), true, yes);
  }
  for (const no of ['You have reached your usage limit for this billing period', 'billing', 'API Error: 500', 'Payment', '', undefined]) {
    assert.equal(billingText(no), false, String(no));
  }
  const error = billingError('Anthropic', 'Your subscription is past due – contact person@example.test\nsecond line');
  assert.equal(error.code, 'unavailable');
  assert.deepEqual(error.details, { billing: true, said: 'Your subscription is past due – contact [address]' }, 'one line, no address');
  assert.equal(accountFailure(failed('Payment failed')), 'billing', 'before the sign-in words, which "account" could match');
});

test('claude: billing_error (or the words in a failed result) ends the turn unavailable with details.billing', async () => {
  const structured = claudeSetup({ turn: (_call, session) => [
    { type: 'assistant', error: 'billing_error', message: { id: 'm', content: [{ type: 'text', text: 'Request failed' }] } },
    { type: 'result', subtype: 'success', is_error: true, result: 'Request failed', session_id: session },
  ] });
  const one = await structured.engine.run(turnInput({ model: 'claude-opus-5-5', account: claudeAccount() }).input);
  assert.equal(one.stop, 'error');
  assert.equal(one.error?.details?.billing, true);
  assert.match(one.error!.message, /^Anthropic refused this plan for a payment problem \(billing\)/);
  assert.equal(accountFailure(one), 'billing');

  const words = claudeSetup({ turn: (_call, session) => [{ type: 'result', subtype: 'success', is_error: true, result: 'API Error: Your subscription is past due.', session_id: session }] });
  assert.equal((await words.engine.run(turnInput({ model: 'claude-opus-5-5', account: claudeAccount() }).input)).error?.details?.billing, true);

  const other = claudeSetup({ turn: (_call, session) => [{ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 500', session_id: session }] });
  assert.equal((await other.engine.run(turnInput({ model: 'claude-opus-5-5', account: claudeAccount() }).input)).error?.details?.billing, undefined);
});

test('a payment problem switches the plan off with its hold, once a to-do; a turn that works again clears the hold', () => {
  const h = harness();
  h.repo.save(row('acc_plan', { provider: 'claude', auth: 'cli', label: 'Claude Code', state: 'ok', enabled: true }));
  const notes: Array<{ title: string; body?: string }> = [];
  const deps = { accounts: h.service, clock: { now: () => NOW }, notifications: { notify: (note: { title: string; body?: string }) => { notes.push(note); } } };
  const result = failed('Your subscription is past due.');

  assert.equal(recordAccountFailure(deps as never, h.service.get('acc_plan')!, 'claude-opus-5-5', result), 'billing');
  const held = h.service.get('acc_plan')!;
  assert.deepEqual([held.enabled, held.state], [false, 'disabled'], 'the same switch as Settings › Models: routing skips it');
  assert.deepEqual(held.hold, { reason: 'billing', since: NOW, message: 'Your subscription is past due.' });
  assert.deepEqual(h.repo.get('acc_plan')!.hold, held.hold, 'kept in the row');
  assert.equal(notes.length, 1);
  assert.match(notes[0]!.title, /^Payment problem: Claude Code is switched off$/);
  recordAccountFailure(deps as never, h.service.get('acc_plan')!, 'claude-opus-5-5', result);
  assert.equal(notes.length, 1, 'switched off already: no second to-do');

  assert.match(holdState(held, NOW)!, /^switched off: payment problem \(billing\) since .+ – Your subscription is past due\.$/, 'app.status');
  assert.match(orderText([held], {}, NOW), /switched off: payment problem \(billing\)/, 'accounts.update');
  assert.equal(stateLabel(held, NOW), 'Off: payment problem', 'the Settings chip');
  assert.match(billingHint(held)!, /The provider said: "Your subscription is past due\."/);

  h.service.update('acc_plan', { enabled: true }); // the person paid and switched it on
  assert.ok(h.service.get('acc_plan')!.hold, 'the hold stays until a turn works');
  assert.equal(billingHint(h.service.get('acc_plan')!), undefined, 'switched on: no hint');
  recordAccountSuccess(deps, { id: 'acc_plan' });
  const back = h.service.get('acc_plan')!;
  assert.deepEqual([back.enabled, back.hold, h.repo.get('acc_plan')!.hold], [true, undefined, undefined]);

  recordAccountFailure(deps as never, back, 'claude-opus-5-5', result);
  assert.equal(notes.length, 2, 'refused again after switching on: off again, a new to-do');
});

test('a CLI notice of a missing licence holds the plan: no cooling, one to-do naming the licence (10.12.2026)', async () => {
  const notice = '\u26A0 You do not have a valid license of this product. Please contact your administrator to request a license. (#3501)';
  const { engine } = acpSetup({ onPrompt: (t) => { t.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: notice } }); t.end(); } });
  const result = await engine.run(turnInput().input);
  await engine.dispose();

  const h = harness();
  h.repo.save(row('acc_acp', { provider: 'antigravity', auth: 'cli', label: 'Antigravity', state: 'ok', enabled: true }));
  const notes: Array<{ title: string; body?: string }> = [];
  const deps = { accounts: h.service, clock: { now: () => NOW }, notifications: { notify: (note: { title: string; body?: string }) => { notes.push(note); } } };
  recordAccountFailure(deps as never, h.service.get('acc_acp')!, 'default', result);
  recordAccountFailure(deps as never, h.service.get('acc_acp')!, 'default', result); // a second turn that ran beside it

  const held = h.service.get('acc_acp')!;
  assert.deepEqual([held.enabled, held.state, held.coolingUntil], [false, 'disabled', undefined], 'held, not cooling: routing does not pick it again');
  assert.deepEqual([held.hold?.reason, held.hold?.why, h.repo.get('acc_acp')!.hold?.why], ['billing', 'licence', 'licence']);
  assert.match(held.hold!.message!, /^You do not have a valid license of this product\..+\(#3501\)$/);
  assert.deepEqual(notes.map((note) => note.title), ['No valid licence: Antigravity is switched off']);
  assert.match(notes[0]!.body!, /for lack of a valid licence for this account.+ Sign in with an account that has a licence, or ask whoever manages it, then switch it on again in Settings › Models\./);
  assert.match(holdState(held, NOW)!, /^switched off: no valid licence for this account since /, 'app.status');
  assert.match(orderText([held], {}, NOW), /switched off: no valid licence for this account/, 'accounts.update');
  assert.equal(stateLabel(held, NOW), 'Off: no licence', 'the Settings chip');
  assert.match(billingHint(held)!, /refused this plan for lack of a valid licence.+The provider said: .+\. Sign in with an account that has a licence/);
});

test('a switch-off by the person is no hold: setHold never clears or marks a plan it did not hold', () => {
  const h = harness();
  h.repo.save(row('acc_off', { provider: 'codex', auth: 'cli', state: 'disabled', enabled: false }));
  assert.equal(h.service.setHold('acc_off', { reason: 'billing', since: NOW }), false, 'already off by the person');
  assert.equal(h.service.get('acc_off')!.hold, undefined);
  assert.equal(stateLabel(h.service.get('acc_off')!, NOW), 'Switched off');
  assert.equal(h.service.setHold('acc_off'), false, 'nothing to clear');
});

test('migration 129: accounts get a hold column, rows before it read without a hold', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 128 });
  db.run("INSERT INTO accounts (id, provider, label, auth, state, priority, enabled, detected, created_at) VALUES ('acc_old', 'codex', 'Codex', 'cli', 'ok', 0, 1, 0, 1)");
  migrate(db);
  const columns = db.all<{ name: string }>('PRAGMA table_info(accounts)').map((column) => column.name);
  assert.ok(columns.includes('hold'));
  assert.equal(db.get<{ hold: string | null }>("SELECT hold FROM accounts WHERE id = 'acc_old'")!.hold, null);
});
