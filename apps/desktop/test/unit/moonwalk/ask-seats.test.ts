// Which model and account answer which question of a Moonwalk job.
// Owns: the pair the guard's proof was measured with, plans before keys, the stand-in, the lock and the one sentence when
// nobody can. Never: a real account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { account, entered } from '../models/harness.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { isPaidLock } from '../../../src/runtime/accounts/paid-lock.ts';
import { pickSeat, type MoonSeat } from '../../../src/runtime/moonwalk/ask-seats.ts';
import type { MoonRole } from '../../../src/runtime/moonwalk/types.ts';
import { company, plan } from './ask-company.ts';

const ROLES: MoonRole[] = ['work', 'check', 'second-check', 'pick-login'];
const said = (seat: MoonSeat) => `${seat.model.model} ${seat.effort} ${seat.way} ${seat.account.id}`;
const claude = plan('acc_claude', 'claude');
const codex = plan('acc_codex', 'codex');

function sentence(run: () => unknown): WorkforceError {
  try { run(); } catch (error) { assert.ok(error instanceof WorkforceError); return error; }
  assert.fail('a seat was given');
}

test('each role runs on exactly the model and effort it was tested with, on the plan before the key', async () => {
  const h = await company([entered('acc_key', 'anthropic'), claude, codex]);
  assert.deepEqual(ROLES.map((role) => said(pickSeat(h.services, role))), [
    'claude-sonnet-5-6 low plan acc_claude',
    'claude-sonnet-5-6 low plan acc_claude',
    'claude-haiku-5-5 medium plan acc_claude',
    'claude-haiku-5-5 none plan acc_claude',
  ]);
});

test('a check reuses the plan, not the effort of a previous login choice on the same model', async () => {
  const h = await company([claude]);
  const login = pickSeat(h.services, 'pick-login');
  assert.equal(pickSeat(h.services, 'second-check', new Set(), login).effort, 'medium');
});

test('both checks reject a plan that lost the required effort, even with a previous seat and a ChatGPT plan', async () => {
  const h = await company([claude, codex]);
  const first = pickSeat(h.services, 'check');
  const second = pickSeat(h.services, 'second-check');
  h.engine('claude').lists.set('claude', [
    { model: first.model.model, name: first.model.name, efforts: [] },
    { model: second.model.model, name: second.model.name, efforts: ['low', 'high'] },
  ]);
  await h.catalog.refresh({ force: true });
  for (const [role, last] of [['check', first], ['second-check', second]] as const) {
    const error = sentence(() => pickSeat(h.services, role, new Set(), last));
    assert.equal(error.code, 'unavailable');
    assert.equal(isPaidLock(error), false);
  }
});

test('when only a key supports the check effort it still needs paid access, and cannot change the effort either', async () => {
  const h = await company([claude, account('acc_key', 'anthropic', { secretId: 'sec_x' })], { paid: false });
  const sonnet = { model: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' };
  h.engine('claude').lists.set('claude', [{ ...sonnet, efforts: ['medium'] }]);
  await h.catalog.refresh({ force: true });
  assert.equal(isPaidLock(sentence(() => pickSeat(h.services, 'check'))), true);
  h.settings.update({ routing: { allowPaidFallback: true } });
  assert.equal(said(pickSeat(h.services, 'check')), 'claude-sonnet-5-6 low key acc_key');
  h.engine('anthropic').lists.set('anthropic', [{ ...sonnet, efforts: ['high'] }]);
  await h.catalog.refresh({ force: true });
  assert.equal(sentence(() => pickSeat(h.services, 'check')).code, 'unavailable');
});

test('a key the person entered runs the same models, also while paid use is off', async () => {
  const h = await company([entered('acc_key', 'anthropic')], { paid: false });
  assert.deepEqual(ROLES.map((role) => said(pickSeat(h.services, role))), [
    'claude-sonnet-5-6 low key acc_key',
    'claude-sonnet-5-6 low key acc_key',
    'claude-haiku-5-5 medium key acc_key',
    'claude-haiku-5-5 none key acc_key',
  ]);
});

test('with a ChatGPT plan alone its small model works and picks a login, and no check gets a stand-in', async () => {
  const h = await company([codex]);
  assert.equal(said(pickSeat(h.services, 'work')), 'gpt-6-luna low plan acc_codex');
  assert.equal(said(pickSeat(h.services, 'pick-login')), 'gpt-6-luna low plan acc_codex');
  for (const [role, model] of [['check', 'Claude Sonnet 5.6'], ['second-check', 'Claude Haiku 5.5']] as const) {
    const error = sentence(() => pickSeat(h.services, role));
    assert.equal(error.code, 'unavailable');
    assert.equal(error.message, `No account of this company can run ${model} right now, so this press could not be checked and was not made.`);
  }
});

test('a ChatGPT plan goes before a key for work and login, but never replaces the tested checks', async () => {
  const h = await company([codex, entered('acc_key', 'anthropic')]);
  assert.equal(said(pickSeat(h.services, 'work')), 'gpt-6-luna low plan acc_codex');
  assert.equal(said(pickSeat(h.services, 'pick-login')), 'gpt-6-luna low plan acc_codex');
  assert.equal(said(pickSeat(h.services, 'check')), 'claude-sonnet-5-6 low key acc_key');
  assert.equal(said(pickSeat(h.services, 'second-check')), 'claude-haiku-5-5 medium key acc_key');
});

test('without any account the agent gets one sentence and knows that nothing was pressed', async () => {
  const h = await company([]);
  const error = sentence(() => pickSeat(h.services, 'work'));
  assert.equal(error.message, 'No account of this company can run Claude Sonnet 5.6 or a small GPT model on a ChatGPT plan right now, so this step pressed nothing.');
  assert.equal(error.details?.moonwalk, 'no_account');
  assert.equal(isPaidLock(error), false);
});

test('a key nobody released stays locked while paid use is off, and the sentence says so', async () => {
  const h = await company([account('acc_key', 'anthropic', { secretId: 'sec_x' })], { paid: false });
  const error = sentence(() => pickSeat(h.services, 'check'));
  assert.match(error.message, /costs extra, and paid use is off in Settings/);
  assert.equal(isPaidLock(error), true);
});

test('the seat of the question before stays while it can run, and only then', async () => {
  const h = await company([claude, plan('acc_second', 'claude')]);
  const first = pickSeat(h.services, 'work');
  const second = pickSeat(h.services, 'work', new Set([first.account.id]));
  assert.notEqual(second.account.id, first.account.id);
  assert.equal(pickSeat(h.services, 'work', new Set(), second).account.id, second.account.id);
  h.accounts.markLimited(second.account.id, h.clock.now() + 60_000);
  assert.equal(pickSeat(h.services, 'work', new Set(), second).account.id, first.account.id);
});
