// Fewer agent messages (06.12.2026, owner: "hier schreiben jetzt irgendwie alle … das ist halt Überfüllung für mich"):
// the pre-send look of the outbox (agents/chat-out.ts – a block into a chat where others wrote lines this turn has not seen
// is held once, the turn is told them, or woken when it can no longer be told) and the replay of the 17:27 case in the
// group "Leadership": five agents woken at once by one line that names no one, and exactly one agent line reaches the group.
// Owns: these assertions only. Never: real engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { heldNote, heldWakeNote } from '../../../src/runtime/agents/pre-send.ts';
import { notMineText } from '../../../src/runtime/agents/not-mine.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { addressedSeqs, markAddressed } from '../../../src/runtime/chat/addressed.ts';
import { GROUP_NOTE } from '../../../src/runtime/chat/group-wake.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup } from './fixture.ts';

/** Tom (from the fixture) and Mara in a group with the person; the person's first line is what Tom's turn has seen. */
function group() {
  const h = setup();
  const mara = h.org.add(agent('ag_mara', 'Mara'));
  const room = h.chats.create({ title: 'Team', agentIds: [h.tom.id, mara.id], createdBy: HUMAN_ID, lead: h.tom.id });
  const first = h.chats.send({ conversationId: room.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Who looks at the invoice?' });
  const told: string[] = [];
  const outbox = (options: { tell?: false | 'refuse'; wakeOnHold?: boolean; seen?: number } = {}) => {
    const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1', seenSeq: (id) => (id === room.id ? options.seen ?? first.seq : undefined), wakeOnHold: options.wakeOnHold ?? true });
    if (options.tell !== false) out.attach((line) => { told.push(line); return options.tell !== 'refuse'; });
    return out;
  };
  const say = (authorId: string, body: string, extra: Record<string, unknown> = {}) =>
    h.chats.send({ conversationId: room.id, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body, ...extra });
  const tomsLines = () => h.chats.messages(room.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id).map((message) => message.body);
  return { ...h, mara, room, first, told, outbox, say, tomsLines };
}

test('pre-send look: a block into a chat where a colleague just answered is held once and the turn is told their line', async () => {
  const g = group();
  const out = g.outbox();
  g.say(g.mara.id, 'I take the invoice.');
  out.text(`<chat to="${g.room.id}">I can look at the invoice.</chat>`);
  await out.done();
  assert.deepEqual(g.tomsLines(), [], 'held: nothing posted');
  assert.equal(g.told.length, 1);
  assert.match(g.told[0], /^\[chat delivery\] My <chat to="[^"]+"> block is held: since my turn began, others wrote there – Mara at \d\d:\d\d \(#\d+\): "I take the invoice\."/);
  assert.ok(out.blocksClosing(g.room.id), 'no closing words post in place of a held block');
  out.segment(`<chat to="${g.room.id}">I can look at the invoice.</chat>`, true); // the final text repeats what the stream brought
  await out.done();
  assert.deepEqual(g.tomsLines(), [], 'the final text\'s re-scan of the held block does not send it');
  out.text(`<chat to="${g.room.id}">I can look at the invoice.</chat>`); // the same words written again
  await out.done();
  assert.deepEqual(g.tomsLines(), ['I can look at the invoice.'], 'written again, it goes out');
  g.say(g.mara.id, 'Done with it.');
  out.text(`<chat to="${g.room.id}">Thanks, Mara.</chat>`);
  await out.done();
  assert.deepEqual(g.tomsLines(), ['I can look at the invoice.', 'Thanks, Mara.'], 'one hold per chat and run: it cannot loop');
  assert.equal(g.told.length, 1);
});

test('pre-send look: lines the turn has seen, quiet lines and my own lines hold nothing', async () => {
  const g = group();
  const seen = g.say(g.mara.id, 'I take the invoice.');
  const out = g.outbox({ seen: seen.seq });
  g.say(g.mara.id, 'noting progress', { silent: true });
  out.text(`<chat to="${g.room.id}">Good, Mara.</chat>`);
  await out.done();
  assert.deepEqual(g.tomsLines(), ['Good, Mara.']);
  out.text(`<chat to="${g.room.id}">And the receipt is in the folder.</chat>`);
  await out.done();
  assert.deepEqual(g.tomsLines(), ['Good, Mara.', 'And the receipt is in the folder.'], 'my own line before it is no news');
  assert.deepEqual(g.told, []);
});

test('pre-send look: a held block whose turn can no longer be told wakes the agent with it; without that it posts as before', async () => {
  const g = group();
  const out = g.outbox({ tell: 'refuse' });
  g.say(g.mara.id, 'I take the invoice.');
  out.segment(`<chat to="${g.room.id}">I can look at the invoice.</chat>`, true);
  await out.done();
  assert.deepEqual(g.tomsLines(), [], 'held');
  const wake = g.wakeRows().find((row) => row.agent_id === g.tom.id && row.note === heldWakeNote(g.room.id, 'I can look at the invoice.'));
  assert.ok(wake, 'a wake with the held block');
  assert.equal(wake.conversation_id, g.room.id);
  assert.equal(wake.reason, 'message');

  const split = group();
  const plain = split.outbox({ tell: false, wakeOnHold: false });
  split.say(split.mara.id, 'I take the invoice.');
  plain.segment(`<chat to="${split.room.id}">I can look at the invoice.</chat>`, true);
  await plain.done();
  assert.deepEqual(split.tomsLines(), ['I can look at the invoice.'], 'nobody to tell (a part\'s turn): it posts as before');
});

test('pre-send look: a block held in one whole text goes out when a later whole text writes it again (an engine without a stream)', async () => {
  const g = group();
  const out = g.outbox();
  g.say(g.mara.id, 'I take the invoice.');
  out.segment(`<chat to="${g.room.id}">Mine too.</chat>`);
  await out.done();
  assert.deepEqual(g.tomsLines(), []);
  out.segment(`<chat to="${g.room.id}">Mine too.</chat>`, true);
  await out.done();
  assert.deepEqual(g.tomsLines(), ['Mine too.']);
});

test('pre-send look: one block to two chats, held in both, and the turn ends without its note: neither chat loses it (25.12.2026)', async () => {
  const held = async (wakeOnHold: boolean) => {
    const g = group();
    const other = g.chats.create({ title: 'Books', agentIds: [g.tom.id, g.mara.id], createdBy: HUMAN_ID, lead: g.tom.id });
    const lost: Array<() => void> = [];
    const out = g.outbox({ wakeOnHold, seen: 0, tell: false });
    out.attach((_line, _aside, gone) => { if (gone) lost.push(gone); return true; });
    g.say(g.mara.id, 'I take the invoice.');
    g.chats.send({ conversationId: other.id, authorId: g.mara.id, authorKind: 'agent', body: 'The books are closed.' });
    out.segment(`<chat to="${g.room.id} ${other.id}">I can look at the invoice.</chat>`);
    await out.done();
    const lines = (id: string) => g.chats.messages(id, { limit: 50 }).filter((message) => message.authorId === g.tom.id).map((message) => message.body);
    assert.deepEqual([lines(g.room.id), lines(other.id), lost.length], [[], [], 2], 'held in both');
    for (const gone of lost) gone();
    await out.done();
    const wakes = (id: string) => g.wakeRows().filter((row) => row.agent_id === g.tom.id && row.note === heldWakeNote(id, 'I can look at the invoice.')).length;
    return [g.room.id, other.id].map((id) => ({ lines: lines(id), wakes: wakes(id) }));
  };
  assert.deepEqual(await held(true), [{ lines: [], wakes: 1 }, { lines: [], wakes: 1 }], 'a wake with it for each chat');
  const posted = { lines: ['I can look at the invoice.'], wakes: 0 };
  assert.deepEqual(await held(false), [posted, posted], 'nobody to wake: posted once in each');
});

test('heldNote names at most five lines, the newest', () => {
  const lines = Array.from({ length: 7 }, (_, i) => ({ author: `A${i}`, at: '17:28', seq: i + 1, text: `line ${i}` }));
  const note = heldNote('ch_x', lines);
  assert.match(note, /\(\+2 earlier\) A2 at 17:28 \(#3\): "line 2"/);
  assert.doesNotMatch(note, /A1 at/);
});

// --- The 17:27 replay -------------------------------------------------------------------------------------------------

const LINE = 'Someone is swiping on my phone and I see no bubble. Is anyone using my phone? If yes, say it here.';
const ANSWER = 'Yes, that was my phone helper (Konrad): it swiped on your S23 at 17:25 to check the bubble setting. Cause: it went over ADB, which skips the Autark app, so no bubble showed. Fix: since 0.3.32 an ADB phone with the Autark app goes through the app, so the bubble shows. I update the helper now.';

/** The group "Leadership": the person and five agents, none of them another's manager – all five are woken by a line that names no one. */
function leadership() {
  const h = setup();
  const names: Array<[string, string]> = [['ag_lukas', 'Lukas'], ['ag_konrad', 'Konrad'], ['ag_paula', 'Paula'], ['ag_clara', 'Clara'], ['ag_emil', 'Emil']];
  for (const [id, name] of names) h.org.add(agent(id, name));
  const room = h.chats.create({ title: 'Leadership', agentIds: names.map(([id]) => id), createdBy: HUMAN_ID, lead: 'ag_lukas' });
  h.services.router = { route: async () => h.route } as typeof h.services.router;
  let inputTo = 0; // the seq up to which a turn's input reaches (all five started on the same line)
  h.context.delta = (input) => ({ text: 'lines', images: [], lastSeq: Math.max(input.sinceSeq, inputTo) }); // the fixture's context object is the services' one
  const turn = async (agentId: string, text: string, runId: string, upTo: number, notes: string[] = []) => {
    inputTo = upTo;
    h.state.script = async () => ({ text, stop: 'done' });
    return new TurnExecutor(() => h.services).execute(h.request({ runId, agentId, conversationId: room.id, notes: notes.map((note) => ({ text: note, at: 0 })) }));
  };
  const agentLines = () => h.chats.messages(room.id, { limit: 100 }).filter((message) => message.kind === 'text' && message.authorKind === 'agent');
  return { ...h, room, turn, agentLines };
}

test('replay 17:27: one line that names no one, five agents woken – exactly one agent line reaches the group, from the one whose work it is', async () => {
  const h = leadership();
  const line = h.chats.send({ conversationId: h.room.id, authorId: HUMAN_ID, authorKind: 'human', body: LINE });
  const woken = h.wakeRows().filter((row) => row.due_at <= h.clock.now());
  assert.deepEqual(woken.map((row) => row.agent_id).sort(), ['ag_clara', 'ag_emil', 'ag_konrad', 'ag_lukas', 'ag_paula'], 'all five are woken at once, as at 17:27');
  assert.ok(woken.every((row) => row.note === GROUP_NOTE));
  for (const id of ['ag_lukas', 'ag_konrad', 'ag_paula', 'ag_clara', 'ag_emil']) assert.equal(addressedSeqs(h.services, id, h.room.id).has(line.seq), false, `${id}: the line is nobody's own`);

  // All five turns started on that line. Three answer "not me" in their closing words, as at 17:27 – those stay in their run logs.
  await h.turn('ag_paula', 'Not me – I did not touch your phone.', 'run_paula', line.seq);
  await h.turn('ag_clara', 'Not me, my helper only uses the S9.', 'run_clara', line.seq);
  await h.turn('ag_emil', "I'm not answering in the group. Not me.", 'run_emil', line.seq);
  // The one whose helper it was answers with a block: cause and fix.
  await h.turn('ag_konrad', `<chat to="${h.room.id}">${ANSWER}</chat>`, 'run_konrad', line.seq);
  // Lukas, who started on the same line, writes his "not them either" block after Konrad's line arrived: it is held.
  await h.turn('ag_lukas', `<chat to="${h.room.id}">Not Paula, Clara or Emil either – I asked them.</chat>`, 'run_lukas', line.seq);
  const held = h.wakeRows().find((row) => row.agent_id === 'ag_lukas' && row.note?.startsWith('My <chat to='));
  assert.ok(held, 'Lukas is woken with his held block (his turn had ended)');
  // His next turn reads Konrad's answer above the held block and lets it go.
  const last = h.chats.messages(h.room.id, { limit: 100 }).at(-1)!;
  await h.turn('ag_lukas', '<idle/>', 'run_lukas_2', last.seq, [held.note!]);

  const lines = h.agentLines();
  assert.equal(lines.length, 1, `exactly one agent line in the group, got: ${lines.map((message) => `${message.authorId}: ${message.body}`).join(' | ')}`);
  assert.equal(lines[0].authorId, 'ag_konrad', 'from the one whose work it is');
  assert.match(lines[0].body, /Cause:/);
  assert.match(lines[0].body, /Fix:/);
  assert.doesNotMatch(lines[0].body, /sorry|apolog|never again|won't happen again|not again without asking/i, 'no apology, no new self-limit');
  assert.equal(h.wakeRows().some((row) => row.reason === 'review' && row.agent_id === 'ag_lukas'), false, "Konrad's line withdrew the lead's nudge");
});

// Before 06.12.2026 the line was every woken agent's own and the safety net posted their "not me"; since CEO 19.12.2026 no
// final text is posted at all, so even then it stays in the run log.
test('replay 17:27: even had the line been every woken agent\'s own, their "not me" stays in the run log', async () => {
  const h = leadership();
  const line = h.chats.send({ conversationId: h.room.id, authorId: HUMAN_ID, authorKind: 'human', body: LINE });
  markAddressed(h.services, line, ['ag_paula']); // what delivery did before 06.12.2026 for every top agent
  const request = h.request({ runId: 'run_before', agentId: 'ag_paula', conversationId: h.room.id });
  const plan = (await planTurn(h.services, request))!;
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: line.seq }, request, h.attempt({ text: 'Not me – I did not touch your phone.', stop: 'done' }));
  assert.deepEqual(h.agentLines().map((message) => message.body), [], 'only a block posts');
});

// --- Audit 20.12.2026 (owner 1.20656): only the @-named or responsible agent answers a group line; the others post nothing ---

test('notMineText: a short "not me" without a hand-on; a real answer, a hand-on with @ or a long reason is not one', () => {
  for (const said of ['Not me – I did not touch your phone.', "Not my area.", "It wasn't me.", 'Nicht mein Bereich.', 'Das war ich nicht.', 'Ich war es nicht, ich nutze nur das S9.', "I didn't touch your phone."]) assert.equal(notMineText(said), true, said);
  for (const said of [ANSWER, 'Not me – @Konrad, that was your helper.', 'Nothing to do here.', `Not me. ${'x'.repeat(300)}`]) assert.equal(notMineText(said), false, said.slice(0, 40));
});

test('replay 17:27 with blocks: a "not me" <chat> block of an agent the line did not name is not posted; the answer of the one whose work it is is', async () => {
  const h = leadership();
  const line = h.chats.send({ conversationId: h.room.id, authorId: HUMAN_ID, authorKind: 'human', body: LINE });
  await h.turn('ag_paula', `<chat to="${h.room.id}">Not me – I did not touch your phone.</chat>`, 'run_paula', line.seq);
  await h.turn('ag_clara', `<chat to="${h.room.id}">Nicht mein Bereich.</chat>`, 'run_clara', line.seq);
  assert.deepEqual(h.agentLines().map((message) => message.body), [], 'no "not me" line reaches the group');
  await h.turn('ag_konrad', `<chat to="${h.room.id}">${ANSWER}</chat>`, 'run_konrad', line.seq);
  assert.deepEqual(h.agentLines().map((message) => message.authorId), ['ag_konrad']);
});

test('a group line that @names one agent wakes only that one, and its own "not me" is an answer and posts', async () => {
  const h = leadership();
  const line = h.chats.send({ conversationId: h.room.id, authorId: HUMAN_ID, authorKind: 'human', body: '@Paula did you swipe on my phone?', mentions: ['ag_paula'] });
  const woken = h.wakeRows().filter((row) => row.due_at <= h.clock.now()).map((row) => row.agent_id);
  assert.deepEqual(woken, ['ag_paula'], 'only the named one is woken');
  assert.equal(addressedSeqs(h.services, 'ag_paula', h.room.id).has(line.seq), true);
  await h.turn('ag_paula', `<chat to="${h.room.id}">Not me – I did not touch your phone.</chat>`, 'run_paula', line.seq);
  assert.deepEqual(h.agentLines().map((message) => message.authorId), ['ag_paula'], 'asked by name, her answer goes out');
});
