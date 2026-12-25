// O: the person's open lines while a part stays in a chat (context/orders.ts, context/fresh-start.ts), on real chats, wakes and
// stays (test/unit/chat/harness.ts): the main part does not get the lines the part answers, the part gets those of its own place
// and no others, and the end of a stay leaves only what nobody read. Then what the part can name when it compacts
// (context/items.ts). The same in a real turn: stay-open-lines-turn.test.ts.
// Owns: these assertions only. Never: a turn or a split's life.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import type { RunJournal } from '../../../src/runtime/contracts/safety.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { freshStart, freshText, readOrders, type FreshStart } from '../../../src/runtime/context/fresh-start.ts';
import { contextItems } from '../../../src/runtime/context/items.ts';
import { openOrders, settleOrders } from '../../../src/runtime/context/orders.ts';
import { beginStay, ring, startStay, turnRead } from '../../../src/runtime/splits/stays.ts';
import { endStay, readAlong } from '../../../src/runtime/splits/stay-end.ts';
import { compactTools } from '../../../src/runtime/tools/builtin/compact.ts';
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

test('3: a fresh start of the main part looks back without the lines and answers of the stay, also where it searches', () => {
  const w = answered();
  const text = w.fresh();
  for (const line of [RULE, PRESS]) assert.equal(times(text, line), 1, text);
  for (const line of [ASKED, 'Yes, at 03:10.', 'left out']) assert.ok(!text.includes(line), `${line}\n${text}`);
  assert.ok(!w.fresh(MAIN_THREAD, { focus: 'last night' }).includes(ASKED), 'the plain search');
  const recalled = [{ id: w.asked.id, kind: 'line', title: '', lines: [{ messageId: w.asked.id, conversationId: w.chat, seq: w.asked.seq }] }] as unknown as FreshStart['recalled'];
  assert.ok(!w.fresh(MAIN_THREAD, { recalled }).includes(ASKED), 'recall');
  assert.ok(!w.fresh(MAIN_THREAD, { asText: true, forPart: true }).includes(ASKED), 'nor does a new part start with them');
});

test('3: an agent without a part that stays has its list as ever, whoever else\'s part stays', () => {
  const w = setup();
  const group = w.chats.create({ agentIds: [AVA, 'ag_ben'], createdBy: 'human', title: 'Release' }).id;
  w.mainRead(w.says(RULE, group).seq, group);
  w.mainRead(w.says(ASKED, group).seq, group);
  w.mainRead(w.says(PRESS, w.other).seq, w.other);
  const [list, look] = [openOrders(w.s, AVA), w.fresh()];
  assert.deepEqual(list.whole.map((line) => line.message.body), [RULE, ASKED, PRESS]);
  beginStay(w.s, { splitId: 'sp_ben', agentId: 'ag_ben', conversationId: group, read: 0 });
  assert.deepEqual(openOrders(w.s, AVA), list);
  assert.equal(w.fresh(), look);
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

test('4: the same when the main part had read the chat before: not while the part stays, once after it', () => {
  const w = answered();
  const unread = w.says('Move them to the new disk.');
  w.mainRead(unread.seq);
  assert.deepEqual(w.open(), [RULE, PRESS], 'still the part\'s to answer');
  assert.ok(!w.fresh().includes('Move them to the new disk.'));
  const session = openOrders(w.s, AVA).all!;
  endStay(w.s, 'sp_1', 'Backups');
  const next = readOrders(w.s, { agentId: AVA }, session)!;
  assert.deepEqual(next.whole.map((line) => line.message.body), ['Move them to the new disk.'], 'a session that holds the others gets this one');
});

test('14: a line he edited after the part answered it does not come back with the end', () => {
  const w = answered();
  w.clock.advance(1000);
  w.chats.edit(w.asked.id, 'Did last night really work?', 'human');
  assert.deepEqual(w.open(), [RULE, PRESS], 'while it stays');
  assert.deepEqual(w.partOpen(), ['Did last night really work?'], 'the part has it as it reads now');
  endStay(w.s, 'sp_1', 'Backups');
  assert.deepEqual(w.open(), [RULE, PRESS]);
});

// ---------------------------------------------------------------- 5: the part that stays
test('5: the part has the lines of its own place from its begin to what it read, and none from anywhere else', () => {
  const w = answered();
  const photos = w.says(PHOTOS);
  assert.deepEqual(w.partOpen(), [ASKED], 'the next one comes as a new line');
  assert.deepEqual(w.partOpen('sp_1', new Map([[w.chat, photos.seq], [w.other, 99]])), [ASKED, PHOTOS], 'its running turn has it');
  w.begin('sp_2', w.other);
  const second = w.says('Shorter, please.', w.other);
  w.partRead(second.seq, 'Done.', 'sp_2', w.other);
  assert.deepEqual(w.partOpen(), [ASKED]);
  assert.deepEqual(w.partOpen('sp_2'), ['Shorter, please.']);
  assert.deepEqual(w.open(), [RULE, PRESS]);
  assert.deepEqual(w.partOpen('sp_9'), [], 'a part without a place has none');
  assert.deepEqual(openOrders(w.s, 'ag_ben', undefined, undefined, undefined, 'sp_1').whole, [], 'nor has another agent');
  assert.deepEqual(settleOrders(w.s, AVA, { done: [w.asked.id] }), []);
  assert.deepEqual(w.partOpen(), [], 'what it took out is gone');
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

test('5: when it compacts, the part names any line of its place: to take out, to shorten, to keep, or as the point before which all goes', async () => {
  /** A new place each time: ASKED still open, then two lines of the part's own, then PHOTOS settled. */
  const place = () => {
    const w = answered();
    const photos = w.says(PHOTOS);
    w.partRead(photos.seq, 'They too, at 03:20.');
    settleOrders(w.s, AVA, { done: [photos.id] });
    const ref = (body: string) => `#${w.chats.messages(w.chat).find((message) => message.body === body)!.seq}`;
    const compact = async (args: Record<string, unknown>) => {
      w.clock.advance(1000);
      const ctx = { services: w.s, agent: { id: AVA }, conversationId: w.chat, split: { splitId: 'sp_1' } } as unknown as ToolContext;
      return ((await compactTools.find((tool) => tool.name === 'compact')!.run(args as never, ctx)).content[0] as { text: string }).text;
    };
    return { ...w, ref, compact, look: () => w.fresh(splitThread('sp_1')) };
  };
  const DONE = 'Done. The changes apply from my next turn.';

  let w = place();
  const list = await w.compact({});
  for (const line of [RULE, ASKED, 'Yes, at 03:10.', PHOTOS, 'They too, at 03:20.']) assert.equal(times(list, line), 1, `${line}\n${list}`);
  assert.ok(list.includes(`\n${w.chat} ${w.ref('Yes, at 03:10.')} · `), list);
  assert.ok(!list.includes(PRESS), 'nothing from another chat');

  assert.equal(await w.compact({ hide: [w.ref('Yes, at 03:10.')] }), DONE);
  assert.ok(w.look().includes(`[taken out – restore: ${w.chat} ${w.ref('Yes, at 03:10.')}]`) && !w.look().includes('Yes, at 03:10.'), w.look());

  w = place();
  assert.equal(await w.compact({ rewrite: [{ id: w.ref('They too, at 03:20.'), text: 'Photos: saved.' }] }), DONE);
  assert.ok(w.look().includes('Photos: saved.') && !w.look().includes('They too, at 03:20.'), w.look());

  w = place();
  assert.equal(await w.compact({ hideBefore: w.ref('They too, at 03:20.'), keep: [w.ref('Yes, at 03:10.')] }), DONE);
  for (const line of [ASKED, 'Yes, at 03:10.', 'They too, at 03:20.']) assert.equal(times(w.look(), line), 1, `open, kept or later: ${line}\n${w.look()}`);
  for (const line of [RULE, PHOTOS]) assert.ok(!w.look().includes(line), `older: ${line}\n${w.look()}`);

  const press = w.chats.messages(w.other)[0];
  assert.equal(await w.compact({ keep: [`${w.other} #${press.seq}`] }), `Done. Nothing new to fold. No item or line of the person of mine: ${w.other} #${press.seq}.`);
});

test('5: a line the part kept is listed once, also when its chat has moved far past it', () => {
  const w = answered();
  const mine = splitThread('sp_1');
  const items = () => contextItems(w.s, AVA, mine).map((item) => item.message!.body);
  applyFold(w.db, AVA, mine, { keep: [w.asked.id] }, contextItems(w.s, AVA, mine), w.clock.now());
  assert.deepEqual(items(), [RULE, ASKED, 'Yes, at 03:10.']);
  for (let i = 1; i <= 70; i++) w.answers(`Backup ${i} checked.`);
  const now = items();
  assert.deepEqual([now.length, now[0], now[1], now.at(-1)], [61, ASKED, 'Backup 11 checked.', 'Backup 70 checked.']);
});

test('5: the main part and a part without a place have the items they had, no line twice', () => {
  const w = setup();
  const bodies = (thread: string, agentId = AVA) => contextItems(w.s, agentId, thread).map((item) => item.message!.body);
  w.mainRead(w.says(RULE).seq);
  w.answers('I will.');
  w.mainRead(w.says(PRESS, w.other).seq, w.other);
  w.says(PHOTOS, w.other);
  assert.deepEqual(bodies(MAIN_THREAD), [RULE, 'I will.', PRESS], 'what it read, and its own');
  assert.deepEqual(bodies(splitThread('sp_1')), [], 'a part without a place');
  w.begin();
  w.partRead(w.says(ASKED).seq, 'Yes, at 03:10.');
  assert.deepEqual(bodies(MAIN_THREAD), [RULE, 'I will.', PRESS, ASKED, 'Yes, at 03:10.'], 'by the agent\'s read mark, as ever');
  assert.deepEqual(bodies(splitThread('sp_1')), [RULE, 'I will.', ASKED, 'Yes, at 03:10.']);
  assert.deepEqual(bodies(splitThread('sp_9')), [], 'another part of the same agent');
  assert.deepEqual(bodies(splitThread('sp_1'), 'ag_ben'), [], 'another agent');
  endStay(w.s, 'sp_1', 'Backups');
  assert.deepEqual(bodies(splitThread('sp_1')), [], 'once its stay is over');
});

test('5: the open lines the caller read are the ones shown; any other part has neither lines nor a list, as ever', () => {
  const w = answered();
  const mine = splitThread('sp_1');
  assert.match(w.fresh(mine, { orders: null }), /could not be read just now/);
  const orders = readOrders(w.s, { agentId: AVA, forPart: 'sp_1' })!;
  assert.deepEqual(orders.whole.map((line) => line.message.body), [ASKED]);
  assert.equal(w.fresh(mine, { orders }), w.fresh(mine));
  assert.equal(w.fresh(splitThread('sp_9')), '');
  endStay(w.s, 'sp_1', 'Backups');
  assert.equal(w.fresh(mine), '', 'nor has this one once its stay is over');
});

test('5: a session of the part that goes on is told only what it does not hold yet: a new line of its place, or an edited one', () => {
  const w = answered();
  const session = openOrders(w.s, AVA, undefined, undefined, undefined, 'sp_1').all!;
  const told = () => readOrders(w.s, { agentId: AVA, forPart: 'sp_1' }, session)!.whole.map((line) => line.message.body);
  assert.deepEqual(told(), [], 'the line it answered stands in its session');
  const photos = w.says(PHOTOS);
  assert.deepEqual(told(), [], 'one it has not read yet comes as a new line');
  w.partRead(photos.seq, 'They are safe too.');
  assert.deepEqual(told(), [PHOTOS]);
  w.clock.advance(1000);
  w.chats.edit(w.asked.id, 'Did last night really work?', 'human');
  assert.deepEqual(told(), ['Did last night really work?', PHOTOS], 'an edited line comes again as it reads now');
  assert.deepEqual(w.open(), [RULE, PRESS], 'and the main part is told of neither');
});
