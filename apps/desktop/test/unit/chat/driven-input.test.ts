// Audit 20.12.2026 (company-6 1.1.55630: "Test by Sara …" lines typed by an agent into the person's own bubble and window
// arrived as the person's): a line the person's window or phone sends while an agent types there is that agent's line
// (chat/driven-input.ts, rpc/handlers/messages.ts); the person's own line a while later stays theirs; an agent's
// chat titled as a test stays out of the person's list (tools/builtin/chat-rooms.ts).
// Owns: these assertions only. Never: real engines, a screen or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Conversation, Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { testTitle } from '../../../src/runtime/tools/builtin/chat-rooms.ts';
import { drivenBy, noteDriven, resetDriven, STEP_MS, TYPED_MS } from '../../../src/runtime/chat/driven-input.ts';
import { agent, harness } from './harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

test('drivenBy: typing and a fresh step make the line the agent\'s; a stale step, a mere click or another screen do not', () => {
  resetDriven();
  const t = 1_000_000;
  noteDriven('computer.click', {}, 'ag_sara', t);
  assert.equal(drivenBy('pc', t + 1000), undefined, 'a click alone types nothing');
  noteDriven('computer.type', { text: 'Test by Sara' }, 'ag_sara', t + 1000);
  noteDriven('computer.key', { key: 'Enter' }, 'ag_sara', t + 2000);
  assert.equal(drivenBy('pc', t + 3000), 'ag_sara');
  assert.equal(drivenBy({ phone: 'dev_phone' }, t + 3000), undefined, 'the PC\'s typing is not the phone\'s');
  assert.equal(drivenBy('pc', t + 2000 + STEP_MS + 1), undefined, 'the person writes later: theirs');
  noteDriven('phone.type', { text: 'hi', serial: 'dev_phone' }, 'ag_sara', t);
  noteDriven('phone.tap', { x: 1, y: 2, serial: 'dev_phone' }, 'ag_sara', t + TYPED_MS - 100);
  assert.equal(drivenBy({ phone: 'dev_phone' }, t + TYPED_MS - 50), 'ag_sara', 'the send tap after its typing');
  noteDriven('phone.tap', { x: 1, y: 2, serial: 'dev_phone' }, 'ag_sara', t + TYPED_MS + 5);
  assert.equal(drivenBy({ phone: 'dev_phone' }, t + TYPED_MS + 20), undefined, 'its typing is too old: taps alone send no line of its own');
  assert.equal(drivenBy({ phone: 'dev_other' }, t + TYPED_MS + 20), undefined);
  noteDriven('phone.type', { text: 'x' }, 'ag_ben', t + TYPED_MS + 30);
  assert.equal(drivenBy({ phone: 'dev_other' }, t + TYPED_MS + 40), 'ag_ben', 'no serial named: the phone');
  noteDriven('computer.type', { text: 'x' }, undefined, t);
  noteDriven('files.write', { path: 'a' }, 'ag_sara', t);
  resetDriven();
});

test('RPC messages.send: a line typed by an agent into the window or the phone app is the agent\'s, never \'human\'', async (t) => {
  const f = rpcFixture();
  t.after(() => { resetDriven(); f.cleanup(); });
  f.org.add(agent('ag_ava', 'Ava'));
  f.org.add(agent('ag_sara', 'Sara'));
  resetDriven();
  const window = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const chat = await window.call<Conversation>('chats.create', { agentIds: ['ag_ava', 'ag_sara'] });
  const other = await window.call<Conversation>('chats.create', { agentIds: ['ag_ava'] });
  noteDriven('computer.type', { text: 'x' }, 'ag_sara', Date.now());
  const refused = await window.request('messages.send', { conversationId: other.id, body: 'x' });
  assert.equal(refused.error?.code, 'forbidden', 'not a member: refused, never the person\'s');
  assert.equal(f.chats.messages(other.id).some((m) => m.kind === 'text'), false);

  noteDriven('computer.type', { text: 'Test by Sara: say two sentences' }, 'ag_sara', Date.now());
  const typed = await window.call<Message>('messages.send', { conversationId: chat.id, body: 'Test by Sara: say two sentences' });
  assert.equal(typed.authorKind, 'agent');
  assert.equal(typed.authorId, 'ag_sara');
  assert.equal(typed.meta.typedBy, 'ag_sara');

  const chatRef = f.chats.get(chat.id)?.chatRef;
  assert.ok(chatRef);
  const input = { conversationId: chat.id, chatRef, body: 'Queued in the window', clientId: 'owner-replay' };
  const paused = await window.request('messages.send', input);
  assert.equal(paused.error?.code, 'forbidden');
  assert.equal(paused.error?.details?.agentId, 'ag_sara');
  assert.equal(f.chats.messages(chat.id).some((m) => m.body === input.body), false);

  noteDriven('phone.type', { text: 'bubble test', serial: 'dev_phone' }, 'ag_sara', Date.now());
  const bubble = await phone.call<Message>('messages.send', { conversationId: chat.id, body: 'bubble test', via: 'phone' });
  assert.equal(bubble.authorKind, 'agent');
  assert.equal(bubble.authorId, 'ag_sara');
  const fromPhone = { ...input, clientId: 'phone-replay' };
  assert.equal((await phone.request('messages.send', fromPhone)).error?.code, 'forbidden');
  assert.equal(f.chats.messages(chat.id).some((m) => m.body === input.body), false);

  resetDriven(); // The first reply was lost. Even after the typing has expired, a retry is not consent.
  const reopened = new TestClient(f.server, OWNER);
  for (const draft of [input, fromPhone]) {
    const replay = await reopened.request('messages.send', draft);
    assert.equal(replay.error?.code, 'forbidden');
    assert.equal(replay.error?.details?.agentId, 'ag_sara');
  }
  assert.equal(f.chats.messages(chat.id).some((m) => m.body === input.body), false);
  const reviewed = await reopened.call<Message>('messages.send', { ...input, clientId: 'after-review' });
  assert.equal(reviewed.authorId, HUMAN_ID);
  const own = await window.call<Message>('messages.send', { conversationId: chat.id, body: 'stop, nimm lieber den zweiten Link' });
  assert.equal(own.authorKind, 'human');
  assert.equal(own.authorId, HUMAN_ID);
});

test('chat.open: an agent\'s test chat is hidden from the person\'s list, another is not', async () => {
  for (const title of ['Test by Sara layout', 'Test_by_Sara_clean_echo', 'Test: echo', 'test', 'Testchat Mikro']) assert.equal(testTitle(title), true, title);
  for (const title of ['Testament', 'Tests of the new app', 'Research', undefined, 'Latest test']) assert.equal(testTitle(title), false, String(title));
  const h = harness();
  h.org.add(agent('ag_sara', 'Sara'));
  h.org.add(agent('ag_ava', 'Ava'));
  const run = async (name: string, args: Record<string, unknown>) => {
    const tool = chatTools.find((item) => item.name === name)!;
    const ctx = { agent: h.org.get('ag_sara')!, runId: 'run_1', mode: 'general', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} } as ToolContext;
    const out = await tool.run(args as never, ctx);
    return JSON.parse((out.content[0] as { text: string }).text).chatId as string;
  };
  const hidden = await run('chat.open', { title: 'Test_by_Sara_layout', with: ['human'] });
  assert.equal(h.chats.get(hidden)?.settings.hiddenFromList, true);
  const direct = await run('chat.open', { with: 'human', title: 'Test by Sara clean echo' });
  assert.equal(h.chats.get(direct)?.settings.hiddenFromList, true);
  const shown = await run('chat.open', { title: 'Research', with: ['human', 'ag_ava'] });
  assert.equal(h.chats.get(shown)?.settings.hiddenFromList, undefined);
});

test('a move preserves a typing refusal even when the number was out of date', async (t) => {
  const f = rpcFixture();
  t.after(() => { resetDriven(); f.cleanup(); });
  resetDriven();
  f.org.add(agent('ag_ava', 'Ava'));
  const client = new TestClient(f.server, OWNER);
  const a = f.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const b = f.chats.create({ title: 'Other', agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  assert.ok(a.chatRef);
  const input = { conversationId: a.id, chatRef: a.chatRef, body: 'keep', clientId: 'approved' };
  const accepted = await client.call<Message>('messages.send', input);
  noteDriven('computer.type', { text: 'x' }, 'ag_ava', Date.now());
  const held = { ...input, clientId: 'not-approved' };
  assert.ok((await client.request('messages.send', { ...held, conversationId: b.id })).error);
  const collided = { ...held, clientId: accepted.id, conversationId: b.id, chatRef: b.chatRef };
  assert.equal((await client.request('messages.send', collided)).error?.code, 'forbidden');
  resetDriven();
  assert.equal((await client.request('messages.send', held)).error?.code, 'forbidden');
});

test('a lost reply can settle while another author is typing, without sending again', async (t) => {
  const f = rpcFixture();
  t.after(() => { resetDriven(); f.cleanup(); });
  resetDriven();
  f.org.add(agent('ag_ava', 'Ava'));
  const client = new TestClient(f.server, OWNER);
  const a = f.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const input = { conversationId: a.id, chatRef: a.chatRef, body: 'keep', clientId: 'approved' };
  const accepted = await client.call<Message>('messages.send', input);
  noteDriven('computer.type', { text: 'x' }, 'ag_ava', Date.now());
  const b = f.chats.create({ title: 'New', agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  assert.equal((await client.request('messages.send', { ...input, conversationId: b.id })).error?.code, 'unavailable', 'refresh the address even during typing');
  const retry = await client.call<Message>('messages.send', { ...input, body: 'changed on retry' });
  assert.equal(retry.id, accepted.id);
  assert.equal(retry.body, 'keep');
  assert.equal(f.chats.messages(a.id).filter((line) => line.body === 'keep').length, 1);
});
