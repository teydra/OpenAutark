// The finish of a turn in the one-context model (13.11.2026, agents/turn-finish.ts): lines folded in from another chat
// are seen once the turn ends done (its queued wake there is stale); a failed turn moves nothing. CEO 19.12.2026: a turn's
// text outside blocks is never posted – only its blocks reach chats; a written call leaves the person who waits one failed
// line, unless that would bypass an outbox hold or refusal. A shutdown cut posts nothing; the person's
// Stop posts what was written as a 'stopped' message.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn, takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { WRITTEN_CALL_LINE } from '../../../src/runtime/agents/net-repeat.ts';
import { type WakeGroup } from '../../../src/runtime/agents/dispatch-groups.ts';
import type { StopKind, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup } from './fixture.ts';

/** Tom works in his 1:1 (h.chat); chat B ("Launch") is another chat of his where the person wrote while he worked. */
function rig() {
  const h = setup();
  const logged: Array<{ message: string; data?: unknown }> = [];
  h.services.log = { ...h.services.log, info: (message: string, data?: unknown) => { logged.push({ message, data }); } } as typeof h.services.log;
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Write the intro' });
  const other = h.chats.create({ title: 'Launch', agentIds: [h.tom.id], createdBy: HUMAN_ID });
  const folded = h.chats.send({ conversationId: other.id, authorId: HUMAN_ID, body: 'Is the launch still on Friday?' });
  const finish = async (result: EngineTurnResult, options: { stopKind?: StopKind; out?: ChatOutbox; noFold?: boolean; foldedSeq?: number } = {}) => {
    const others = options.noFold ? new Map() : new Map([[other.id, { seq: options.foldedSeq ?? folded.seq }]]);
    const request = h.request({ control: { lastSeq: 0, steeredSeq: 0, others, ...(options.stopKind ? { stopKind: options.stopKind } : {}) } });
    const plan = (await planTurn(h.services, request))!;
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: asked.seq }, request, h.attempt(result), options.out);
  };
  const cursor = () => h.chats.members(other.id).find((member) => member.memberId === h.tom.id)!.readSeq;
  const group = (): WakeGroup => {
    const wakes = h.wakes.list(h.tom.id).filter((wake) => wake.conversationId === other.id && wake.reason === 'message');
    return { conversationId: other.id, wakes, reason: 'message', rank: 0, dueAt: 0, createdAt: 0, priority: 'normal', overdue: false } as unknown as WakeGroup;
  };
  const tomLines = (chatId: string) => h.chats.messages(chatId, { limit: 50 }).filter((message) => message.authorId === h.tom.id && message.kind === 'text');
  return { ...h, other, folded, asked, finish, cursor, group, tomLines, logged };
}

test('CEO 19.12.2026: nothing addressed – the final text stays in the run log, no chat gets it', async () => {
  const h = rig();
  await h.finish({ text: 'Thinking aloud.\n\nFriday still holds.', stop: 'done' });
  assert.deepEqual(h.tomLines(h.other.id), [], 'not the chat of the newest person line');
  assert.deepEqual(h.tomLines(h.chat.id), []);
  const answer = h.items.find((item) => item.kind === 'note' && (item.data as { answer?: boolean }).answer);
  assert.equal((answer?.data as { visibility?: string } | undefined)?.visibility, 'internal', 'the run log keeps it');
  const own = rig();
  await own.finish({ text: 'Here is the intro.', stop: 'done' }, { noFold: true });
  assert.deepEqual(own.tomLines(own.chat.id), [], 'without a fold: not the wake chat either');
});

test('a block to the asking chat posts alone – the text outside blocks stays in the run log', async () => {
  const h = rig();
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
  const text = `Checking the plan.\n<chat to="${h.other.id}">Yes, Friday 10:00.</chat>`;
  out.segment(text, true);
  await out.done();
  await h.finish({ text, stop: 'done' }, { out });
  assert.deepEqual(h.tomLines(h.other.id).map((message) => message.body), ['Yes, Friday 10:00.']);
  assert.deepEqual(h.tomLines(h.chat.id), []);
  assert.equal(h.logged.filter((entry) => entry.message === 'unaddressed answer posted').length, 0);
});

/** A turn whose final text is `text`, its blocks posted by a real outbox first. */
async function withBlocks(h: ReturnType<typeof rig>, text: string) {
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
  out.segment(text, true);
  await out.done();
  await h.finish({ text, stop: 'done' }, { out });
  return out;
}

test('a block held for unseen lines: a wake brings it, nothing posts in its place', async () => {
  const h = rig();
  const out = new ChatOutbox(h.services, {
    agentId: h.tom.id, runId: 'run_1', seenSeq: () => h.folded.seq, wakeOnHold: true,
  });
  const reader = h.org.add(agent('ag_reader', 'Reader'));
  h.chats.setMembers(h.other.id, { add: [reader.id] }, HUMAN_ID);
  h.chats.send({ conversationId: h.other.id, authorId: reader.id, body: 'The date might move.' });
  const text = `<chat to="${h.other.id}">Friday still holds.</chat>\n\nFriday still holds.`;
  out.segment(text, true);
  await out.done();
  assert.ok(h.wakes.list(h.tom.id).some((wake) => wake.conversationId === h.other.id && wake.note?.includes('was held')));
  await h.finish({ text, stop: 'done' }, { out });
  assert.deepEqual(h.tomLines(h.other.id), []);
});

test('a failed block: what landed stands, nothing posts in its place', async () => {
  for (const [code, landed, expected] of [
    ['unavailable', false, []],
    ['unavailable', true, ['Yes.']], // a failure reported after the row was stored is still not a reason to double-post
    ['forbidden', false, []],
  ] as const) {
    const h = rig();
    const send = h.chats.send.bind(h.chats);
    h.chats.send = (input) => {
      if (input.authorId !== h.tom.id) return send(input);
      if (landed) send(input);
      throw new WorkforceError(code, 'Test rejection.');
    };
    const out = await withBlocks(h, `<chat to="${h.other.id}">Yes.</chat>\n\nFriday still holds.`);
    assert.ok(out.notes.some((note) => note.includes('Test rejection.')));
    assert.deepEqual(h.tomLines(h.other.id).map((message) => message.body), expected);
  }
});

test('a shutdown cut posts nothing (the partial text is the journal\'s Answer); the person\'s Stop posts a stopped message', async () => {
  const h = rig();
  const request = h.request({ control: { lastSeq: 0, steeredSeq: 0, stopKind: 'shutdown' } });
  const plan = (await planTurn(h.services, request))!;
  finishTurn(h.services, plan, h.routed(), request, h.attempt({ text: '', stop: 'interrupted' }, { streamed: 'The intro starts with' }));
  assert.deepEqual(h.tomLines(h.chat.id), []);
  const answer = h.items.find((item) => item.kind === 'note' && (item.data as { answer?: boolean }).answer);
  assert.equal((answer?.data as { text?: string } | undefined)?.text, 'The intro starts with');
  const stop = h.request({ runId: 'run_2', control: { lastSeq: 0, steeredSeq: 0, stopKind: 'human' } });
  finishTurn(h.services, (await planTurn(h.services, stop))!, h.routed(), stop, h.attempt({ text: '', stop: 'interrupted' }, { streamed: 'The intro starts with' }));
  assert.deepEqual(h.tomLines(h.chat.id).map((message) => [message.state, message.body]), [['stopped', 'The intro starts with']]);
});

// 15.11.2026 privacy fix (found at the installed 0.3.6, chat/addressed.ts): only a person's line delivery gave this agent as its
// own makes it the one they wait on. A colleague given a task in the person's chat had posted there – the person's line to the
// manager stood unseen in its input. Since CEO 19.12.2026 the one post left is a written call's failed line (personChat).
// Negative: a line to someone else (before or after the join, in the same millisecond, by @mention or because another agent is
// the top agent); positive: a direct line and one addressed into a running task turn.
const WRITTEN = '[ran Bash: {"command":"ls"}]';
function room(agents: 'ida' | 'ida+tom', options: { sameTick?: boolean } = {}) {
  const h = setup();
  const ida = h.org.add(agent('ag_ida', 'Ida'));
  if (agents === 'ida+tom') h.tom.managerId = ida.id; // Ida is the chat's one top agent: a line without @ is hers
  const chat = h.chats.create({ title: 'Report', agentIds: agents === 'ida' ? [ida.id] : [ida.id, h.tom.id], createdBy: HUMAN_ID });
  const finish = async (reason: TurnRequest['reason'], options: { lastSeq?: number; steeredSeq?: number; text?: string } = {}) => {
    const request = h.request({ conversationId: chat.id, reason, control: { lastSeq: options.lastSeq ?? 0, steeredSeq: options.steeredSeq ?? 0 } });
    const plan = (await planTurn(h.services, request))!;
    const seen = h.chats.messages(chat.id, { limit: 50 }).at(-1)!.seq;
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: options.lastSeq ?? seen }, request, h.attempt({ text: options.text ?? WRITTEN, stop: 'done' }));
  };
  const join = () => { if (!options.sameTick) h.clock.advance(1_000); h.chats.setMembers(chat.id, { add: [h.tom.id] }, ida.id); };
  const mine = () => h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id && message.kind === 'text');
  const tomLines = () => mine().map((message) => message.body);
  const failed = () => mine().filter((message) => message.state === 'failed' && (message.meta as { error?: string } | undefined)?.error === WRITTEN_CALL_LINE).length;
  return { ...h, ida, chat, finish, join, tomLines, failed };
}

test('privacy: a colleague given a task in the person\'s chat posts nothing – the person\'s line was the manager\'s (+1 s and the same tick)', async () => {
  for (const sameTick of [false, true]) {
    const h = room('ida', { sameTick });
    h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Please have Tom collect three facts and tell me.' });
    h.join();
    await h.finish('task');
    assert.deepEqual(h.tomLines(), [], `not even a failed line (same tick: ${sameTick})`);
  }
  const h = room('ida');
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Please have Tom collect three facts and tell me.' });
  h.join();
  await h.finish('task', { text: 'Done with the task.' });
  assert.deepEqual(h.tomLines(), [], 'the final text stays in the run log');
  const answer = h.items.find((item) => item.kind === 'note' && (item.data as { answer?: boolean }).answer);
  assert.equal((answer?.data as { visibility?: string } | undefined)?.visibility, 'internal');
});

test('privacy: a member woken by a colleague posts nothing – the person\'s unseen line was to someone else (@mention, top agent)', async () => {
  const mentioned = room('ida+tom');
  mentioned.chats.send({ conversationId: mentioned.chat.id, authorId: HUMAN_ID, body: '@Ida please write the report', mentions: ['ag_ida'] });
  mentioned.chats.send({ conversationId: mentioned.chat.id, authorId: 'ag_ida', body: '@Tom please start', mentions: [mentioned.tom.id] });
  await mentioned.finish('message');
  assert.deepEqual(mentioned.tomLines(), [], 'an @mention of Ida is never Tom\'s');

  const picked = room('ida+tom'); // Tom reports to Ida: she is the top agent and takes a line without @
  picked.chats.send({ conversationId: picked.chat.id, authorId: HUMAN_ID, body: 'Who writes the report?' });
  await picked.finish('task');
  assert.deepEqual(picked.tomLines(), [], 'the top agent is Ida, not Tom');
});

test('30.11.2026: a turn that did not end done tells the agent next time what did not arrive – the cut block and a refused one', async () => {
  for (const stop of ['error', 'interrupted', 'limit'] as const) {
    const h = rig();
    const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
    out.text(`<chat to="ch_nowhere">Refused.</chat>\n<chat to="${h.other.id}">Half a sent`);
    await out.done();
    await h.finish({ text: '', stop }, { out });
    const notes = takeRepairNotes(h.services, h.tom.id, (await planTurn(h.services, h.request()))!.thread);
    assert.equal(notes.length, 2, `${stop}: ${notes.join(' | ')}`);
    assert.match(notes[0], /ch_nowhere.*was not posted/);
    assert.equal(notes[1], `My <chat to="${h.other.id}"> block was cut off when the turn ended and was not posted.`);
    assert.ok(!h.tomLines(h.other.id).some((message) => message.body.includes('Half a sent')), 'an unfinished block is never posted');
  }
});
