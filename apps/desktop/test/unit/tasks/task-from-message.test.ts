// "New task from this message" (rebuild tasks P6, 30.11.2026; runtime/tasks/line.ts `from.message`): a chat message goes
// through the one task door as ONE task – its words (title from the first line, the rest as notes; no time phrase read from
// them), its files, its chat as the origin – and its line stands quoted once as the first line of the task's room, under
// whoever wrote it, with no second copy under the person's name (08.12.2026); nothing is written into the chat; a resend
// answers the first task; a message the caller does not read is not found.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import type { KeptQuote } from '../../../src/runtime/tasks/thread.ts';
import { startOf } from '../../../src/ui/chat/task-start.ts';
import { agent } from '../chat/harness.ts';
import { setup } from '../agents/fixture.ts';

const SHOT: Attachment = { fileId: 'b'.repeat(64), name: 'venue.png', mime: 'image/png', size: 1024 };

test('New task from this message: one task with its words, files and chat; its line quoted once in the room; nothing in the chat', async () => {
  const h = setup();
  h.org.add(agent('ag_mia', 'Mia', { template: 'secretary', role: 'Assistant' }));
  const chat = h.chats.create({ title: 'Launch', agentIds: ['ag_mia'], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: chat.id, authorId: 'ag_mia', body: 'Book the venue for Friday\nAbout 40 people, near the station.', attachments: [SHOT] });
  const send = () => addLine(h.services, { text: '', clientId: `msg-${line.id}`, from: { message: line.id } }, HUMAN_ID);
  const result = await send();
  assert.equal(result.tasks.length, 1, 'one task, not one per line');
  const [task] = result.tasks;
  assert.equal(task.title, 'Book the venue for Friday', 'no time phrase cut from it: it meant the day it was written');
  assert.equal(task.at, undefined);
  assert.match(task.notes, /About 40 people/);
  assert.deepEqual(task.files, [SHOT], 'the message\'s files stand with the task');
  assert.equal(task.origin?.source, `chat:${chat.id}`, 'its chat is its origin');
  assert.match(task.origin?.label ?? '', /^Chat ".*Launch"$/, 'named as the person sees the chat');
  assert.equal(task.conversationId, undefined, 'in no chat');

  const quotes = () => h.chats.messages(task.parentId ?? task.id, { limit: 50 }).filter((row) => (row.meta.status?.details?.quote as KeptQuote | undefined)?.messageId === line.id);
  assert.equal(quotes().length, 1, 'its line stands quoted in the task\'s room');
  assert.equal(quotes()[0].meta.status?.text, line.body, 'whole: the person reads every chat');
  assert.equal((quotes()[0].meta.status?.details?.quote as KeptQuote).authorId, 'ag_mia', 'the quote names the line\'s author');

  assert.equal((await send()).tasks[0].id, task.id, 'a second click answers the first task');
  assert.equal(quotes().length, 1, 'and quotes nothing again');
  assert.deepEqual(h.chats.messages(chat.id, { limit: 50 }).map((row) => row.id), [line.id], 'nothing was written into the chat');
});

/** What the task's room shows of `words`: each stored line holding them with who it is shown under, and the start row's copy. */
function shown(h: ReturnType<typeof setup>, taskId: string, words: string): string[] {
  const lines = h.chats.messages(taskId, { limit: 50 });
  const stored = lines.filter((row) => row.body === words)
    .map((row) => (row.kind === 'text' ? `bubble of ${row.authorId}` : `quote of ${(row.meta.status?.details?.quote as KeptQuote).authorId}`));
  const start = startOf(h.tasks.get(taskId)!, taskId, lines);
  return start?.body ? [...stored, `start of ${start.authorId}`] : stored;
}

for (const [who, authorId] of [['an agent', 'ag_mia'], ['the person', HUMAN_ID]] as const) {
  test(`New task from this message: a message ${who} wrote stands once in the task's room, under its writer`, async () => {
    const h = setup();
    h.org.add(agent('ag_mia', 'Mia'));
    const chat = h.chats.create({ title: 'Launch', agentIds: ['ag_mia'], createdBy: HUMAN_ID });
    const words = 'Book the venue for Friday';
    const line = h.chats.send({ conversationId: chat.id, authorId, authorKind: authorId === HUMAN_ID ? 'human' : 'agent', body: words });
    const make = async (clientId: string) => (await addLine(h.services, { text: '', clientId, from: { message: line.id } }, HUMAN_ID)).tasks[0];

    const handed = await make('handed'); // as the menu sends it: Autark places it
    assert.deepEqual(shown(h, handed.id, words), [`quote of ${authorId}`]);
    const settings = h.services.settings.get(); // "Autark picks who does it" off: the line stays the person's own to-do
    h.services.settings.get = () => ({ ...settings, day: { ...settings.day, aiHelps: false } }) as typeof settings;
    const own = await make('own'); // its tool stands under the room's start, still no words
    assert.deepEqual(shown(h, own.id, words), [`quote of ${authorId}`]);
    assert.equal(startOf(h.tasks.get(own.id)!, own.id, h.chats.messages(own.id, { limit: 50 }))?.tool, true);
  });
}

test('New task from this message: the message\'s files stand under its writer', async () => {
  const h = setup();
  h.org.add(agent('ag_mia', 'Mia'));
  const chat = h.chats.create({ title: 'Launch', agentIds: ['ag_mia'], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: chat.id, authorId: 'ag_mia', body: 'The venue plan', attachments: [SHOT] });
  const [task] = (await addLine(h.services, { text: '', clientId: 'f1', from: { message: line.id } }, HUMAN_ID)).tasks;
  const room = h.chats.messages(task.id, { limit: 50 });
  const start = startOf(h.tasks.get(task.id)!, task.id, room)!;
  assert.deepEqual([start.authorId, start.own, start.body, start.files], ['ag_mia', false, '', [SHOT]]);
  const [typed] = (await addLine(h.services, { text: 'Print the plan', clientId: 'f2', from: { message: line.id } }, HUMAN_ID)).tasks;
  assert.equal(startOf(h.tasks.get(typed.id)!, typed.id, h.chats.messages(typed.id, { limit: 50 })), null, 'with typed words their own line holds the files, once');
});

test('New task from this message: typed words win over the message\'s; an unknown message or one the caller does not read is not found', async () => {
  const h = setup();
  const chat = h.chats.create({ title: 'Ops', agentIds: [], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'The printer on floor 2 jams again' });
  const own = await addLine(h.services, { text: 'Call the printer service', clientId: 'c1', from: { message: line.id } }, HUMAN_ID);
  assert.equal(own.tasks[0].title, 'Call the printer service');
  assert.deepEqual(shown(h, own.tasks[0].id, 'Call the printer service'), [`bubble of ${HUMAN_ID}`], 'typed words are the person\'s own line');
  assert.deepEqual(shown(h, own.tasks[0].id, line.body), [`quote of ${HUMAN_ID}`]);
  const code = (error: unknown) => (error as { code?: string }).code;
  await assert.rejects(addLine(h.services, { text: '', clientId: 'c2', from: { message: 'msg_0000000000nothing0' } }, HUMAN_ID), (error) => code(error) === 'not_found');
  await assert.rejects(addLine(h.services, { text: '', clientId: 'c3', from: { message: line.id } }, 'per_stranger01'), (error) => code(error) === 'not_found', 'a colleague who does not read that chat');
});
