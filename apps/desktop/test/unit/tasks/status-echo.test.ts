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
});

test('the agent\'s own record takes no echo, and an echo recorded before is left out of its history', () => {
  const h = ledgerSetup();
  try {
    const asked = h.say('Where are we?');
    const echo = h.chats.status(h.chat.id, { type: 'model_switched', text: 'Tom → GPT-6.1 Sol · high', details: {} }, { authorId: h.tom.id });
    h.turn(echo.seq);
    const refs = () => h.db.all<{ ref: string }>('SELECT ref FROM context_items WHERE ref LIKE ?', ['msg:%']).map((row) => row.ref);
    assert.deepEqual(refs(), [`msg:${asked.id}`]);
    h.ledger.record(h.tom.id, 'main', { kind: 'message', ref: `msg:${echo.id}`, text: '· Tom → GPT-6.1 Sol · high' });
    assert.ok(refs().includes(`msg:${echo.id}`), 'the stored record stays');
    const view = JSON.stringify(h.ledger.view(h.tom.id, 'main'));
    assert.match(view, /Where are we\?/);
    assert.doesNotMatch(view, /GPT-6\.1 Sol/);
  } finally { h.cleanup(); }
});
