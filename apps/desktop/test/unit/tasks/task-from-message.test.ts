// "New task from this message" (rebuild tasks P6, 30.11.2026; runtime/tasks/line.ts `from.message`): a chat message goes
// through the one task door as ONE task – its words (title from the first line, the rest as notes; no time phrase read from
// them), its files, its chat as the origin – and its line stands quoted once as the first line of the task's room; nothing is
// written into the chat; a resend answers the first task; a message the caller does not read is not found.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import type { KeptQuote } from '../../../src/runtime/tasks/thread.ts';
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
  assert.equal(quotes()[0].authorId, 'ag_mia', 'by the line\'s author');

  assert.equal((await send()).tasks[0].id, task.id, 'a second click answers the first task');
  assert.equal(quotes().length, 1, 'and quotes nothing again');
  assert.deepEqual(h.chats.messages(chat.id, { limit: 50 }).map((row) => row.id), [line.id], 'nothing was written into the chat');
});

test('New task from this message: typed words win over the message\'s; an unknown message or one the caller does not read is not found', async () => {
  const h = setup();
  const chat = h.chats.create({ title: 'Ops', agentIds: [], createdBy: HUMAN_ID });
  const line = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'The printer on floor 2 jams again' });
  const own = await addLine(h.services, { text: 'Call the printer service', clientId: 'c1', from: { message: line.id } }, HUMAN_ID);
  assert.equal(own.tasks[0].title, 'Call the printer service');
  const code = (error: unknown) => (error as { code?: string }).code;
  await assert.rejects(addLine(h.services, { text: '', clientId: 'c2', from: { message: 'msg_0000000000nothing0' } }, HUMAN_ID), (error) => code(error) === 'not_found');
  await assert.rejects(addLine(h.services, { text: '', clientId: 'c3', from: { message: line.id } }, 'per_stranger01'), (error) => code(error) === 'not_found', 'a colleague who does not read that chat');
});
