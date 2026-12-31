// Which model and account answer which question of a Moonwalk job.
// Owns: who answers with whatever is connected, the effort of each role, a plan before a key, the lock and the one sentence when
// nobody can.
// Never: a real account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { account, entered, T0 } from '../models/harness.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { isPaidLock } from '../../../src/runtime/accounts/paid-lock.ts';
import { pickSeat, type MoonSeat } from '../../../src/runtime/moonwalk/ask-seats.ts';
import type { MoonRole } from '../../../src/runtime/moonwalk/types.ts';
import type { MoonwalkModel } from '../../../src/shared/model/moonwalk.ts';
import { company, plan } from './ask-company.ts';

const ROLES: MoonRole[] = ['work', 'help', 'pick-login'];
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
    'claude-haiku-5-5 low plan acc_claude',
    'claude-sonnet-5-6 low plan acc_claude',
    'claude-haiku-5-5 none plan acc_claude',
  ]);
});

test('a key the person entered runs the same models, also while paid use is off', async () => {
  const h = await company([entered('acc_key', 'anthropic')], { paid: false });
  assert.deepEqual(ROLES.map((role) => said(pickSeat(h.services, role))), [
    'claude-haiku-5-5 low key acc_key',
    'claude-sonnet-5-6 low key acc_key',
    'claude-haiku-5-5 none key acc_key',
  ]);
});

test('whatever is connected can work: who presses and who helps where it is stuck', async () => {
  const seats = async (...accounts: Parameters<typeof company>[0]) => {
    const h = await company(accounts);
    const who = (role: MoonRole) => { try { const { model, account } = pickSeat(h.services, role); return `${model.model} ${account.id}`; } catch { return 'nobody'; } };
    return { h, now: () => [who('work'), who('pick-login'), who('help')] };
  };
  const luna = (id: string) => [`gpt-6-luna ${id}`, `gpt-6-luna ${id}`, `gpt-6.1-sol ${id}`];
  assert.deepEqual((await seats(claude)).now(), ['claude-haiku-5-5 acc_claude', 'claude-haiku-5-5 acc_claude', 'claude-sonnet-5-6 acc_claude']);
  assert.deepEqual((await seats(entered('acc_openai', 'openai'))).now(), luna('acc_openai'));
  assert.deepEqual((await seats(codex)).now(), luna('acc_codex'));
  assert.deepEqual((await seats(entered('acc_xai', 'xai'))).now(), ['grok-4.7-mini acc_xai', 'grok-4.7-mini acc_xai', 'grok-4.7 acc_xai']);
  assert.deepEqual((await seats()).now(), ['nobody', 'nobody', 'nobody']);

  // Claude reaches its limit in the middle of a job: the next in line, and Claude again once it is free.
  const { h, now } = await seats(claude, codex, entered('acc_xai', 'xai'));
  h.accounts.markLimited('acc_claude', h.clock.now() + 60_000);
  assert.deepEqual(now(), luna('acc_codex'));
  h.accounts.markLimited('acc_codex', h.clock.now() + 60_000);
  assert.equal(now()[0], 'grok-4.7-mini acc_xai');
  h.clock.advance(61_000);
  assert.equal(now()[0], 'claude-haiku-5-5 acc_claude');
});

test('the share of a plan its owner keeps is not touched', async () => {
  const kept = plan('acc_codex', 'codex', { reservePercent: 31, limits: { readAt: T0, windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 70, resetsAt: T0 + 86_400_000 }] } });
  const h = await company([kept, entered('acc_xai', 'xai')]);
  assert.equal(pickSeat(h.services, 'work').account.id, 'acc_xai');
});

test('without any account the agent gets one sentence and knows that nothing was pressed', async () => {
  const h = await company([]);
  const error = sentence(() => pickSeat(h.services, 'work'));
  assert.equal(error.message, 'No connected AI account can run Moonwalk right now, so this step pressed nothing.');
  assert.equal(error.details?.moonwalk, 'no_account');
  assert.equal(isPaidLock(error), false);
});

test('a connected key presses with paid use off; a command line signed in with an API key stays locked, and the sentence says so', async () => {
  const keyed = await company([account('acc_key', 'anthropic', { secretId: 'sec_x' })], { paid: false });
  assert.equal(pickSeat(keyed.services, 'work').account.id, 'acc_key');
  const h = await company([plan('acc_cli', 'claude', { plan: 'api' })], { paid: false });
  const error = sentence(() => pickSeat(h.services, 'work'));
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

test('the model chosen in Settings presses first, Sol at Ultrafast speed over the key, and the usual list stands behind it', async () => {
  const key = entered('acc_openai', 'openai');
  const h = await company([claude, codex, key]);
  const extra = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'].map((model) => ({ model, name: model, efforts: ['low' as const, 'medium' as const], vision: true }));
  for (const engine of ['codex', 'openai'] as const) h.engine(engine).lists.set(engine, extra);
  await h.catalog.refresh({ force: true });
  const choose = (model: MoonwalkModel) => { h.settings.update({ moonwalk: { model } }); };
  const now = (last?: MoonSeat) => { const seat = pickSeat(h.services, 'work', undefined, last); return `${said(seat)}${seat.fast ? ' fast' : ''}`; };

  const before = pickSeat(h.services, 'work');
  assert.equal(now(), 'claude-haiku-5-5 low plan acc_claude');
  choose('sonnet');
  assert.equal(now(), 'claude-sonnet-5-6 low plan acc_claude');
  assert.equal(now(before), 'claude-sonnet-5-6 low plan acc_claude'); // Haiku from the question before does not stay in its place
  choose('astra');
  assert.equal(now(), 'gpt-6.3-astra low plan acc_codex');
  choose('sol');
  assert.equal(now(), 'gpt-6.2-sol low plan acc_openai fast');
  assert.equal(pickSeat(h.services, 'pick-login').model.model, 'gpt-6.2-sol');
  h.accounts.remove('acc_openai');
  assert.equal(now(), 'gpt-6.2-sol low plan acc_codex'); // the plan has no Ultrafast
  h.accounts.remove('acc_codex');
  assert.equal(now(before), 'claude-haiku-5-5 low plan acc_claude');
});
