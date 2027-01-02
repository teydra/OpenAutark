// Who stays where (src/runtime/splits/stays.ts) and what the end of a stay leaves (stay-end.ts), on real chats, wakes and
// open lines (test/unit/chat/harness.ts): one holder per chat and one place per part; which lines are due; a failed turn gets
// the same lines and notes again; what an ended stay settles and what it hands back to the main part.
// Owns: these assertions only. Never: a split's life or a turn (runner and dispatcher tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { beginStay, due, quietAt, ring, startStay, stayOf, turnRead } from '../../../src/runtime/splits/stays.ts';
import { endStay, readAlong } from '../../../src/runtime/splits/stay-end.ts';
import { openOrders } from '../../../src/runtime/context/orders.ts';

const AVA = 'ag_ava';

function setup() {
  const h = harness();
  h.org.add(agent(AVA, 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const chat = h.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Backups' }).id;
  const other = h.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Press' }).id;
  const says = (body: string, where = chat) => { h.clock.advance(1000); return h.chats.send({ conversationId: where, authorId: 'human', authorKind: 'human', body }); };
  const answers = (body: string, where = chat) => { h.clock.advance(1000); return h.chats.send({ conversationId: where, authorId: AVA, authorKind: 'agent', body }); };
  const readMark = (where = chat) => h.chats.members(where).find((member) => member.memberId === AVA)!.readSeq;
  const open = () => openOrders(h.services, AVA).whole.map((line) => line.message.body);
  /** The main part's turn has read the chat and is over. */
  const mainRead = (seq: number, where = chat) => { h.chats.markRead(where, AVA, seq); h.wakes.done(h.wakes.claim(AVA, h.clock.now()).map((wake) => wake.id)); };
  /** A wake about lines there is the holder's: gone, and rung. */
  const rings = (where = chat) => { h.wakes.done(h.wakes.claim(AVA, h.clock.now()).map((wake) => wake.id)); return ring(h.services, AVA, where); };
  const begin = (splitId = 'sp_1', where = chat, read?: number) => beginStay(h.services, { splitId, agentId: AVA, conversationId: where, ...(read === undefined ? {} : { read }) });
  return { ...h, s: h.services, chat, other, says, answers, readMark, open, mainRead, rings, begin };
}
/** The part's turn ended well having read up to `reached`, and it rests. */
function turn(w: ReturnType<typeof setup>, reached: number, splitId = 'sp_1') {
  startStay(w.s, splitId);
  const stay = turnRead(w.s, splitId, reached, 'rests')!;
  readAlong(w.s, stay);
  return stay;
}

test('a line is due once a wake for the agent rang, until a turn that ended well has read it', () => {
  const w = setup();
  w.mainRead(w.says('Look after the backups.').seq);
  w.begin();
  turn(w, 0);
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), false, 'the line that began it was the main part\'s');
  const line = w.says('Did last night work?');
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), false, 'nothing rang: whom a line is for says the wake');
  w.rings();
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), true);
  assert.equal(quietAt(w.db, stayOf(w.db, 'sp_1')!), false);
  startStay(w.s, 'sp_1');
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), true, 'a turn that only started, or failed, has read nothing');
  const mine = w.answers('Yes, at 03:10.');
  const stay = turn(w, line.seq);
  assert.equal(stay.seen, line.seq);
  assert.equal(due(w.db, stay), false);
  assert.equal(w.readMark(), Math.max(line.seq, w.readMark()), 'the agent\'s read mark went with it');
  w.rings();
  assert.equal(stayOf(w.db, 'sp_1')!.rung, mine.seq);
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), false, 'its own answer is never news');
});

test('begun inside a main turn it starts at what that turn has read, and the read mark stays until that turn has ended', () => {
  const w = setup();
  const asked = w.says('Give one part this task.');
  const stay = w.begin('sp_1', w.chat, asked.seq);
  assert.equal(stay.from, asked.seq, 'the line he asked with is not answered twice');
  const next = w.says('How is it going?');
  w.rings();
  turn(w, next.seq);
  assert.ok(w.readMark() < asked.seq, 'the main turn may still fail: its line is unread');
  w.mainRead(asked.seq);
  turn(w, next.seq);
  assert.equal(w.readMark(), next.seq);
});

test('the end settles what the part answered, also a line he edited since, and hands the unread one back once', () => {
  const w = setup();
  const before = w.says('Look after the backups.');
  w.mainRead(before.seq);
  w.begin();
  const first = w.says('Did last night work?');
  w.rings();
  w.answers('Yes.');
  const second = w.says('And the photos?');
  w.rings();
  turn(w, second.seq);
  w.clock.advance(1000);
  w.chats.edit(first.id, 'Did last night really work?', 'human');
  w.rings();
  const unread = w.says('Please move them to the new disk.');
  w.rings();
  assert.deepEqual(w.wakes.list(AVA), []);
  const end = endStay(w.s, 'sp_1', 'Backups')!;
  assert.deepEqual(end.answered, { first: first.seq, last: second.seq, count: 2 });
  assert.equal(end.left, true);
  assert.equal(stayOf(w.db, 'sp_1'), undefined);
  const wakes = w.wakes.list(AVA);
  assert.equal(wakes.length, 1, 'one wake');
  assert.equal(wakes[0]!.conversationId, w.chat);
  assert.ok(wakes[0]!.note!.includes(`${w.chat} #${unread.seq}`), wakes[0]!.note);
  assert.ok(!wakes[0]!.note!.includes(`#${second.seq}`), 'only what nobody read');
  w.mainRead(unread.seq);
  assert.deepEqual(w.open(), ['Look after the backups.', 'Please move them to the new disk.'], 'open are the line before the stay and the unread one');
});
