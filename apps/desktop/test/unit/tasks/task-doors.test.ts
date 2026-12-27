// The doors of the one task door (rebuild tasks P7, 30.11.2026; runtime/tasks/line.ts, handlers task-center.ts): the Android
// bubble, the float bar and the chat's /todo all send tasks.addLine and name themselves (`from`) – 'phone' and 'float' are
// the task's origin, `{ chat }` its chat (one the caller reads; the line rule runs as typed: one task per line, a time
// phrase gives the time); no door picks a receiver – the door's own default does; anything else in `from` is refused.
// Owns: these assertions only. Never: the line rule itself (add-line.test.ts) or a model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import { OWNER, TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { peopleRig } from '../people/rig.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  return { ...f, owner: new TestClient(f.server, OWNER), todo: new TestClient(f.server, TODO_ONLY) };
}

test('each door names itself: phone, float and a chat are the task\'s origin; typed is the To-do area; nothing else is taken', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const origin = async (client: TestClient, params: Record<string, unknown>) => f.tasks.get((await client.call<AddLineResult>('tasks.addLine', params)).tasks[0].id)!.origin;
  assert.equal((await origin(f.todo, { text: 'Order the 40 mm screws', clientId: 'b1', from: 'phone' }))?.source, 'phone', 'the bubble, on a to-do-only phone too');
  assert.equal((await origin(f.owner, { text: 'Fix the header', clientId: 'f1', from: 'float' }))?.source, 'float');
  assert.equal((await origin(f.owner, { text: 'Pay the invoice', clientId: 't1' }))?.source, 'todo-list', 'typed');
  const chat = f.chats.create({ title: 'Launch', agentIds: [], createdBy: HUMAN_ID });
  const fromChat = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'Book the hall\nCall Ben /18:00', clientId: 'c1', from: { chat: chat.id } });
  assert.equal(fromChat.tasks.length, 2, 'the line rule runs as typed: one task per line');
  assert.equal(fromChat.tasks[1].title, 'Call Ben');
  assert.ok(fromChat.tasks[1].at !== undefined, 'a time phrase gives the time');
  for (const task of fromChat.tasks) assert.equal(f.tasks.get(task.id)!.origin?.source, `chat:${chat.id}`);
  assert.equal(fromChat.tasks[0].conversationId, undefined, 'its chat is a fact, never where it lives');
  for (const from of ['mail', { chat: chat.id, message: 'msg_0000000000abcdefgh' }, { channel: chat.id }, 7]) {
    assert.equal((await f.owner.request('tasks.addLine', { text: 'x', clientId: `bad-${JSON.stringify(from)}`.slice(0, 90), from })).error?.code, 'bad_request', JSON.stringify(from));
  }
  assert.equal((await f.owner.request('tasks.addLine', { text: 'x', clientId: 'gone', from: { chat: 'ch_gone0000' } })).error?.code, 'not_found');
});

test('a colleague\'s /todo: from a chat she is in it stands with that chat as origin; a chat she does not read is not found', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg', { scopes: { spaces: ['sp_company'], startChats: true, assignAgents: true } });
  const hers = r.chats.create({ title: 'Booth', agentIds: [], people: [anna.person.id], createdBy: HUMAN_ID });
  const other = r.chats.create({ title: 'Board', agentIds: [], createdBy: HUMAN_ID });
  const made = await anna.client.call<AddLineResult>('tasks.addLine', { text: 'Print the flyers', clientId: 'a1', from: { chat: hers.id } });
  assert.equal(r.tasks.get(made.tasks[0].id)!.origin?.source, `chat:${hers.id}`);
  await assert.rejects(anna.client.call('tasks.addLine', { text: 'x', clientId: 'a2', from: { chat: other.id } }), /not found/i);
});

test('wiring: the bubble, the float bar and /todo send through tasks.addLine with their own name and no receiver of their own', () => {
  const desktop = (file: string) => readFileSync(new URL(`../../../src/${file}`, import.meta.url), 'utf8');
  const android = (file: string) => readFileSync(new URL(`../../../../android/app/src/main/java/com/teydralab/autark/android/phoneuse/${file}`, import.meta.url), 'utf8');
  assert.match(desktop('main/float-bar.ts'), /const words = \(this\.text = text\.slice\(0, LINE_TEXT_MAX\)\)\.trim\(\)/);
  assert.match(desktop('main/float-bar.ts'), /rpc\.call\('tasks\.addLine', \{ text: words, \.\.\.this\.spoken\.along\(words, attachments, audio\.length\), clientId: this\.clientId, from: 'float' \}/);
  assert.match(desktop('ui/chat/composer/slash.ts'), /rpc\.call\('tasks\.addLine', \{ text, clientId: newId\('up'\), from: \{ chat: chat\.id \}, \.\.\.\(asPart/);
  const bubble = android('BubbleChat.java');
  assert.match(bubble, /static final String FROM = "phone";/);
  assert.match(bubble, /params\.put\("from", FROM\);/);
  for (const door of [desktop('main/float-bar.ts'), desktop('ui/chat/composer/slash.ts'), bubble]) assert.doesNotMatch(door, /tasks\.addLine[^\n]*target/, 'the door\'s own default receiver');
  // The bubble's send goes through its durable outbox (Einfach-Runde 2 point 26): one tasks.addLine per entry, its client id the task's.
  const outbox = android('Outbox.java');
  // Beside the words it carries at most how they were spoken and the time said with them (2.1.169), never a receiver. From the locked phone the words get their note in front (words, 23.12.2026).
  assert.match(outbox, /try \{ result = wire\.call\("tasks\.addLine", BubbleChat\.addLine\(text, entry\.clientId, attachments\(entry, wire\), spoken, at\)\)/);
  assert.equal(outbox.match(/wire\.call\("tasks\.addLine", /g)!.length, outbox.match(/wire\.call\("tasks\.addLine", BubbleChat\.addLine\(text, entry\.clientId, /g)!.length, 'every try is the same line');
  // Only a line written into an opened row of the bubble's list is no task (19.12.2026): its entry says so, and it goes into that chat.
  assert.match(outbox, /if \("chat"\.equals\(entry\.kind\)\) return toChat\(entry, wire\);\s*String text = words\(entry\);\s*Object result, spoken = [^;]+;\s*try \{ result = wire\.call\("tasks\.addLine"/);
  assert.equal(outbox.match(/wire\.call\("messages\.send", /g)!.length, outbox.match(/wire\.call\("messages\.send", BubbleChat\.chatLine\(chat, text, entry\.clientId, /g)!.length);
  assert.match(android('TodoButton.java'), /chat = to == null \? null : BubbleNow\.to\(to\);[\s\S]{0,200}if \(to == null && at > 0\) \{[^\n]*"slotAt", at\); \}\s*for \(String mark : marks\) [^\n]*\s*return outbox\.putAll\(company, body, parts, System\.currentTimeMillis\(\), chat, state, exact\)\.get\(0\)/, 'a time said goes with a task only, never into a chat');
});
