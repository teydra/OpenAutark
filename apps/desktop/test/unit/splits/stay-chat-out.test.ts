// A <chat> block into a chat where a part of the agent stays (agents/chat-out.ts, chat-out-stay.ts, note-part.ts): the turn that
// wrote it is told who answers there and may write it again; once that turn can no longer be told, the part gets the words, and no
// new turn of the main part begins for them. The part's own blocks go out. First the outbox of one run on the stays world
// (stay-world.ts), then the whole way with the app's split service, dispatcher and turns (stay-mail-rig.ts `real`).
// Owns: these assertions only. Never: an engine, a network or timers.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chatBlocks, ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { stayOf } from '../../../src/runtime/splits/stays.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { mail, TITLE, TOM, type MailWorld } from './stay-mail-rig.ts';
import { AVA, resting, stayWorld } from './stay-world.ts';
import { wordsRig } from './stay-words-rig.ts';

const WORDS = 'The new disk is in.';
const TWO = [{ title: 'Backups', brief: 'Look after the backups.' }, { title: 'Reports', brief: 'Write the reports.' }];

/** A part rests in the task's room; `outbox` is that of a running turn of the main part, or of the part `splitId`. */
function rig(parts = TWO.slice(0, 1)) {
  const w = stayWorld();
  const r = wordsRig(w);
  const { groupId, id } = resting(w, parts);
  /** What the turn was told, and what its app note calls when the turn ends without it. */
  const notes: string[] = [];
  const lost: Array<() => void> = [];
  const outbox = (options: { tell?: 'refuses'; splitId?: string } = {}) => {
    const { tell, splitId } = options;
    const out = new ChatOutbox(w.s, { agentId: AVA, runId: 'run_main', seenSeq: () => undefined, wakeOnHold: !splitId, ...(splitId ? { splitId } : {}) });
    out.attach((line, _aside, gone) => { notes.push(line); if (gone) lost.push(gone); return tell !== 'refuses'; });
    return out;
  };
  const block = (body: string, to = w.task) => `<chat to="${to}">${body}</chat>`;
  /** What the part got to read at its last start. */
  const given = () => w.lanes.turns.at(-1)!.notes.map((note) => note.text);
  return { w, r, groupId, id, notes, lost, outbox, block, given, room: () => r.lines(w.task), home: () => r.lines(w.home) };
}

test('while the turn works: it reads who stays there, none of the lines there, and what it writes again goes out', async () => {
  const h = rig();
  const out = h.outbox();
  h.w.says('Is the old disk still in?');
  const before = h.room();
  out.text(h.block(WORDS));
  await out.done();
  assert.deepEqual(h.room(), before, 'held');
  assert.equal(h.notes.length, 1);
  assert.ok(h.notes[0].startsWith(`[chat delivery] My chat block to ${h.w.task} is held: my part #1 “Backups” (group ${h.groupId}) stays there and answers there.`), h.notes[0]);
  assert.doesNotMatch(h.notes[0], /old disk/, 'the line is the part\'s');
  assert.ok(out.blocksClosing(h.w.task), 'no closing words post in its place');
  assert.deepEqual(h.r.told, [], 'the turn decides, so the part hears nothing yet');

  out.text(h.block(WORDS));
  await out.done();
  assert.deepEqual(h.room(), [...before, WORDS]);
  out.text(h.block('And the old one is out.'));
  await out.done();
  assert.deepEqual(h.room(), [...before, WORDS, 'And the old one is out.'], 'asked once per run and chat');
  assert.equal(h.notes.length, 1);
});

test('the part\'s own block goes out, and so does one into a chat where no part stays', async () => {
  const h = rig();
  const own = h.outbox({ splitId: h.id });
  own.text(h.block('Both backups ran.'));
  await own.done();
  assert.equal(h.room().at(-1), 'Both backups ran.');
  const main = h.outbox();
  main.text(h.block(WORDS, h.w.home));
  await main.done();
  assert.equal(h.home().at(-1), WORDS);
  assert.deepEqual(h.notes, []);
});

test('the turn can no longer be told: the resting part starts with the words, the chat gets none, no new turn of the main part', async () => {
  const h = rig();
  const before = { room: h.room(), wakes: h.w.wakeNotes(), starts: h.w.starts(h.id) };
  const out = h.outbox({ tell: 'refuses' });
  out.segment(`${h.block(WORDS)}\n${h.block('And the old one is out.')}`, true);
  await out.done();
  assert.deepEqual(h.room(), before.room);
  assert.deepEqual(h.w.wakeNotes(), before.wakes);
  assert.equal(h.w.starts(h.id), before.starts + 1);
  const first = h.given().at(-1)!;
  assert.ok(first.startsWith(`My origin ended its turn with a chat block to ${h.w.task}. I stay there, so it came to me, and nobody there has read it. What answers someone there or is new to them I say there now myself;`), first);
  assert.ok(first.endsWith(`Its words:\n${WORDS}`), first);
  assert.equal(h.r.told.length, 1, 'the second block reaches the part in the turn the first one started');
  assert.ok(h.r.told[0].text.endsWith('Its words:\nAnd the old one is out.'), h.r.told[0].text);
  const handed = `My chat block to ${h.w.task} went to my part #1 “Backups” (group ${h.groupId}) and not into the chat: it stays there and answers there.`;
  assert.deepEqual(out.notes, [handed, handed], 'the next turn of the main part reads where they went');
  assert.ok(out.blocksClosing(h.w.task));
});

test('the turn ended without its note: the part gets the words then, unless the block was written again', async () => {
  const h = rig();
  const before = h.room();
  const out = h.outbox();
  out.segment(h.block(WORDS));
  await out.done();
  assert.equal(h.lost.length, 1);
  h.lost[0]();
  await out.done();
  assert.deepEqual(h.room(), before);
  assert.ok(h.given().at(-1)?.endsWith(`Its words:\n${WORDS}`));

  const again = rig();
  const starts = again.w.starts(again.id);
  const second = again.outbox();
  second.text(again.block(WORDS));
  await second.done();
  second.text(again.block(WORDS));
  await second.done();
  again.lost[0]();
  await second.done();
  assert.equal(again.room().filter((line) => line === WORDS).length, 1);
  assert.equal(again.w.starts(again.id), starts, 'it went out: nothing is left for the part');
});

test('an answer that repeats one of these notes opens no block with it', async () => {
  const h = rig();
  const told = h.outbox();
  told.text(h.block(WORDS));
  await told.done();
  const last = h.outbox({ tell: 'refuses' });
  last.segment(h.block('And the old one is out.'), true);
  await last.done();
  const notes = [h.notes[0], h.given().at(-1), last.notes[0]];
  for (const note of notes) {
    assert.ok(note);
    assert.deepEqual(chatBlocks(`I read: ${note} And lunch is at one.`, { final: true }).blocks, [], note);
  }
});

test('one block to two chats: the free chat has it at once, the part the other one', async () => {
  const h = rig();
  const before = h.room();
  const out = h.outbox({ tell: 'refuses' });
  out.segment(h.block(WORDS, `${h.w.task} ${h.w.home}`), true);
  await out.done();
  assert.equal(h.home().at(-1), WORDS);
  assert.deepEqual(h.room(), before);
  assert.ok(h.given().at(-1)?.endsWith(`Its words:\n${WORDS}`));
});

test('the part takes no word any more: the block goes out as written, so nothing gets lost', async () => {
  const h = rig();
  h.w.says('Is the old disk still in?'); // the part works on it
  Object.assign(h.w.lanes, { tell: async () => 'held' });
  const out = h.outbox({ tell: 'refuses' });
  out.segment(h.block(WORDS), true);
  await out.done();
  assert.equal(h.room().at(-1), WORDS);
  assert.deepEqual(out.notes, []);
});

test('another part writes there: it is told the same, and its words come with its name', async () => {
  const h = rig(TWO);
  const before = h.room();
  const other = h.w.row(h.groupId, 2).id;
  const out = h.outbox({ splitId: other });
  out.text(h.block(WORDS));
  await out.done();
  assert.match(h.notes[0], /my part #1 “Backups”/);
  h.lost[0]();
  await out.done();
  assert.deepEqual(h.room(), before);
  assert.match(h.given().at(-1) ?? '', /^My other part #2 “Reports” ended its turn with a chat block to \S+\. I stay there/);
});

// --- the whole way ----------------------------------------------------------------------------------------------------

/** The app's split service: the main part's turn in `chat` split a part that stays there; both turns are over. */
async function begun(t: TestContext): Promise<{ w: MailWorld; chat: string; other: string; part: string; lines: (words?: RegExp) => string[] }> {
  let chat = '';
  let part = '';
  const w = mail(async (turn) => {
    if (turn.reason === 'split' || part) return { text: 'Done.' };
    const { splits } = turn.services;
    const group = splits!.create(
      { agentId: TOM, runId: turn.runId, conversationId: chat, thread: MAIN_THREAD, modeKey: 'general', cwd: 'workspace' },
      { goal: 'Reports for ten days', parts: [{ title: TITLE, brief: 'Write the report each day and answer here.' }] });
    part = group.splits[0]!.id;
    splits!.stayWith!(part, { conversationId: chat, read: w.chats.messages(chat, { limit: 1 }).at(-1)!.seq });
    return { text: 'A part of me stays here.' };
  }, { real: true });
  t.after(() => { w.crash(); w.db.close(); });
  chat = w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  const other = w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Garden' }).id;
  w.says(chat, 'Ten days of reports, please.');
  await w.settle();
  assert.equal(stayOf(w.db, part)?.rests, true, 'it stays and rests');
  w.turns.length = 0;
  const lines = () => w.chats.messages(chat, { limit: 50 }).filter((message) => message.authorId === TOM).map((message) => message.body);
  return { w, chat, other, part, lines };
}

test('the whole way: the main part ends a turn elsewhere with a block for the chat; the part gets it once and says it its own way', async (t) => {
  const { w, chat, other, part, lines } = await begun(t);
  const before = lines();
  w.state.brain = async (turn) => ({ text: `<chat to="${chat}">${turn.reason === 'split' ? 'I print the report now: the printer works again.' : 'The printer works again.'}</chat>` });
  w.says(other, 'The printer is repaired.');
  await w.settle();
  assert.deepEqual(lines(), [...before, 'I print the report now: the printer works again.'], 'one line, the part\'s');
  assert.deepEqual(w.got('Its words:\nThe printer works again.').map(({ lane, how }) => `${lane} ${how}`), ['part input']);
  assert.equal(w.answers('main'), 1, 'it does not go round');
  assert.equal(w.answers('part'), 1);
  assert.equal(stayOf(w.db, part)?.rests, true);
});
