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
import { isStaleMessageGroup, type WakeGroup } from '../../../src/runtime/agents/dispatch-groups.ts';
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

test('a folded line is seen once the turn ends done – its queued message wake is stale; a failed turn moves nothing', async () => {
  const h = rig();
  assert.equal(isStaleMessageGroup(h.chats, h.tom.id, h.group()), false);
  await h.finish({ text: '', stop: 'error', error: { code: 'internal', message: 'boom' } });
  assert.ok(h.cursor() < h.folded.seq, 'a failed turn is delivered again');
  await h.finish({ text: 'Done here.', stop: 'done' });
  assert.ok(h.cursor() >= h.folded.seq, 'seen');
  assert.equal(isStaleMessageGroup(h.chats, h.tom.id, h.group()), true, 'one context saw it: no second turn');
});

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

test('a quiet block in the asking chat posts quiet; the text after it stays in the run log', async () => {
  const h = rig();
  await withBlocks(h, `<chat to="${h.other.id}" quiet>I am checking.</chat>\n\nFriday still holds.`);
  assert.deepEqual(h.tomLines(h.other.id).map((message) => [message.body, message.silent]), [['I am checking.', true]]);
});

test('a new person line folded into the same chat after a block: only the blocks post', async () => {
  const h = rig();
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1', seenSeq: () => h.folded.seq });
  out.segment(`<chat to="${h.other.id}">Yes, Friday at 10:00.</chat>`);
  await out.done();
  const next = h.chats.send({ conversationId: h.other.id, authorId: HUMAN_ID, body: 'Which room?' });
  await h.finish({ text: 'Room 4.', stop: 'done' }, { out, foldedSeq: next.seq });
  assert.deepEqual(h.tomLines(h.other.id).map((message) => message.body), ['Yes, Friday at 10:00.']);
});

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

test('a quiet block and a normal one each post as written; the turn needs no other line', async () => {
  for (const quiet of [true, false]) {
    const h = rig();
    const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
    const text = `<chat to="${h.other.id}"${quiet ? ' quiet' : ''}>Friday at 10:00.</chat><idle/>`;
    out.segment(text, true);
    await out.done();
    await h.finish({ text, stop: 'done' }, { out });
    assert.deepEqual(h.tomLines(h.other.id).map((message) => [message.body, message.silent]), [['Friday at 10:00.', quiet]]);
  }
});

test('a block to another chat posts there; the asking chat gets nothing else', async () => {
  const h = rig(); // asked in the newest chat (h.other); the block goes to the older one
  await withBlocks(h, `<chat to="${h.chat.id}">Correction: the intro is due Monday.</chat>\n\nFriday still holds.`);
  assert.deepEqual(h.tomLines(h.other.id), []);
  assert.deepEqual(h.tomLines(h.chat.id).map((message) => message.body), ['Correction: the intro is due Monday.']);
});

test('a refused block and a rejected tool imitation post nothing in their place', async () => {
  const refused = rig();
  await withBlocks(refused, '<chat to="ch_nowhere">To a colleague.</chat>\n\nFriday still holds.');
  assert.deepEqual(refused.tomLines(refused.other.id), []);

  const failed = rig(); // meant for the asking chat: the repair note covers it, no stand-in posts
  const out = await withBlocks(failed, `<chat to="${failed.other.id}">[ran Bash: {"command":"ls"}]</chat>\n\nSent.`);
  assert.ok(out.notes.some((note) => note.includes('only imitated a tool call')));
  assert.deepEqual(failed.tomLines(failed.other.id), []);
});

for (const [mode, title] of [
  ['normal', 'a normal block to a part answers in its task room, even though it is stored silent'],
  ['imitation', 'a rejected imitation to a part cannot fall back into its task room'],
  ['refused', 'a part refused by lineTarget cannot fall back into its task room'],
] as const) test(title, async () => {
  const h = setup();
  const own = { notes: '', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: HUMAN_ID } as const;
  const top = h.tasks.create({ title: 'Report', ...own });
  const part = h.tasks.create({ title: 'Numbers', parentId: top.id, ...own });
  const chat = h.chats.get(top.id)!;
  const asked = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, taskId: top.id, body: 'How is the report?' });
  const request = h.request({ conversationId: chat.id });
  const plan = (await planTurn(h.services, request))!;
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: request.runId, seenSeq: () => asked.seq });
  const text = `<chat to="${part.id}">${mode === 'imitation' ? '[ran Bash: {"command":"ls"}]' : 'The numbers are in.'}</chat>\n\nThe numbers are ready.`;
  const getTask = h.tasks.get.bind(h.tasks);
  // Only thread resolution fails: the part still exists, and the asking room is valid for finishTurn.
  if (mode === 'refused') h.tasks.get = (id) => id === top.id ? undefined : getTask(id);
  try {
    out.segment(text, true);
    await out.done();
  } finally { h.tasks.get = getTask; }
  if (mode === 'refused') assert.ok(out.notes.some((note) => note.includes(`Task ${top.id} not found.`)));
  await finishTurn(h.services, plan, { ...h.routed(), lastSeq: asked.seq }, request, h.attempt({ text, stop: 'done' }), out);
  const mine = h.chats.messages(chat.id, { limit: 50 }).filter((line) => line.authorId === h.tom.id && line.kind === 'text');
  assert.deepEqual(mine.map((line) => [line.taskId, line.body, line.silent]), mode === 'normal' ? [[part.id, 'The numbers are in.', true]] : []);
});

test('08.12.2026: only a block elsewhere and then <idle/> – the block stands, the asking chat gets nothing else', async () => {
  const h = rig();
  Object.assign(h.services.runs, { updateItem: () => {} });
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
  out.segment(`<chat to="${h.chat.id}">Passed on.</chat>`); // before a tool call
  await out.done();
  await h.finish({ text: '<idle/>', stop: 'done' }, { out });
  assert.deepEqual(h.tomLines(h.other.id), []);
  assert.deepEqual(h.tomLines(h.chat.id).map((message) => message.body), ['Passed on.']);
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

test('privacy: a written call leaves one failed line for a person\'s line to the agent, and one addressed into its running task turn', async () => {
  const direct = room('ida+tom');
  direct.chats.send({ conversationId: direct.chat.id, authorId: HUMAN_ID, body: '@Tom how far are you?', mentions: [direct.tom.id] });
  await direct.finish('message');
  assert.equal(direct.failed(), 1, 'the line woke Tom');

  const during = room('ida');
  during.join();
  const input = during.chats.messages(during.chat.id, { limit: 50 }).at(-1)!.seq;
  during.clock.advance(1_000);
  const asked = during.chats.send({ conversationId: during.chat.id, authorId: HUMAN_ID, body: '@Tom are you done?', mentions: [during.tom.id] });
  await during.finish('task', { lastSeq: input, steeredSeq: asked.seq });
  assert.equal(during.failed(), 1, 'the line addressed into the running task turn');

  const plain = room('ida+tom'); // the same line, a plain final text: nothing posts
  plain.chats.send({ conversationId: plain.chat.id, authorId: HUMAN_ID, body: '@Tom how far are you?', mentions: [plain.tom.id] });
  await plain.finish('message', { text: 'Done with the task.' });
  assert.deepEqual(plain.tomLines(), []);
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

test('CEO 19.12.2026: a done turn that wrote nothing while a person\'s line awaited it leaves no note and posts nothing', async () => {
  const notesOf = async (h: ReturnType<typeof rig>) => takeRepairNotes(h.services, h.tom.id, (await planTurn(h.services, h.request()))!.thread);
  for (const text of ['  \n', 'Friday still holds.']) {
    const h = rig();
    await h.finish({ text, stop: 'done' });
    assert.deepEqual(await notesOf(h), [], JSON.stringify(text));
    assert.deepEqual(h.tomLines(h.other.id), []);
  }
});

test('30.11.2026: a failed turn without an open or refused block leaves no delivery note', async () => {
  const h = rig();
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
  out.text(`<chat to="${h.other.id}">Whole.</chat> Then prose naming <chat> only.`);
  await out.done();
  await h.finish({ text: '', stop: 'error' }, { out });
  assert.deepEqual(takeRepairNotes(h.services, h.tom.id, (await planTurn(h.services, h.request()))!.thread), []);
  assert.deepEqual(h.tomLines(h.other.id).map((message) => message.body), ['Whole.']);
});
