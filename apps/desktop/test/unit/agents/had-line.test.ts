// CEO 25.12.2026 (26.1.15): "once it is in an AI call, show the two ticks". The bold ticks came only when the turn ended done,
// so a long turn left the person's last line unread although the model had long been working on it. Now a line is read as soon
// as a model call had it: at the model's first answer to the input, and when a request has a line given on the way.
// The agent's cursor does not move earlier than before: what a failed or stopped turn is given again stays as it was.
// Real chats, real runAttempt / steerTurn / steerOther and the real sync.receipts, a fake engine; the window's own rule
// (receiptFor) reads the answer as the page does.
// Owns: these assertions only. Never: real engines, a real mesh, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { steerOther, steerTurn } from '../../../src/runtime/agents/dispatch-steer.ts';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import { hadLine } from '../../../src/runtime/chat/had-line.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { lineReceipts } from '../../../src/runtime/devices/sync/receipts.ts';
import type { Engine, EngineEvent, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { receiptFor } from '../../../src/ui/chat/receipts.ts';
import { FakeNumbers, OWNER } from '../devices/sync-net.ts';
import { setup } from './fixture.ts';

const THIS: DeviceEntry = { n: 1, user: 1, kind: 'pc', name: 'studio-server', key: 'key_this', commOnly: false, addedAt: 0 };

function pc() {
  const h = setup();
  new Feed(h.db, () => h.clock.now()).watch();
  const numbers = new FakeNumbers(h.bus, { user: 1, device: THIS.n });
  numbers.know({ list: 'users', entry: OWNER });
  numbers.know({ list: 'devices', entry: THIS });
  Object.assign(h.services, { numbers });
  const say = (body: string, chatId = h.chat.id): Message => h.chats.send({ conversationId: chatId, authorId: HUMAN_ID, authorKind: 'human', body });
  /** The tick the page draws under the line: what sync.receipts answers, read by the window's rule. */
  const tick = (line: Message) => {
    const held = lineReceipts(h.services, line.conversationId, [line.id])[line.id]!;
    return receiptFor(line, h.chats.members(line.conversationId), (id) => held.members.includes(id), (id) => id === h.tom.id, (id) => held.seen.includes(id));
  };
  const cursor = (chatId = h.chat.id) => h.chats.members(chatId).find((member) => member.memberId === h.tom.id)!.readSeq;
  const told = () => h.events.filter((entry) => entry.event === 'sync.seen').length;
  /** One attempt whose input reaches `lastSeq`; `during` runs in the middle of the model's work. */
  const attempt = (lastSeq: number, events: EngineEvent[], stop: EngineTurnResult['stop'], during: () => void = () => {}) => {
    h.state.script = async (input) => { for (const event of events) input.onEvent(event); during(); return { text: '', stop }; };
    const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
    return runAttempt(h.services, plan, { ...h.routed(), lastSeq }, h.request(), undefined);
  };
  /** A running turn on an engine that confirms a line once a request has it; `confirm` holds those confirmations in order. */
  const running = (lastSeq: number, confirms = true) => {
    const confirm: Array<() => void> = [];
    const engine = { steerConfirms: confirms, steer: async (_run: string, _text: string, taken?: () => void) => { if (taken) confirm.push(taken); return true; } } as unknown as Engine;
    return { run: { agentId: h.tom.id, runId: 'run_1', control: { engine, lastSeq, steeredSeq: 0 } }, confirm };
  };
  return { ...h, say, tick, cursor, told, attempt, running };
}

for (const event of [{ type: 'text', delta: 'I am' }, { type: 'reasoning', delta: 'Let me look.' }, { type: 'commentary', text: 'I look at it first.' }, { type: 'tool_start', callId: 'c1', name: 'Read', args: {}, own: true }, { type: 'usage', inputTokens: 3, outputTokens: 1 }] as EngineEvent[]) {
  test(`the line that woke the agent is read at the model's first ${event.type}, while the turn still runs`, async () => {
    const h = pc();
    const line = h.say('Please build it');
    assert.equal(h.tick(line), 'delivered');
    let during: string | undefined;
    await h.attempt(line.seq, [event], 'done', () => { during = h.tick(line); assert.ok(h.cursor() < line.seq, 'the cursor waits for the end of the turn'); });
    assert.equal(during, 'seen');
  });
}

test('the windows are told once, not at every word', async () => {
  const h = pc();
  const line = h.say('Please build it');
  const before = h.told();
  await h.attempt(line.seq, [{ type: 'text', delta: 'I ' }, { type: 'text', delta: 'am ' }, { type: 'usage', inputTokens: 3, outputTokens: 1 }], 'done');
  assert.equal(h.told(), before + 1);
  await h.attempt(line.seq, [{ type: 'text', delta: 'Again' }], 'done');
  assert.equal(h.told(), before + 1, 'the same line in a second call is no news');
});

test('a turn the model never answered leaves the line at two thin ticks', async () => {
  for (const stop of ['error', 'limit', 'interrupted'] as const) {
    const h = pc();
    const line = h.say('Please build it');
    await h.attempt(line.seq, [], stop);
    assert.equal(h.tick(line), 'delivered', stop);
  }
});

test('a refused call is no answer: its usage holds nothing, whatever engine reports it', async () => {
  const empty: EngineEvent[] = [
    { type: 'usage', inputTokens: 0, outputTokens: 0, modelCalls: 0 }, // Claude Code's result of a call that was refused
    { type: 'usage', inputTokens: 0, outputTokens: 0 }, // an ACP usage_update: how full the context is, before any word
  ];
  for (const event of empty) for (const stop of ['error', 'limit'] as const) {
    const h = pc();
    const line = h.say('Please build it');
    await h.attempt(line.seq, [event], stop);
    assert.equal(h.tick(line), 'delivered', stop);
  }
});

test('stopped after the model began: the line stays read, and the next turn is still given it', async () => {
  const h = pc();
  const line = h.say('Please build it');
  await h.attempt(line.seq, [{ type: 'text', delta: 'Half' }], 'interrupted');
  assert.equal(h.tick(line), 'seen');
  assert.ok(h.cursor() < line.seq);
});

test('a line written after the input is not read by that call', async () => {
  const h = pc();
  const line = h.say('Please build it');
  const later = h.say('And make it blue');
  await h.attempt(line.seq, [{ type: 'text', delta: 'I am' }], 'done');
  assert.equal(h.tick(line), 'seen');
  assert.equal(h.tick(later), 'delivered');
});

test('a line given on the way is read when a model request has it – its own chat and another one', async () => {
  for (const elsewhere of [false, true]) {
    const h = pc();
    const asked = h.say('Please build it');
    const chat = elsewhere ? h.chats.create({ agentIds: [h.tom.id], createdBy: HUMAN_ID }) : h.chat;
    const { run, confirm } = h.running(asked.seq);
    const line = h.say('And make it blue', chat.id);
    assert.equal(await (elsewhere ? steerOther : steerTurn)(h.services, run, chat.id, () => true), 'all');
    assert.equal(h.tick(line), 'delivered', 'offered only');
    confirm[0]!();
    assert.equal(h.tick(line), 'seen', 'a request has it');
    assert.ok(h.cursor(chat.id) < line.seq);
  }
});

test('an engine that takes a line before a request has it (Codex): thin until it says so, given only once', async () => {
  const h = pc();
  const asked = h.say('Please build it');
  const { run, confirm } = h.running(asked.seq, false);
  const line = h.say('And make it blue');
  assert.equal(await steerTurn(h.services, run, h.chat.id, () => true), 'all');
  assert.equal(h.tick(line), 'delivered', 'taken only: it waits in the engine for the next request');
  assert.equal(run.control.steeredSeq, line.seq);
  assert.equal(await steerTurn(h.services, run, h.chat.id, () => true), 'all');
  assert.equal(confirm.length, 1, 'the line is not given twice');
  confirm[0]!();
  assert.equal(h.tick(line), 'seen');
  assert.ok(h.cursor() < line.seq, 'the cursor waits for the end of the turn');
});

test('a later line confirmed first does not mark an earlier one that still waits', async () => {
  const h = pc();
  const asked = h.say('Please build it');
  const { run, confirm } = h.running(asked.seq);
  const blue = h.say('And make it blue');
  await steerTurn(h.services, run, h.chat.id, () => true);
  const big = h.say('And big');
  await steerTurn(h.services, run, h.chat.id, () => true);
  confirm[1]!();
  assert.equal(h.tick(blue), 'delivered');
  confirm[0]!();
  assert.equal(h.tick(blue), 'seen');
  assert.ok(big.seq > blue.seq);
});

test('a deleted chat takes its mark along', async () => {
  const h = pc();
  const line = h.say('Please build it');
  await h.attempt(line.seq, [{ type: 'text', delta: 'I am' }], 'done');
  assert.equal(hadLine(h.db, h.chat.id, h.tom.id), line.seq);
  h.chats.remove(h.chat.id);
  assert.equal(hadLine(h.db, h.chat.id, h.tom.id), 0);
});
