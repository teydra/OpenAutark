// What an agent does with a chat's time (chat.update keep, chat.list, the offer in "## My chats"), and what it reads where old
// messages went (src/runtime/context/gone-lines.ts): in chat.read, context.restore and knowledge.open.
// Owns: these assertions. Never: what goes and when (chat/old-lines.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { chatOverview } from '../../../src/runtime/context/chat-overview.ts';
import { dayName } from '../../../src/runtime/context/time.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { chatNote } from '../../../src/runtime/knowledge/tagger.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { compactTools } from '../../../src/runtime/tools/builtin/compact.ts';
import { localAgentTurn } from '../../../src/runtime/tools/types.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { agent } from '../chat/harness.ts';
import { ctxFor, setup, type Setup } from './helpers.ts';

const DAY = 86_400_000;
const TOM = 'ag_tom';

async function run(h: Setup, name: string, args: Record<string, unknown>, conversationId = h.chat.id): Promise<string> {
  const tool = [...chatTools, ...compactTools].find((item) => item.name === name)!;
  const turn = localAgentTurn(h.services as RuntimeServices, h.org.require(TOM), 'run_1'); // a search wants the agent's own turn
  const out = await tool.run(args as never, ctxFor(h, { conversationId, ...turn }));
  return (out.content[0] as { text: string }).text;
}
const keepOf = (h: Setup, id: string) => h.chats.get(id)!.settings.keep;
const notes = (h: Setup, id: string) => h.chats.messages(id).filter((m) => m.meta.status?.type === 'note').map((m) => m.body);
/** One line of the person a day: "day 1", "day 2" … */
function daily(h: Setup, id: string, n: number): void {
  for (let i = 1; i <= n; i++) {
    h.clock.advance(DAY);
    h.chats.send({ conversationId: id, authorId: HUMAN_ID, body: `day ${i}` });
  }
}
/** Forty days in Tom's chat, cleaned up: #10 is the first line left. */
async function cleaned() {
  const h = setup();
  daily(h, h.chat.id, 40);
  await removeOldLines(h.services);
  const first = h.chats.messages(h.chat.id, { afterSeq: 0, limit: 1 })[0]!;
  assert.equal(first.seq, 10);
  const before = `(Messages before ${dayName(first.createdAt, 'UTC', h.clock.now())} are gone for good: this chat removes messages after a month.)`;
  const gone = (seq: number) => `${h.chat.id} #${seq} is gone for good: this chat removes messages after a month. The number is right; no tool brings the line back. What I noted then still stands in my notes and runs.`;
  return { h, id: h.chat.id, before, gone };
}

test('agents among themselves set the time of their chat, and one quiet line names who did', async () => {
  const h = setup();
  h.org.add(agent('ag_ava', 'Ava'));
  const room = h.chats.create({ title: 'Research', agentIds: [TOM, 'ag_ava'], humans: false, createdBy: TOM });
  assert.equal(keepOf(h, room.id), 'month');
  assert.match(await run(h, 'chat.update', { chat: room.id, keep: 'month' }), /This chat is set to remove messages older than a month already\./);
  assert.deepEqual(notes(h, room.id), []);
  await run(h, 'chat.update', { chat: room.id, keep: 'week' });
  assert.equal(keepOf(h, room.id), 'week');
  assert.deepEqual(notes(h, room.id), ['Tom set this chat to remove messages older than a week']);
  assert.ok(h.chats.get(room.id)!.settings.keepSince! >= h.clock.now(), 'a day is left to set it back');
  await run(h, 'chat.update', { chat: room.id, keep: 'always' });
  assert.equal(notes(h, room.id).at(-1), 'Tom set this chat to keep all its messages');
  const listed = await run(h, 'chat.list', {});
  assert.match(listed, /"keep": ?"month"/);
  assert.match(listed, /"keep": ?"always"/);
});

test('with a person in the chat it changes only on their wish; a chat of the app never', async () => {
  const h = setup();
  assert.match(await run(h, 'chat.update', { keep: 'week' }), /^Nothing was changed\. A person is in this chat.*asked: true/);
  assert.equal(keepOf(h, h.chat.id), 'month');
  await run(h, 'chat.update', { keep: 'week', asked: true });
  assert.equal(keepOf(h, h.chat.id), 'week');
  const app = h.chats.create({ title: 'To-do', agentIds: [TOM], createdBy: SYSTEM_ID, settings: { system: 'todo' } as Partial<ConversationSettings> });
  assert.match(await run(h, 'chat.update', { chat: app.id, keep: 'week', asked: true }), /This chat belongs to the app/);
  assert.equal(keepOf(h, app.id), 'month');
});

test('a task\'s chat takes no time, also not from the agent that works there', async () => {
  const h = setup();
  const task = h.tasks.create({ title: 'Cut the film', assigneeKind: 'agent', assigneeId: TOM, createdBy: HUMAN_ID });
  const room = threadOf(h.services as never, task.id);
  assert.match(await run(h, 'chat.update', { keep: 'week', asked: true }, room.id), /^Nothing was changed\. This is a task's chat/);
  assert.equal(keepOf(h, room.id), 'always');
});

test('chat.read says that a line went, not that its number is wrong', async () => {
  const { h, id, before, gone } = await cleaned();
  assert.equal(await run(h, 'chat.read', { seq: 3 }), gone(3));
  assert.equal(await run(h, 'chat.read', { seq: `${id} #9` }), gone(9));
  assert.match(await run(h, 'chat.read', { seq: 10 }), /day 10/);
  assert.match(await run(h, 'chat.read', { seq: 99 }), /^No message #99 in this chat\.$/);

  const back = (await run(h, 'chat.read', { beforeSeq: 13 })).split('\n');
  assert.equal(back[0], before);
  assert.equal(back.filter((line) => /day 1[0-2]$/.test(line)).length, 3);
  assert.equal(await run(h, 'chat.read', { beforeSeq: 10 }), before);
  assert.doesNotMatch(await run(h, 'chat.read', { beforeSeq: 40, limit: 5 }), /gone for good/, 'older lines are still there');
  assert.ok((await run(h, 'chat.read', { from: '2026-10-18' })).startsWith(before));
  assert.doesNotMatch(await run(h, 'chat.read', {}), /gone for good/);

  assert.equal(await run(h, 'chat.read', { chat: id, query: 'orchid' }), `No matches.\n${before}`);
  assert.equal(await run(h, 'chat.read', { query: 'orchid' }), 'No matches.', 'over all chats no single one is named');
  const young = setup();
  daily(young, young.chat.id, 3);
  assert.equal(await run(young, 'chat.read', { chat: young.chat.id, query: 'orchid' }), 'No matches.');
});

test('a chat that keeps everything since names no time; one that never had a time, and a chat of others, tell nothing', async () => {
  const { h, id } = await cleaned();
  h.chats.update(id, { settings: { keep: 'always' } }, HUMAN_ID);
  assert.match(await run(h, 'chat.read', { seq: 3 }), /#3 is gone for good\. The number is right;/);
  h.db.run(`UPDATE conversations SET settings = json_remove(settings, '$.keep', '$.keepSince') WHERE id = ?`, [id]);
  assert.match(await run(h, 'chat.read', { seq: 3 }), /^No message #3/, 'someone deleted it there');
  h.org.add(agent('ag_ava', 'Ava'));
  const theirs = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  daily(h, theirs.id, 40);
  await removeOldLines(h.services);
  assert.doesNotMatch(await run(h, 'chat.read', { seq: `${theirs.id} #3` }).catch(String), /gone for good/);
});

test('context.restore and knowledge.open say it too', async (t) => {
  const { h, id, gone } = await cleaned();
  assert.equal(await run(h, 'context.restore', { id: `${id} #3` }), gone(3));
  assert.match(await run(h, 'context.restore', { id: `${id} #99` }), /^No item of mine is /);

  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-chat-keep-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  assert.throws(() => knowledge.open(TOM, `chat:${id}:3`), { message: gone(3) });
  assert.throws(() => knowledge.open(TOM, `chat:${id}:99`), /does not exist \(any more\)/);
  const folder = `chats/${id}`;
  for (const [from, to] of [[1, 5], [6, 12]] as const) {
    knowledge.memoryWrite(chatNote(folder, { from, to, title: `Days ${from} to ${to}`, summary: 'What was said.', tags: ['days'] }));
  }
  const all = knowledge.open(TOM, `note:${folder}/000001-000005.md`).text;
  assert.ok(all.includes('What was said.') && all.endsWith(`The chat lines then:\n${gone(5)}`), all);
  const rest = knowledge.open(TOM, `note:${folder}/000006-000012.md`).text;
  assert.ok(rest.includes('day 12') && !rest.includes('gone for good'), rest);
});

test('"My chats" offers a time for a big chat that has none, and for no other', () => {
  const h = setup();
  const offer = / · many messages older than a month; they go by themselves once keep is set \(chat\.update\)/;
  const line = () => chatOverview(h.services as RuntimeServices, TOM, h.chat.id);
  const say = (body: string) => h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body });
  h.db.run(`UPDATE conversations SET settings = json_remove(settings, '$.keep', '$.keepSince') WHERE id = ?`, [h.chat.id]);
  for (let i = 0; i < 199; i++) say(`line ${i}`);
  h.clock.advance(31 * DAY);
  assert.doesNotMatch(line(), offer, '199 lines');
  say('the 200th');
  assert.doesNotMatch(line(), offer, 'the 200th is new');
  h.clock.advance(31 * DAY);
  assert.match(line(), offer);
  h.chats.update(h.chat.id, { settings: { keep: 'always' } }, HUMAN_ID);
  assert.doesNotMatch(line(), offer);
});
