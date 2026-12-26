// Who stays where (src/runtime/splits/stays.ts) and what the end of a stay leaves (stay-end.ts), on real chats, wakes and
// open lines (test/unit/chat/harness.ts): one holder per chat and one place per part; which lines are due; a failed turn gets
// the same lines and notes again; what an ended stay settles and what it hands back to the main part.
// Owns: these assertions only. Never: a split's life or a turn (runner and dispatcher tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { COMMAND_WAIT } from '../../../src/runtime/splits/commands.ts';
import { beginStay, due, heldFrom, noteStay, quietAt, resting, ring, startStay, stayIn, stayOf, stays, turnRead } from '../../../src/runtime/splits/stays.ts';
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

test('a chat has one holder and a part one place; the same place said again changes nothing', () => {
  const w = setup();
  const first = w.begin();
  w.rings();
  w.says('And the photos?');
  assert.deepEqual(w.begin(), stayIn(w.db, AVA, w.chat), 'said again: the row as it is');
  assert.equal(stayIn(w.db, AVA, w.chat)!.since, first.since);
  assert.throws(() => w.begin('sp_2'), (error: { code?: string }) => error.code === 'conflict', 'another part holds this chat');
  assert.throws(() => w.begin('sp_1', w.other), (error: { code?: string }) => error.code === 'conflict', 'this part stays elsewhere');
  w.begin('sp_2', w.other);
  assert.deepEqual(stays(w.db, AVA).map((stay) => stay.splitId).sort(), ['sp_1', 'sp_2']);
  assert.deepEqual(stays(w.db, 'ag_ben'), [], 'another agent\'s stays are its own');
  assert.deepEqual([...heldFrom(w.db, AVA, 'sp_1').keys()], [w.other], 'for the part itself its own chat is not held');
});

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

test('a line between the agent\'s read mark and the last line at the begin is the part\'s', () => {
  const w = setup();
  w.mainRead(w.says('Look after the backups.').seq);
  const waiting = w.says('One more thing: the photos too.');
  const stay = w.begin();
  assert.ok(stay.from < waiting.seq);
  w.rings();
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), true);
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

test('a note stays until a turn that was given it ended well; one that comes meanwhile is for the next', () => {
  const w = setup();
  w.begin();
  turn(w, 0);
  assert.equal(quietAt(w.db, stayOf(w.db, 'sp_1')!), true);
  assert.equal(noteStay(w.s, 'sp_1', 'Use the new disk.'), true);
  assert.equal(noteStay(w.s, 'sp_9', 'Nobody.'), false);
  assert.equal(quietAt(w.db, stayOf(w.db, 'sp_1')!), false, 'a note starts it');
  assert.deepEqual(startStay(w.s, 'sp_1').map((note) => note.text), ['Use the new disk.']);
  assert.deepEqual(startStay(w.s, 'sp_1').map((note) => note.text), ['Use the new disk.'], 'that turn failed: once more');
  noteStay(w.s, 'sp_1', 'And tell Ben.');
  assert.deepEqual(turnRead(w.s, 'sp_1', undefined, 'rests')!.notes.map((note) => note.text), ['And tell Ben.']);
  assert.deepEqual(startStay(w.s, 'sp_9'), []);
});

test('it rests only between a turn that ended well and the next start; without a stay the row\'s reason says it', () => {
  const w = setup();
  const row = (error?: string) => ({ id: 'sp_1', status: 'queued' as const, ...(error ? { error } : {}) });
  assert.equal(resting(w.db, row()), false);
  assert.equal(resting(w.db, row(COMMAND_WAIT)), true, 'a part without a stay waits for its command');
  w.begin();
  assert.equal(resting(w.db, row(COMMAND_WAIT)), false, 'not started yet: the stay says so, not the text');
  const at = turn(w, 0);
  assert.equal(at.restedAt, w.clock.now());
  assert.equal(resting(w.db, row()), true, 'also when a note or a start that fell back took the reason away');
  assert.equal(resting(w.db, { id: 'sp_1', status: 'running' }), false);
  startStay(w.s, 'sp_1');
  assert.equal(resting(w.db, row()), false);
  assert.equal(turnRead(w.s, 'sp_1', undefined, 'goesOn')!.rests, false, 'it goes on after compacting');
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

test('an end with nothing unread wakes nobody; what it was told and never had comes back with it', () => {
  const w = setup();
  w.begin();
  const line = w.says('Did last night work?');
  w.rings();
  turn(w, line.seq);
  noteStay(w.s, 'sp_1', 'Use the new disk.');
  const end = endStay(w.s, 'sp_1', 'Backups')!;
  assert.equal(end.left, false);
  assert.deepEqual(end.notes.map((note) => note.text), ['Use the new disk.']);
  assert.deepEqual(w.wakes.list(AVA), []);
  assert.equal(endStay(w.s, 'sp_1', 'Backups'), undefined, 'a second end finds nothing');
});

test('the task went to someone else: no wake for what is left; a chat that is gone ends the stay too', () => {
  const w = setup();
  w.begin();
  w.says('Did last night work?');
  w.rings();
  assert.equal(endStay(w.s, 'sp_1', 'Backups', { wake: false })!.left, false);
  assert.deepEqual(w.wakes.list(AVA), []);
  w.begin('sp_2', w.other);
  w.says('Any news?', w.other);
  w.rings(w.other);
  w.chats.remove(w.other);
  assert.equal(endStay(w.s, 'sp_2', 'Press')!.left, false);
  assert.deepEqual(stays(w.db), []);
});

test('in a group a line for a colleague does not start the part, one for this agent does', () => {
  const w = setup();
  const group = w.chats.create({ agentIds: [AVA, 'ag_ben'], createdBy: 'human', title: 'Release' }).id;
  w.begin('sp_1', group);
  turn(w, 0);
  w.says('@Ben please check the notes', group);
  assert.deepEqual(w.wakes.list(AVA), [], 'no wake for Ava, so nothing rings');
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), false);
  w.says('@Ava and you the tag', group);
  assert.ok(w.wakes.list(AVA).some((wake) => wake.conversationId === group));
  w.rings(group);
  assert.equal(due(w.db, stayOf(w.db, 'sp_1')!), true);
});
