// Einfach-Runde 2 point 3 – no turn without a usable account, one gate, one wait (agents/dispatch-gate.ts, the dispatcher's
// pump and split lanes; accounts/failure.ts turnAccountUsable / turnAccountFreeAt). The two log examples of 30.11.2026:
//  - company-2: the morning round woke 11 agents at 06:00 on "Claude Code 2 used up until 15:59" and ran 11 failing turns
//    again at 06:02, 06:06, 06:14 and 06:30 – now no turn starts before the lock ends or an account event;
//  - company-5: one agent's mail ran 151 times in three days, 30 minutes apart, on "No model is connected" – now the
//    chat-free run makes no attempt at all until an account can run it.
// Also: the gate takes exactly what routing takes (a model's own window, no listed model, a model that stands in), held work
// says so once where a person waits (22.12.2026, agents/held-line.ts), an account event hands the held back at once, a turn that
// met an outage puts its wake back due at once (one way back; a failure with an account still usable waits the doubling
// pause) and a chat that moved on drops it, a split lane waits at the same gate.
// Owns: these assertions only. Never: real engines, routing or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, FakeTimers } from '../chat/harness.ts';
import { account } from '../models/harness.ts';
import { flush, openWakes, setup } from './fakes.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { turnAccountFreeAt, turnAccountUsable } from '../../../src/runtime/accounts/failure.ts';
import { NO_MODEL_MESSAGE } from '../../../src/runtime/routing/unfit.ts';
import { openWorkOf } from '../../../src/runtime/rpc/handlers/org.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import type { AccountService, ModelCatalog, SplitService } from '../../../src/runtime/contracts.ts';
import type { Account, EngineId, ModelInfo } from '../../../src/shared/model/providers.ts';

const HOUR = 3600_000;
const MIN = 60_000;

const model = (id: string, provider: Account['provider'], name: string, patch: Partial<ModelInfo> = {}): ModelInfo =>
  ({ id, provider, model: name, engine: provider, name, available: true, accounts: [], ...patch }) as unknown as ModelInfo;
const usedUp = (reset: number, name = 'weekly') => ({ limits: { windows: [{ name, usedPercent: 100, resetsAt: reset }] } }) as Partial<Account>;

/** The dispatcher test setup with a gate that reads `accounts` and `models`, its one timer on fake timers. */
function rig(agents: number | string[] = ['ag_tom']) {
  const h = setup();
  const ids = typeof agents === 'number' ? Array.from({ length: agents }, (_, i) => `ag_${i + 1}`) : agents;
  for (const id of ids) h.org.add(agent(id, id.slice(3)));
  const state = { accounts: [] as Account[], models: [model('claude:sonnet', 'claude', 'claude-sonnet-5'), model('codex:sol', 'codex', 'gpt-6.1-sol')] };
  h.services.accounts = { list: () => state.accounts, candidates: (engine: EngineId, name?: string) => selectCandidates(state.accounts, engine, h.clock.now(), name) } as unknown as AccountService;
  h.services.catalog = { list: () => state.models } as unknown as ModelCatalog;
  // The fake plans carry no quota reading: these tests consent to paid use; the cost lock's own test switches it off.
  const paid: { allowed: boolean; work?: string } = { allowed: true };
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, routing: { allowPaidFallback: paid.allowed, work: paid.work } }) } as unknown as typeof h.services.settings;
  const gateTimers = new FakeTimers();
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor: h.executor, timers: gateTimers });
  h.services.dispatcher = dispatcher;
  /** A monitor reading or a sign-in: the account changed. */
  const upsert = (next: Account[]) => { state.accounts = next; for (const item of next) h.bus.emit('account.upserted', item); };
  return { ...h, ids, state, gateTimers, dispatcher, upsert, paid };
}

test('company-2: the 11-agent morning round on a used-up plan starts no turn before the lock ends or an account event', async () => {
  const h = rig(11);
  const reset = h.clock.now() + 10 * HOUR; // "Claude Code 2 used up until 15:59", the round at 06:00
  h.state.accounts = [account('acc_cc2', 'claude', { label: 'Claude Code 2', ...usedUp(reset) })];
  h.dispatcher.start();
  for (const id of h.ids) h.wakes.wake({ agentId: id, reason: 'schedule', note: 'Morning round', coalesceKey: 'morning' });
  await flush();
  assert.equal(h.executor.calls.length, 0, 'no turn at 06:00');
  assert.ok(openWakes(h.db).every((row) => row.claimed_at === null), 'nothing claimed: the wakes stay due');
  assert.equal(h.gateTimers.only().ms, 10 * HOUR, 'one timer, to the moment the plan is free again');

  for (const minutes of [2, 4, 8, 16]) { // 06:02, 06:06, 06:14, 06:30: the old retries; now readings and pumps change nothing
    h.clock.advance(minutes * MIN);
    h.upsert([account('acc_cc2', 'claude', { label: 'Claude Code 2', ...usedUp(reset) })]);
    for (const id of h.ids) h.dispatcher.pump(id);
    await flush();
  }
  assert.equal(h.executor.calls.length, 0, 'still no turn');
  assert.ok(openWakes(h.db).every((row) => row.claimed_at === null));
  assert.equal(h.db.get<{ n: number }>('SELECT MAX(attempts) AS n FROM wakes')?.n, 0, 'no attempt spent');

  h.clock.set(reset);
  h.gateTimers.fire(); // the lock ends
  await flush();
  assert.equal(h.executor.calls.length, 11, 'every held agent runs the moment the plan is free');
  assert.deepEqual(new Set(h.executor.calls.map((call) => call.request.agentId)), new Set(h.ids));
  assert.equal(h.gateTimers.pending.length, 0);
  await h.dispatcher.stop();
});

test('company-2: an account event before the lock ends hands the held agents back at once', async () => {
  const h = rig(3);
  h.state.accounts = [account('acc_cc2', 'claude', usedUp(h.clock.now() + 10 * HOUR))];
  h.dispatcher.start();
  for (const id of h.ids) h.wakes.wake({ agentId: id, reason: 'schedule', note: 'Morning round', coalesceKey: 'morning' });
  await flush();
  assert.equal(h.executor.calls.length, 0);
  h.upsert([account('acc_cc2', 'claude', usedUp(h.clock.now() + 10 * HOUR)), account('acc_codex', 'codex')]); // Codex signed in
  await flush();
  assert.equal(h.executor.calls.length, 3);
  await h.dispatcher.stop();
});

test('company-5: the chat-free mail run makes no attempt every 30 minutes – none at all until an account can run it', async () => {
  const h = rig(['ag_pm']);
  const start = h.clock.now();
  // "No model is connected": Claude signed out, Codex used up for days – nothing routing could take.
  h.state.accounts = [account('acc_claude', 'claude', { state: 'needs_login' }), account('acc_codex', 'codex', usedUp(start + 5 * 24 * HOUR))];
  h.dispatcher.start();
  h.wakes.wake({ agentId: 'ag_pm', reason: 'event', note: 'New mail in pm@example.test: 1 new message.', origin: { source: 'app:mail', label: 'New mail in pm@example.test' } });
  await flush();
  for (let step = 0; step < 3 * 48; step++) { // three days, every 30 minutes (the old retry cadence) a reading and a pump
    h.clock.advance(30 * MIN);
    h.upsert(h.state.accounts);
    h.dispatcher.pump('ag_pm');
    await flush();
  }
  assert.equal(h.executor.calls.length, 0, '0 attempts instead of 151');
  assert.equal(h.db.get<{ n: number }>("SELECT attempts AS n FROM wakes WHERE agent_id = 'ag_pm'")?.n, 0);
  assert.equal(h.gateTimers.only().ms, 5 * 24 * HOUR, 'one timer, armed once at the hold, waits for Codex\'s reset');

  h.upsert([account('acc_claude', 'claude'), h.state.accounts[1]!]); // signed in again
  await flush();
  assert.equal(h.executor.calls.length, 1, 'it runs once an account can run it');
  assert.equal(h.executor.last().request.reason, 'event');
  await h.dispatcher.stop();
});

test('the gate takes exactly what routing takes: an available model on an account healthy for that model', () => {
  const now = Date.UTC(2026, 10, 30, 6);
  const sonnet = model('claude:sonnet', 'claude', 'claude-sonnet-5');
  const opus = model('claude:opus', 'claude', 'claude-opus-5-5');
  const plan = account('acc_cc', 'claude', usedUp(now + 3 * HOUR, 'weekly-opus'));
  assert.equal(turnAccountUsable([plan], now, [sonnet, opus]), true, 'a model\'s own window keeps only that model away');
  assert.equal(turnAccountUsable([plan], now, [opus]), false, 'its only listed model is used up');
  assert.equal(turnAccountFreeAt([plan], now, [opus]), now + 3 * HOUR);
  assert.equal(turnAccountUsable([account('acc_cc', 'claude')], now, []), false, 'a healthy account with no listed model runs nothing (routing: "No model is connected")');
  assert.equal(turnAccountUsable([account('acc_cc', 'claude')], now, [{ ...sonnet, available: false }]), false);
  assert.equal(turnAccountUsable([account('acc_key', 'openrouter')], now, [model('openrouter:x', 'openrouter', 'x', { engine: 'compatible' } as Partial<ModelInfo>)]), true, 'an HTTP key');
  assert.equal(turnAccountUsable([account('acc_local', 'ollama')], now, [model('ollama:q', 'ollama', 'qwen', { engine: 'compatible' } as Partial<ModelInfo>)]), true, 'a local engine');
  assert.equal(turnAccountUsable([account('acc_b', 'claude')], now, [{ ...sonnet, accounts: ['acc_a'] }]), false, 'the catalog names its accounts');
  assert.equal(turnAccountUsable([account('acc_off', 'claude', { enabled: false })], now, [sonnet]), false, 'switched off');
  assert.equal(turnAccountUsable([account('acc_media', 'elevenlabs')], now, [model('el:v', 'elevenlabs', 'v', { engine: 'compatible' } as Partial<ModelInfo>)]), false, 'media-only runs no turn');
  assert.equal(turnAccountFreeAt([account('acc_cc', 'claude', { state: 'needs_login', coolingUntil: now + HOUR })], now, [sonnet]), undefined, 'signed out frees by no clock');
  assert.equal(turnAccountFreeAt([account('acc_cc', 'claude', { state: 'cooling', coolingUntil: now + HOUR })], now, [sonnet]), now + HOUR);
});

test('held work says so once in the chat, in the system\'s words with what to do – not at every message, no bubble of the agent; both lines run in one turn once the plan is free', async () => {
  const h = rig();
  h.state.accounts = [account('acc_cc2', 'claude', { label: 'Claude Code 2', ...usedUp(h.clock.now() + 7 * HOUR) })];
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'Summarize the report', authorId: 'human' });
  h.tasks.create({ conversationId: chat.id, title: 'Export', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human' });
  await flush();
  h.chats.send({ conversationId: chat.id, body: 'And the appendix', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 0);
  const lines = h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.meta.status?.details?.noModel !== undefined);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!.body, /^tom cannot answer yet\. .*Claude Code 2 used up until .+\. Sign in to or connect another account in Settings → Models\. The answer follows by itself as soon as a model can run\.$/i);
  assert.deepEqual(h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.authorId === 'ag_tom'), [], 'the agent itself said nothing');
  h.upsert([account('acc_cc2', 'claude')]);
  await flush();
  assert.equal(h.executor.calls.length, 1, 'it runs the moment the plan is free');
  await h.dispatcher.stop();
});

test('several held agents in one chat share one line, and a second message adds none', async () => {
  const h = rig(['ag_tom', 'ag_eva', 'ag_ben']);
  h.state.accounts = [account('acc_cc2', 'claude', { label: 'Claude Code 2', ...usedUp(h.clock.now() + 7 * HOUR) })];
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_eva', 'ag_ben'], createdBy: 'human' });
  const held = () => h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.meta.status?.details?.noModel !== undefined);
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'What is open for each of you?', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 0);
  assert.equal(held().length, 1);
  const [, a, b, c] = /^(\w+), (\w+) and (\w+) cannot answer yet\. .*Claude Code 2 used up until /.exec(held()[0]!.body) ?? [];
  assert.deepEqual([a, b, c].sort(), ['ben', 'eva', 'tom']);
  h.chats.send({ conversationId: chat.id, body: 'And what is next?', authorId: 'human' });
  await flush();
  assert.equal(held().length, 1);
  await h.dispatcher.stop();
});

test('a pause of a few minutes says nothing in the chat: the turn goes on by itself', async () => {
  const h = rig();
  h.state.accounts = [account('acc_cc', 'claude', { state: 'cooling', coolingUntil: h.clock.now() + 3 * MIN })];
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'Summarize the report', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 0);
  assert.equal(h.chats.messages(chat.id, { limit: 50 }).some((message) => message.meta.status?.details?.noModel !== undefined), false);
  h.clock.advance(3 * MIN);
  h.gateTimers.fire();
  await flush();
  assert.equal(h.executor.calls.length, 1);
  await h.dispatcher.stop();
});

test('2.1.112: work that waited for a chosen model without a plan (before the update) runs at the start, on a model that stands in', async () => {
  const h = rig();
  Object.assign(h.paid, { allowed: false, work: 'claude:sonnet' });
  const week = { readAt: h.clock.now(), windows: [{ name: 'week', usedPercent: 10 }] };
  h.state.accounts = [account('acc_cc', 'claude', { state: 'needs_login' }), account('acc_codex', 'codex', { limits: week } as Partial<Account>)];
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.chats.send({ conversationId: chat.id, body: 'Summarize the report', authorId: 'human' });
  h.wakes.wake({ agentId: 'ag_tom', reason: 'message', conversationId: chat.id });
  h.clock.advance(3 * 24 * HOUR); // days on the old version
  h.dispatcher.start();
  await flush();
  assert.equal(h.executor.calls.length, 1);
  assert.equal(h.chats.messages(chat.id, { limit: 50 }).some((message) => message.meta.status?.details?.noModel !== undefined), false, 'nothing held: no line');
  await h.dispatcher.stop();
});

test('one way back: a turn that met an account outage puts its wake back due at once with its restart line; the gate holds it until an account is free', async () => {
  const h = rig();
  h.state.accounts = [account('acc_cc', 'claude')];
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'Summarize the report', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 1);
  h.state.accounts = [account('acc_cc', 'claude', usedUp(h.clock.now() + 4 * HOUR))]; // the turn hit the limit (accounts/failure.ts recorded it)
  const restart = 'My last turn hit the plan\'s limit at 09:00. I am running again after the limit reset.';
  h.executor.last().finish({ status: 'interrupted', error: 'The usage limit of this account was reached.', wait: { note: restart } });
  await flush();
  const [row] = h.db.all<{ due_at: number; note: string; attempts: number; claimed_at: number | null }>('SELECT due_at, note, attempts, claimed_at FROM wakes');
  assert.deepEqual([row!.due_at, row!.attempts, row!.claimed_at], [h.clock.now(), 1, null], 'back under its own key, due at once – no retry tick');
  assert.equal(row!.note, restart);
  h.dispatcher.pump('ag_tom');
  await flush();
  assert.equal(h.executor.calls.length, 1, 'due, but held: no account can run it');
  h.clock.advance(4 * HOUR);
  h.gateTimers.fire();
  await flush();
  assert.equal(h.executor.calls.length, 2, 'the reset runs it at once');
  assert.deepEqual(h.executor.last().request.notes.map((note) => note.text), [restart], 'the turn reads what went wrong');
  await h.dispatcher.stop();
});

test('a failure while an account can still run the agent (a timeout) waits the doubling pause – no loop', async () => {
  const h = rig();
  h.state.accounts = [account('acc_cc', 'claude')];
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'Summarize the report', authorId: 'human' });
  await flush();
  h.executor.last().finish({ status: 'failed', error: 'Engine timed out.', wait: { note: 'My last turn stopped: Claude Code timed out at 09:00. I run again with the same context.' } });
  await flush();
  const [row] = h.db.all<{ due_at: number }>('SELECT due_at FROM wakes');
  assert.equal(row!.due_at - h.clock.now(), MIN);
  assert.equal(h.executor.calls.length, 1);
  await h.dispatcher.stop();
});

test('keeps what redelivery knew: a chat that moved on drops the wake that went back; a failure the person must see ends it', async () => {
  const h = rig();
  h.state.accounts = [account('acc_cc', 'claude')];
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  const line = h.chats.send({ conversationId: chat.id, body: 'Summarize the report', authorId: 'human' });
  await flush();
  h.executor.last().finish({ status: 'failed', wait: { note: 'My last turn stopped: Claude Code was not reachable at 09:00. I run again with the same context.' } });
  await flush();
  assert.equal(openWakes(h.db).length, 1);
  h.chats.markRead(chat.id, 'ag_tom', line.seq); // the person pressed Retry meanwhile and that turn read the chat
  h.clock.advance(MIN);
  h.dispatcher.pump('ag_tom');
  await flush();
  assert.equal(h.executor.calls.length, 1, 'nothing unseen: no paid turn');
  assert.equal(openWakes(h.db).length, 0, 'dropped');

  h.chats.send({ conversationId: chat.id, body: 'Export it', authorId: 'human' });
  await flush();
  h.executor.last().finish({ status: 'failed', error: 'A tool ran whose effect is unknown.' }); // no wait: the bubble and Retry are the person's
  await flush();
  // 04.12.2026: never repeated blindly – only the agent's check-in looks again, after half an hour (runtime/idle)
  assert.deepEqual(openWakes(h.db), [], 'nothing comes back by itself');
  await h.dispatcher.stop();
});

test('09.12.2026 (task 3.4.32): a model server on this PC that does not answer is "not running" – no model is connected, yet the banner must not say none is set up', async () => {
  const h = rig();
  h.state.models = [];
  h.state.accounts = [account('acc_local', 'ollama', { label: 'Ollama', state: 'unreachable' })];
  h.dispatcher.start();
  h.tasks.create({ title: 'Write three jobs', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human' });
  await flush();
  const held = openWorkOf(h.services).find((entry) => entry.agentId === 'ag_tom')?.held;
  assert.equal(held?.notRunning, 'Ollama');
  assert.equal(held?.why, 'Ollama not running');
  assert.equal(held?.busy, undefined);
  h.state.accounts = [];
  assert.equal(h.dispatcher.heldWork('ag_tom')?.notRunning, undefined, 'no account at all: nothing is "not running" – set one up');
  await h.dispatcher.stop();
});

test('"Working forever": held work says why in the open list, at once, and the moment a model is back it runs and the word goes', async () => {
  const h = rig();
  // The model server is gone after setup: its account cools down, a second one fails its check, the model is still listed.
  const down = h.clock.now() + 5 * MIN;
  h.state.models = [model('ollama:q', 'ollama', 'qwen', { engine: 'compatible', accounts: ['acc_local'] } as Partial<ModelInfo>)];
  h.state.accounts = [account('acc_local', 'ollama', { label: 'Ollama', state: 'cooling', coolingUntil: down })];
  let told = 0;
  h.bus.on('agent.activity', () => { told++; });
  h.dispatcher.start();
  const before = told;
  h.tasks.create({ title: 'Write three jobs', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 0);
  assert.ok(told > before, 'the windows hear of it without any account event');
  const held = openWorkOf(h.services).find((entry) => entry.agentId === 'ag_tom')?.held;
  assert.match(held?.why ?? '', /^Waiting for qwen: Ollama paused until /);
  assert.equal(held?.until, down);
  assert.equal(held?.busy, true, '09.12.2026: a model IS set up and only pauses – the banner says slow or busy, not "no model"');

  h.state.accounts = [account('acc_local', 'ollama', { label: 'Ollama', state: 'error', checkMessage: 'The server is not reachable.' })];
  h.upsert(h.state.accounts);
  await flush();
  const taskIds = held!.taskIds;
  assert.deepEqual(h.dispatcher.heldWork('ag_tom'), { why: 'Waiting for qwen: Ollama failing: The server is not reachable', taskIds }, 'broken: no time frees it');

  h.state.models = [];
  h.state.accounts = [];
  assert.deepEqual(h.dispatcher.heldWork('ag_tom'), { why: NO_MODEL_MESSAGE, taskIds }, 'nothing connected at all (no `busy`)');

  const heard = told;
  h.state.models = [model('claude:sonnet', 'claude', 'claude-sonnet-5')];
  h.upsert([account('acc_cc', 'claude')]); // the person added a model
  await flush();
  assert.equal(h.executor.calls.length, 1, 'it runs by itself');
  assert.ok(told > heard);
  assert.equal(h.dispatcher.heldWork('ag_tom'), undefined);
  assert.equal(openWorkOf(h.services).some((entry) => entry.held), false);
  h.executor.last().finish();
  await flush();
  await h.dispatcher.stop();
});

test('08.12.2026: an agent with nothing due is not said to wait; paid use off is said as such', async () => {
  const h = rig();
  h.state.accounts = [];
  h.dispatcher.start();
  h.dispatcher.pump('ag_tom');
  await flush();
  assert.equal(h.dispatcher.heldWork('ag_tom'), undefined, 'held at the gate, but no work waits');

  h.paid.allowed = false;
  h.state.accounts = [account('acc_cli', 'codex', { plan: 'api' })]; // the CLI is signed in with an API key
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  await flush();
  assert.deepEqual(h.dispatcher.heldWork('ag_tom'), { why: 'Waiting for gpt-6.1-sol: only paid use could run it, and it is switched off.', taskIds: [], paid: true });
  await h.dispatcher.stop();
});

test('22.12.2026: a connected key no person entered waits for their yes – the chat names the one click, not the paid switch', async () => {
  const h = rig();
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.paid.allowed = false;
  h.state.models = [model('anthropic:sonnet', 'anthropic', 'claude-sonnet-5')];
  h.state.accounts = [account('acc_key', 'anthropic', { label: 'Anthropic', auth: 'api_key', secretId: 'sec_1' })];
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'Is it ready?', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 0, 'nothing is billed on it');
  const notes = h.chats.messages(chat.id, { limit: 10 }).filter((line) => line.meta.status?.details?.noModel !== undefined);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!.body, /only paid use could run it.* In Settings → Models, choose "Let agents use it" at the key or connect another account\. The answer follows by itself/);
  h.upsert([account('acc_key', 'anthropic', { label: 'Anthropic', auth: 'api_key', secretId: 'sec_1', personKey: 'sec_1' })]); // the click
  await flush();
  assert.equal(h.executor.calls.length, 1, 'the answer follows by itself');
  h.executor.last().finish();
  await flush();
  await h.dispatcher.stop();
});

test('08.12.2026: only the tasks whose due work the gate holds wait – a blocked wake of its own marks none', async () => {
  const h = rig();
  h.state.accounts = [];
  h.dispatcher.start();
  const task = (title: string) => h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human' });
  const idle = task('Open, nothing due');
  await flush();
  h.wakes.cancel('ag_tom', { taskId: idle.id });
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  await flush();
  assert.deepEqual(h.dispatcher.heldWork('ag_tom')?.taskIds, [], 'due work on no task');

  const due = task('Write three jobs');
  const later = task('Check next week');
  await flush();
  h.wakes.cancel('ag_tom', { taskId: later.id });
  h.wakes.wake({ agentId: 'ag_tom', reason: 'review', taskId: later.id, dueAt: h.clock.now() + HOUR });
  assert.deepEqual(h.dispatcher.heldWork('ag_tom')?.taskIds, [due.id]);
  await h.dispatcher.stop();
});

test('a split lane waits at the same gate and starts when the gate fires the lanes', async () => {
  const h = rig();
  h.state.accounts = [account('acc_cc', 'claude', usedUp(h.clock.now() + HOUR))];
  h.services.splits = {
    turnFor: () => ({ splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 1, title: 'Part', parentRunId: 'run_parent', parentThread: 'ch_x', context: 'brief', firstTurn: true }),
    inputFor: () => [], get: () => undefined, afterParentTurn: () => {}, onSplitRunEnd: () => {},
  } as Partial<SplitService> as SplitService;
  let fired = 0;
  h.dispatcher.onLaneFree(() => { fired++; });
  h.dispatcher.start();
  const before = fired;
  assert.equal(h.dispatcher.startSplit({ agentId: 'ag_tom', splitId: 'sp_1' }), 'busy', 'no account: the part waits');
  assert.equal(h.dispatcher.accountsUsable('ag_tom'), false);
  h.upsert([account('acc_cc', 'claude')]);
  assert.ok(fired > before, 'the gate fired the lanes');
  assert.equal(h.dispatcher.startSplit({ agentId: 'ag_tom', splitId: 'sp_1' }), 'started');
  await flush();
  h.executor.last().finish();
  await flush();
  await h.dispatcher.stop();
});

test('a services record without accounts or a catalog never holds (tests, a runtime still building)', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  h.dispatcher.start();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  await flush();
  assert.equal(h.executor.calls.length, 1);
  h.executor.last().finish();
  await flush();
  await h.dispatcher.stop();
});

test('the cost lock (main 0.3.27): while paid use is off a used-up plan with only a CLI login billed per use holds the agent; switching paid use on hands it back', async () => {
  const h = rig(['ag_tom']);
  h.paid.allowed = false;
  h.state.accounts = [account('acc_cc', 'claude', usedUp(h.clock.now() + 10 * HOUR)), account('acc_cli', 'codex', { plan: 'api' })];
  h.dispatcher.start();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  await flush();
  assert.equal(h.executor.calls.length, 0, 'the login would only be refused (paid_fallback_off): no turn, the wake stays due');
  assert.equal(h.dispatcher.accountsUsable('ag_tom'), false);
  h.paid.allowed = true;
  h.bus.emit('settings.updated', {} as never);
  await flush();
  assert.equal(h.executor.calls.length, 1, 'paid use switched on: the held agent runs at once');
  h.executor.last().finish();
  await flush();
  await h.dispatcher.stop();
});

test('24.4.82: held on a refused key – the gate names the account, so the window offers a new key and promises no retry', async () => {
  const h = rig();
  h.state.models = [model('anthropic:sonnet', 'anthropic', 'claude-sonnet-5', { available: false })];
  h.state.accounts = [account('acc_key', 'anthropic', { label: 'Anthropic', auth: 'api_key', state: 'key_refused' })];
  h.dispatcher.start();
  h.wakes.wake({ agentId: h.ids[0], reason: 'schedule', note: 'Morning round' });
  await flush();
  const held = h.dispatcher.heldWork(h.ids[0]);
  assert.deepEqual(held?.keyRefused, { accountId: 'acc_key', name: 'Anthropic', auth: 'api_key' });
  assert.equal(held?.until, undefined);
  assert.equal(held?.busy, undefined);
  assert.match(held!.why, /Anthropic key refused/);
  await h.dispatcher.stop();
});
