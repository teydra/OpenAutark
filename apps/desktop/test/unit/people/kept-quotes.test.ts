// A person's line quoted whole in a task's room (runtime/chat/kept-quotes.ts) gives way to its link as soon as the room
// has a reader who does not read the chat it was written in: in one step with the change that brings them, when the owner's
// line opens the room to the other CEOs, and when a person becomes one – now, or while this PC was off.
// Owns: these assertions only. Two PCs: devices/quotes-two-pcs.test.ts; each member change: people/ceo.test.ts, tools/tasks-privacy.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleAllQuotes } from '../../../src/runtime/chat/kept-quotes.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { companyChat } from '../../../src/runtime/people/access.ts';
import { keepLine, threadOf } from '../../../src/runtime/tasks/thread.ts';
import { LINE_ELSEWHERE } from '../../../src/shared/model/kept-line.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { peopleRig } from './rig.ts';

const [RED, BLUE] = ['Only between us: the red one', 'Only between us: the blue one'];

function rig(t: { after: (fn: () => void) => void }) {
  const r = peopleRig();
  t.after(() => r.cleanup());
  /** A task's room with two agents in it and nobody else. */
  const room = (title: string): string => {
    const task = r.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: 'ag_manager' });
    return threadOf(r.services, task.id, 'ag_manager').id;
  };
  /** A line said by `who` in their own chat with an agent. */
  const said = (who: string, body: string): Message => {
    const own = r.chats.create({ agentIds: ['ag_research'], createdBy: who, title: '', ...(who === 'human' ? {} : { people: [who], humans: false }) });
    return r.chats.send({ conversationId: own.id, authorId: who, authorKind: 'human', body });
  };
  const quotes = (id: string) => r.chats.messages(id, { limit: 50 }).filter((line) => line.meta.status?.details?.quote).map((line) => line.meta.status?.text);
  return { ...r, room, said, quotes };
}

test('all quotes give way in one step with the new member: when one cannot, nobody joined and each still stands', async (t) => {
  const r = rig(t);
  const anna = await r.join('Anna Berg');
  const id = r.room('Paint the van');
  for (const body of [RED, BLUE]) assert.equal(keepLine(r.services, id, r.said('human', body)), true, 'the owner alone reads the room: whole');
  const events: string[] = [];
  r.bus.on('message.updated', (line) => { if (line.conversationId === id) events.push(line.body); });
  r.db.raw.exec(`CREATE TEMP TRIGGER stop_edit BEFORE UPDATE OF body ON messages WHEN OLD.body = '${BLUE}' BEGIN SELECT RAISE(ABORT, 'disk full'); END;
    CREATE TEMP TRIGGER stop_delete BEFORE DELETE ON messages WHEN OLD.body = '${BLUE}' BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);
  assert.throws(() => r.chats.setMembers(id, { add: [anna.person.id] }, 'human', { quiet: true }), /disk full/);
  assert.equal(r.chats.members(id).some((member) => member.memberId === anna.person.id), false, 'she is not in');
  assert.deepEqual(r.quotes(id), [RED, BLUE]);
  assert.deepEqual(events, [], 'no edits announced on rollback');
  r.db.raw.exec('DROP TRIGGER stop_edit; DROP TRIGGER stop_delete;');
  r.chats.setMembers(id, { add: [anna.person.id] }, 'human', { quiet: true });
  assert.deepEqual(r.quotes(id), [LINE_ELSEWHERE, LINE_ELSEWHERE], 'each has its own link');
  const seen = JSON.stringify([await anna.client.call('messages.list', { conversationId: id }), anna.client.raw.received]);
  assert.equal(seen.includes('Only between us'), false, 'neither what she reads nor what her device was told has the words');
});

test("the owner's line joins him and opens a member's room to the other CEOs: the member's words from her own chat do not come along", async (t) => {
  const r = rig(t);
  const [anna, ben] = [await r.join('Anna Berg'), await r.join('Ben Vogt')];
  r.service.save({ id: anna.person.id, role: 'ceo' });
  const id = r.room('Paint the van');
  r.chats.setMembers(id, { add: [ben.person.id] }, 'ag_manager', { quiet: true });
  assert.equal(companyChat(r.db, id), false, 'the rig: his room with agents is no CEO\'s');
  assert.equal(keepLine(r.services, id, r.said(ben.person.id, RED)), true, 'he alone reads the room: whole');
  await r.owner.call('messages.send', { conversationId: id, body: 'Which colour?' });
  assert.equal(companyChat(r.db, id), true, 'the rig: now every CEO reads it');
  assert.deepEqual(r.quotes(id), [LINE_ELSEWHERE]);
  assert.equal(r.chats.messages(id, { limit: 1 })[0]?.body, 'Which colour?', 'his line stands after it');
});

test('a person who becomes a CEO reads every company room, but no words quoted there from the owner\'s own chat', async (t) => {
  const r = rig(t);
  const ben = await r.join('Ben Vogt');
  const [first, second] = [r.room('Paint the van'), r.room('Sell the van')];
  assert.equal(keepLine(r.services, first, r.said('human', RED)), true);
  r.service.save({ id: ben.person.id, title: 'Sales' });
  assert.deepEqual(r.quotes(first), [RED], 'a member does not read the agents\' room: it stays');
  r.service.save({ id: ben.person.id, role: 'ceo' });
  assert.deepEqual(r.quotes(first), [LINE_ELSEWHERE]);

  // Kept whole while nothing watched, as an older version did: the next start makes it good.
  const line = r.said('human', BLUE);
  const quote = { conversationId: line.conversationId, messageId: line.id, seq: line.seq, authorId: line.authorId, at: line.createdAt };
  r.chats.status(second, { type: 'note', text: BLUE, details: { taskId: second, quote } });
  assert.deepEqual(r.quotes(second), [BLUE]);
  const id = r.chats.messages(second).find((m) => m.meta.status?.details?.quote)!.id;
  const feed = new Feed(r.db, () => r.clock.now());
  const stop = feed.watch();
  const old = feed.get('messages', id)!.seq;
  stop();
  const off = feed.watch(); // as on restart: the change list is watching again before reconciliation
  settleAllQuotes(r.services);
  const updated = feed.get('messages', id)!.seq;
  assert.ok(updated > old, 'PCs that already have the line get the change');
  settleAllQuotes(r.services);
  assert.equal(feed.get('messages', id)!.seq, updated, 'nothing more on the next start');
  off();
  assert.deepEqual(r.quotes(second), [LINE_ELSEWHERE]);
});
