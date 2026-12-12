// Status echoes (12.12.2026, rebuild D phase 1; shared/model/status-echo.ts): a line that only says a task's or a turn's
// state stays in the chat for the person and reaches no agent's input – the unseen lines, a task's thread in tasks.list,
// chat.read pages and the agent's own record; it counts against no window. Lines someone wrote, results and questions stay.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isStatusEcho } from '../../../src/shared/model/status-echo.ts';
import type { StatusLine } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { buildDelta, DELTA_LIMIT } from '../../../src/runtime/context/delta.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { setup as turnSetup } from '../agents/fixture.ts';
import { steerInput } from '../../../src/runtime/agents/dispatch-steer.ts';
import { isStaleMessageGroup } from '../../../src/runtime/agents/dispatch-groups.ts';
import { linesSince } from '../../../src/runtime/agents/pre-send.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { newestPersonLine } from '../../../src/runtime/chat/person-line.ts';
import { realtimeHistory } from '../../../src/runtime/calls/realtime/setup.ts';
import { newsMark } from '../../../src/runtime/context/chat-overview.ts';
import { buildCheckpoint } from '../../../src/runtime/context/checkpoint.ts';
import { takenLines } from '../../../src/runtime/context/quest-text.ts';
import { askContext, chatSince } from '../../../src/runtime/subconscious/exchange.ts';

/** A quest like 3.1.273: its parts, their gives, waits, reopens, field changes and switch lines between the real words. */
function quest() {
  const h = harness();
  for (const [id, name] of [['ag_mo', 'Moritz'], ['ag_ko', 'Konrad'], ['ag_ve', 'Vera']]) h.org.add(agent(id, name));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' } }) } as never;
  const s = h.services as RuntimeServices;
  const top = h.tasks.create({ kind: 'quest', title: 'Autark rebuild', assigneeKind: 'agent', assigneeId: 'ag_mo', createdBy: HUMAN_ID });
  const room = threadOf(s, top.id).id;
  const line = (text: string, type: StatusLine['type'], details: Record<string, unknown>, by = 'ag_ve') => h.chats.status(room, { type, text, details }, { authorId: by });
  const say = (authorId: string, body: string) => h.chats.send({ conversationId: room, authorId, authorKind: authorId === HUMAN_ID ? 'human' : 'agent', body });
  const ctx = (agentId: string) => ({ agent: h.org.get(agentId)!, runId: `run_${agentId}`, mode: 'general', services: s, signal: new AbortController().signal, status: () => {} }) as unknown as ToolContext;
  const delta = (agentId: string, sinceSeq = 0) => buildDelta(s, {} as never, { agent: h.org.get(agentId)!, conversationId: room, sinceSeq });
  const bare = (text: string) => text.split('\n').filter(Boolean).map((row) => row.replace(/^\[[^\]]*\] /, ''));
  const stored = () => h.chats.messages(room, { limit: 500 });
  return { ...h, s, top, room, line, say, ctx, delta, bare, stored };
}

async function busy() {
  const q = quest();
  q.say(HUMAN_ID, 'Please make it simpler.');
  const part = q.tasks.create({ title: 'Rebuild A – users and sync', assigneeKind: 'agent', assigneeId: 'ag_ve', createdBy: 'ag_mo', parentId: q.top.id });
  await q.tasks.give(part.id, 'ag_ko', 'ag_mo');
  q.tasks.update(part.id, { notes: 'Ask before the vault changes.' }, 'ag_ko');
  q.tasks.update(part.id, { status: 'waiting', waitingOn: { on: 'who', who: 'ag_ve', why: 'the sealing cost' } }, 'ag_ko');
  q.tasks.update(part.id, { status: 'open' }, 'ag_ko');
  q.line('Vera → Claude Opus 5.5 · xhigh – effort from my task (given by Konrad)', 'model_switched', { from: 'a', to: 'b' });
  // stored by an older build: no mark, known by their words
  q.line('Rebuild A – users and sync · Notes updated (by Konrad)', 'note', { taskId: part.id }, 'ag_ko');
  q.line('Waiting: Autark rebuild · Vera\'s cross-check of A–D', 'note', { taskId: q.top.id, status: 'waiting' }, 'ag_mo');
  q.say('ag_ko', 'Read it whole. Go.');
  q.tasks.finish(part.id, { status: 'done', summary: 'Design ready.' }, 'ag_ko');
  q.line('Paused:Autark rebuild', 'note', { taskId: q.top.id, status: 'waiting' }, HUMAN_ID);
  return { ...q, part };
}

const REAL = ['Please make it simpler.', 'Read it whole. Go.', '· Done: Rebuild A – users and sync'];

test('an agent\'s input from a busy quest thread shows only the real lines; the thread keeps every row', async () => {
  const q = await busy();
  const delta = q.delta('ag_ve');
  assert.deepEqual(q.bare(delta.text), REAL, delta.text);
  assert.equal(delta.lastSeq, q.stored().at(-1)!.seq, 'the cursor passes the echoes too');
  const echoes = q.stored().filter((message) => message.kind === 'status' && isStatusEcho(message)).map((message) => message.body);
  for (const word of [/^Part: /, / → Konrad/, /Notes updated/, /^(?:.* · )?Waiting: /, /Open again: /, /effort from my task/, /^Paused:/]) {
    assert.ok(echoes.some((body) => word.test(body)), `the person's thread still holds ${word}`);
  }
  const listed = await taskTools.find((tool) => tool.name === 'tasks.list')!.run({ id: q.room } as never, q.ctx('ag_mo'));
  const text = String((listed.content[0] as { text?: string }).text);
  assert.match(text, /Read it whole\. Go\./);
  assert.match(text, /Done: Rebuild A – users and sync/);
  assert.doesNotMatch(text, /Notes updated|Open again|Waiting: |effort from my task|Paused:|Part: |→ Konrad/, 'the task\'s thread in tasks.list too');
});

test('echoes count against no window: a real line stays in reach behind a long tail of them, and no "older unseen" note', () => {
  const q = quest();
  q.say(HUMAN_ID, 'The one line that matters.');
  for (let i = 0; i < DELTA_LIMIT * 4; i++) q.line(`Vera → model ${i}`, 'model_switched', {});
  const delta = q.delta('ag_mo');
  assert.deepEqual(q.bare(delta.text), ['The one line that matters.'], delta.text);
  assert.equal(delta.lastSeq, q.stored().at(-1)!.seq);
  assert.equal(q.delta('ag_mo', delta.lastSeq).text, '');
});

test('chat.read pages hold lines, not echoes; a line asked for by its number comes as it is', async () => {
  const q = await busy();
  const read = async (args: Record<string, unknown>) => String(((await chatTools.find((tool) => tool.name === 'chat.read')!.run(args as never, q.ctx('ag_mo'))).content[0] as { text?: string }).text);
  assert.deepEqual(q.bare(await read({ chatId: q.room, limit: 2 })).map((row) => row.replace(/^\[[^\]]*\] /, '')), REAL.slice(1), 'the newest two lines, not the newest two rows');
  const echo = q.stored().find((message) => message.body.includes('effort from my task'))!;
  assert.match(await read({ chatId: q.room, seq: echo.seq }), /effort from my task/);
});

test('what someone wrote is never an echo: results, questions, kept words, an agent\'s own work update – nor a line nobody marked', () => {
  const note = (text: string, details: Record<string, unknown>, type: StatusLine['type'] = 'note') => isStatusEcho({ kind: 'status', meta: { status: { type, text, details } } });
  assert.equal(note('Done: Fix the line "Waiting: nothing"', { taskId: 't' }, 'task_done'), false);
  assert.equal(note('Dropped: Open: the door', { taskId: 't' }), false);
  assert.equal(note('Answered: Which one? – no longer waiting', { taskId: 't' }), false);
  assert.equal(note('Waiting: I wrote this myself', { taskId: 't', quote: { conversationId: 'c', seq: 1 } }), false);
  assert.equal(note('Ready: two drafts, pick one', { by: 'agent' }), false);
  assert.equal(note('Ready: a line that is no task\'s', {}), false);
  assert.equal(note('Sara joined', {}, 'member_added'), false);
  assert.equal(isStatusEcho({ kind: 'text', meta: {} }), false);
  // a handoff that leaves its receiver something to do, also one stored before the mark
  assert.equal(note('Alex → Lukas · Not placed – the router did not answer (timeout). Lukas places it.', { taskId: 't' }, 'handoff'), false);
  assert.equal(note('Alex → Lukas · Unsure – Lukas (personal manager) places it.', { taskId: 't' }, 'handoff'), false);
  assert.equal(note('Alex → Konrad · Konrad – GitHub is Software & Product.', { taskId: 't' }, 'handoff'), true);
});

/** `count` echoes as they pile up in a busy thread: switch lines, handoffs, waits, field changes. */
function echoes(send: (text: string, type: StatusLine['type'], details: Record<string, unknown>) => unknown, count: number) {
  const rows: Array<[string, StatusLine['type'], Record<string, unknown>]> = [
    ['Vera → Claude Opus 5.5 · xhigh – effort from my task (given by Konrad)', 'model_switched', { from: 'a', to: 'b' }],
    ['Moritz → Konrad', 'handoff', { taskId: 't', from: 'ag_mo', to: 'ag_ko' }],
    ['Waiting: Autark rebuild · the sealing cost', 'note', { taskId: 't', status: 'waiting', echo: true }],
    ['Rebuild A – users and sync · Notes updated (by Konrad)', 'note', { taskId: 't' }],
  ];
  for (let i = 0; i < count; i++) send(...rows[i % rows.length]!);
}

test('every windowed reader counts lines, not rows: a line before or behind a long tail of echoes stays in reach', () => {
  const q = quest();
  q.chats.setMembers(q.room, { add: ['ag_ve'] }, HUMAN_ID, { quiet: true });
  const asked = q.say(HUMAN_ID, 'Please keep the vault untouched.');
  echoes(q.line, 260);
  const answer = q.say('ag_ve', 'Understood, the vault stays.');
  q.chats.markRead(q.room, 'ag_mo', asked.seq);
  const both = ['The person: Please keep the vault untouched.', 'Vera: Understood, the vault stays.'];

  // readers of the newest lines
  assert.equal(askContext(q.s, { agentId: 'ag_mo', conversationId: q.room }), both.join('\n'), 'the subconscious\'s own call');
  const first = chatSince(q.s, { agentId: 'ag_mo', conversationId: q.room });
  assert.deepEqual([first.lines.length, first.person, first.seq], [2, ['Please keep the vault untouched.'], answer.seq], 'the mind\'s first read');
  assert.deepEqual(realtimeHistory(q.s, q.room, 'ag_mo').map((entry) => entry.role), ['user', 'user'], 'a live voice');
  assert.deepEqual(buildCheckpoint(q.s, { agentId: 'ag_mo', conversationId: q.room }).open, ['Latest request: Please keep the vault untouched.'], 'the hand-over');

  // readers of the first lines after a cursor
  assert.match(newsMark(q.s, q.chats.summary(q.room), 'ag_mo'),/· 1 new · newest Vera [^:]*\d\d:\d\d: "Understood, the vault stays\."$/, '"My chats"');
  assert.deepEqual(takenLines(q.s, 'ag_mo', q.room).map((message) => message.body), ['Understood, the vault stays.'], 'the lines a turn takes');
  assert.deepEqual(linesSince(q.s, 'ag_mo', q.room, asked.seq, 0).map((line) => line.text), ['Understood, the vault stays.'], 'the pre-send look');
  const later = chatSince(q.s, { agentId: 'ag_mo', conversationId: q.room, afterSeq: asked.seq });
  assert.deepEqual([later.lines, later.seq], [['Vera: Understood, the vault stays.'], answer.seq]);
  assert.equal(isStaleMessageGroup(q.s.chats, 'ag_mo', { conversationId: q.room, wakes: [{ reason: 'message' }] } as never), false, 'its wake is not dropped as stale');
  const steered = steerInput(q.s, 'ag_mo', q.room, asked.seq)!;
  assert.match(steered.text, /Understood, the vault stays\./, 'lines folded into a running turn');
  assert.equal(steered.lastSeq, answer.seq);

  // echoes alone: nothing to read, and the cursor passes them
  echoes(q.line, 30);
  const last = q.stored().at(-1)!.seq;
  assert.deepEqual([steerInput(q.s, 'ag_mo', q.room, answer.seq)?.lines, steerInput(q.s, 'ag_mo', q.room, answer.seq)?.lastSeq], [0, last]);
  const quiet = chatSince(q.s, { agentId: 'ag_mo', conversationId: q.room, afterSeq: answer.seq });
  assert.deepEqual([quiet.lines, quiet.seq], [[], last]);

  // the earlier lines of a fold are found behind the echoes too
  const news = q.say(HUMAN_ID, 'And the logins?');
  const folded = steerInput(q.s, 'ag_mo', q.room, last, 'New:', { after: 0 })!;
  assert.match(folded.text, /Please keep the vault untouched\.[\s\S]*Understood, the vault stays\.[\s\S]*And the logins\?/);
  assert.equal(folded.lastSeq, news.seq);
});

test('the last person line for fallback routing is not buried by echoes', () => {
  const q = quest();
  const line = q.say(HUMAN_ID, 'I chose a model for this turn.');
  echoes(q.line, 210);
  assert.equal(newestPersonLine(q.s, q.room)?.id, line.id);
});

test('the lines a turn is routed by: echoes after my read mark take none of its places', async () => {
  const h = turnSetup();
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Hallo' });
  echoes((text, type, details) => h.chats.status(h.chat.id, { type, text, details }, { authorId: h.tom.id }), 60);
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Und was kostet das Ganze?' });
  const plan = (await planTurn(h.services, h.request()))!;
  assert.equal(plan.focus, 'Und was kostet das Ganze?');
});

test('the agent\'s own record takes no echo, and an echo recorded before is left out of its history', () => {
  const h = ledgerSetup();
  try {
    const asked = h.say('Where are we?');
    const echo = h.chats.status(h.chat.id, { type: 'model_switched', text: 'Tom → GPT-6.1 Sol · high', details: {} }, { authorId: h.tom.id });
    h.turn(echo.seq);
    const refs = () => h.db.all<{ ref: string }>('SELECT ref FROM context_items WHERE ref LIKE ?', ['msg:%']).map((row) => row.ref);
    assert.deepEqual(refs(), [`msg:${asked.id}`]);
    const old = h.ledger.record(h.tom.id, 'main', { kind: 'message', ref: `msg:${echo.id}`, text: '· Tom → GPT-6.1 Sol · high' });
    assert.ok(refs().includes(`msg:${echo.id}`), 'the stored record stays');
    const view = JSON.stringify(h.ledger.view(h.tom.id, 'main'));
    assert.match(view, /Where are we\?/);
    assert.doesNotMatch(view, /GPT-6\.1 Sol/);
    assert.ok(!h.ledger.items(h.tom.id, 'main').some((item) => item.itemId === old.itemId));
    assert.ok(!h.ledger.lines(h.tom.id, 'main', { visibleOnly: true }).some((item) => item.itemId === old.itemId));
    assert.equal(h.ledger.original(h.tom.id, 'main', old.itemId), undefined);
  } finally { h.cleanup(); }
});
