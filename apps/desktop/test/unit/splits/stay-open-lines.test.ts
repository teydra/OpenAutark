// O: the person's open lines while a part stays in a chat (context/orders.ts, context/fresh-start.ts), on real chats, wakes and
// stays (test/unit/chat/harness.ts): the main part does not get the lines the part answers, the part gets those of its own place
// and no others, and the end of a stay leaves only what nobody read. Then what the part can name when it compacts
// (context/items.ts). The same in a real turn: stay-open-lines-turn.test.ts.
// Owns: these assertions only. Never: a turn or a split's life.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import type { RunJournal } from '../../../src/runtime/contracts/safety.ts';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { freshStart, freshText, type FreshStart } from '../../../src/runtime/context/fresh-start.ts';
import { openOrders } from '../../../src/runtime/context/orders.ts';
import { beginStay, ring, startStay, turnRead } from '../../../src/runtime/splits/stays.ts';
import { endStay, readAlong } from '../../../src/runtime/splits/stay-end.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { splitThread } from '../../../src/shared/model/splits.ts';

const AVA = 'ag_ava';
const NO_RUNS = { list: () => [], items: () => [] } as unknown as RunJournal;
const RULE = 'Look after the backups.';
const ASKED = 'Did last night work?';
const PHOTOS = 'And the photos?';
const PRESS = 'Draft the press note.';
const HANDOVER = `Next: check the backup of tonight. ${'Done: the disk is mounted; open: the photos. '.repeat(6)}`;
const times = (text: string, part: string) => text.split(part).length - 1;

function setup() {
  const h = harness({ runs: NO_RUNS });
  h.org.add(agent(AVA, 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const s = h.services;
  const chat = h.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Backups' }).id;
  const other = h.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Press' }).id;
  const says = (body: string, where = chat) => { h.clock.advance(1000); return h.chats.send({ conversationId: where, authorId: 'human', authorKind: 'human', body }); };
  const answers = (body: string, where = chat) => { h.clock.advance(1000); return h.chats.send({ conversationId: where, authorId: AVA, authorKind: 'agent', body }); };
  const quiet = () => h.wakes.done(h.wakes.claim(AVA, h.clock.now()).map((wake) => wake.id));
  /** The main part's turn has read a chat up to there and is over. */
  const mainRead = (seq: number, where = chat) => { h.chats.markRead(where, AVA, seq); quiet(); };
  const begin = (splitId = 'sp_1', where = chat) => beginStay(s, { splitId, agentId: AVA, conversationId: where });
  /** The part's turn: the lines up to there reached it, it answered, and it rests. */
  const partRead = (seq: number, answer = 'Yes.', splitId = 'sp_1', where = chat) => {
    quiet();
    ring(s, AVA, where);
    startStay(s, splitId);
    answers(answer, where);
    readAlong(s, turnRead(s, splitId, seq, 'rests')!);
  };
  const bodies = (open: ReturnType<typeof openOrders>) => open.whole.map((line) => line.message.body);
  /** What the main part's turn has open; `reached`: how far that running turn has a chat. */
  const open = (reached?: ReadonlyMap<string, number>) => bodies(openOrders(s, AVA, undefined, undefined, reached));
  const partOpen = (splitId = 'sp_1', reached?: ReadonlyMap<string, number>) => bodies(openOrders(s, AVA, undefined, undefined, reached, splitId));
  const fresh = (thread: string = MAIN_THREAD, more: Partial<FreshStart> = {}) => freshText(freshStart(s, { agentId: AVA, thread, ...more }));
  return { ...h, s, chat, other, says, answers, quiet, mainRead, begin, partRead, open, partOpen, fresh };
}

/** A stay that began behind RULE, in which the part answered ASKED; the main part read PRESS in its other chat. */
function answered() {
  const w = setup();
  w.mainRead(w.says(RULE).seq);
  w.begin();
  const asked = w.says(ASKED);
  w.partRead(asked.seq, 'Yes, at 03:10.');
  w.mainRead(w.says(PRESS, w.other).seq, w.other);
  return { ...w, asked };
}

// ---------------------------------------------------------------- 3: the main part, while a part stays
test('3: what the part answered is not open for the main part in its next turn, wherever that is', () => {
  const w = answered();
  assert.ok(w.chats.members(w.chat).find((member) => member.memberId === AVA)!.readSeq >= w.asked.seq, 'the agent has read it');
  assert.deepEqual(w.open(), [RULE, PRESS], 'the line up to which it was asked stays the main part\'s');
  assert.deepEqual(w.open(new Map([[w.chat, w.asked.seq]])), [RULE, PRESS], 'also in a running turn that has the chat so far');
  assert.ok(!openOrders(w.s, AVA).all!.includes(w.asked.id), 'and no session is said to hold it: it would be missing when it comes back');
});

// ---------------------------------------------------------------- 4 and 14: the end
test('4: after the end only the line nobody read is open, once, and the main part\'s own', () => {
  const w = answered();
  const photos = w.says(PHOTOS);
  w.partRead(photos.seq, 'They too.');
  const unread = w.says('Move them to the new disk.');
  endStay(w.s, 'sp_1', 'Backups');
  assert.deepEqual(w.open(), [RULE, PRESS], 'not read yet: the wake brings it as a new line');
  assert.deepEqual(w.open(new Map([[w.chat, unread.seq]])), [RULE, PRESS, 'Move them to the new disk.'], 'the turn that has it');
  w.mainRead(unread.seq);
  assert.deepEqual(w.open(), [RULE, PRESS, 'Move them to the new disk.']);
  assert.equal(times(w.fresh(), 'Move them to the new disk.'), 1);
  assert.equal(times(w.fresh(MAIN_THREAD, { given: [unread.id] }), 'Move them to the new disk.'), 0, 'a turn that brings it as new says it there');
});

test('5: after it compacted, the part starts with its handover, what he told it whole and the last lines of its place', () => {
  const w = answered();
  const mine = splitThread('sp_1');
  const long = `Keep the photos for a year. ${'Every folder counts, also the small ones. '.repeat(60)}`;
  w.partRead(w.says(long).seq, 'For a year, then.');
  let text = w.fresh(mine);
  for (const line of [RULE, ASKED, 'Yes, at 03:10.', long.trim(), 'For a year, then.']) assert.equal(times(text, line), 1, `${line}\n${text}`);
  assert.ok(text.indexOf(ASKED) < text.indexOf('Yes, at 03:10.') && text.indexOf('Yes, at 03:10.') < text.indexOf(long.trim()), 'in their order');
  assert.ok(!text.includes(PRESS), 'nothing from another chat');
  w.clock.advance(1000);
  applyFold(w.db, AVA, mine, { handover: HANDOVER }, [], w.clock.now());
  const next = w.says(PHOTOS);
  text = w.fresh(mine, { given: [next.id], unseen: { conversationId: w.chat, after: next.seq - 1 }, focus: 'photos' });
  assert.ok(text.includes(HANDOVER.trim()));
  for (const line of [ASKED, long.trim()]) assert.equal(times(text, line), 1, `told it, so it stays: ${line}\n${text}`);
  assert.ok(!text.includes(`${PHOTOS}`), 'the new line stands with this turn\'s input');
  assert.ok(!text.includes('For a year, then.'), 'the handover replaces the rest');
});
