// A person's timer, "Later" and repeating to-dos (F03; Quests round 20.11.2026: the ring is the to-do's own `at`, the
// app pushes once when it comes – no schedule row rings): a timer's duration is its to-do's time; "Later" moves the
// time (the to-do stays open, no receipt, nobody woken) and it rings again then; a daily timer's Done posts a receipt and
// moves its time to the next day – its author hears only the first Done – and "Stop repeating" ends it; a timer block posted again with its id moves the time, and "Later" or an answer on
// the newer message reaches the same to-do; an ask block sent in a <chat> block is a to-do ("todo": false is not); a
// To-do-only phone link may use "Later" and stop repeating; a day without a time rings at the start of work, not at
// midnight; a timer's wall time (and a block's due
// time) is read in the person's zone.
// Owns: these assertions only. Never: real timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { countNow, isLater } from '../../../src/shared/model/todo-later.ts';
import { isDayOnly } from '../../../src/shared/model/day-settings.ts';
import { addDays, wallOf, wallTime } from '../../../src/shared/text/when.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import { prepareWidget } from '../../../src/runtime/tasks/timers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { canSnooze } from '../../../src/ui/blocks/snooze.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { agent, harness } from '../chat/harness.ts';

const M = 60_000;
const H = 60 * M;

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  /** A timer Ava set in the chat (rebuild tasks P2: only a to-do that points to its message keeps that chat – its receipts go there). */
  const timer = (widget: Record<string, unknown>, title = 'Take the bread out') => h.tasks.create({
    conversationId: chat.id, title, assigneeKind: 'human', createdBy: 'ag_ava', widget: { type: 'timer', label: title, ...widget },
  }, { anchor: h.chats.send({ conversationId: chat.id, authorId: 'ag_ava', authorKind: 'agent', body: title, silent: true }) });
  const at = (ms: number) => { h.clock.set(ms); h.ring(); };
  /** Pushes for the ring of a to-do (not the 'new to-do' notice). */
  const rings = (title: string) => h.notified.filter((note) => note.kind === 'todo' && note.title === title).length;
  /** B-076: an answer in the chat wakes the author as the person's typed line does ('message'). */
  const answerWakes = () => h.wakes.list('ag_ava').filter((wake) => wake.reason === 'message' || wake.reason === 'answer');
  const receipts = () => h.chats.messages(chat.id).filter((message) => message.kind === 'answer');
  return { ...h, chat, timer, at, answerWakes, receipts, rings };
}

test('"Later": the time moves, the to-do stays open – no receipt, nobody woken – and rings again then', () => {
  const h = setup();
  const start = h.clock.now();
  const todo = h.timer({ duration: 'PT5M' });
  h.at(start + 5 * M + 1000);
  const wakes = h.wakes.list('ag_ava').length;
  const later = h.tasks.snooze(todo.id, h.clock.now() + 10 * M);
  assert.deepEqual([later.status, later.at, later.waitingOn], ['open', start + 15 * M + 1000, undefined]);
  assert.equal(h.receipts().length, 0);
  assert.equal(h.wakes.list('ag_ava').length, wakes, 'nobody woken');
  assert.equal(countNow([h.tasks.get(todo.id)!], h.clock.now()), 0, 'not due now while its time is ahead');
  h.at(start + 15 * M + 2000);
  assert.equal(h.rings('Take the bread out'), 2, 'it rings at its new time');
  assert.throws(() => h.tasks.snooze(todo.id, h.clock.now() + 1000), /at least a minute/);
});

test('a daily timer: Done posts a receipt and moves to the next day, its author hears only the first; Stop repeating ends it', () => {
  const h = setup();
  const nine = new Date(h.clock.now());
  nine.setHours(9, 0, 0, 0);
  if (nine.getTime() <= h.clock.now()) nine.setDate(nine.getDate() + 1);
  const todo = h.timer({ at: nine.toISOString(), repeat: 'daily' }, 'Take the pills');
  assert.equal(todo.at, nine.getTime());
  h.at(nine.getTime() + 1000);
  assert.equal(h.rings('Take the pills'), 1);
  const done = h.tasks.answer({ taskId: todo.id, answer: { done: true }, by: HUMAN_ID })!;
  const tomorrow = new Date(nine);
  tomorrow.setDate(tomorrow.getDate() + 1);
  assert.deepEqual([done.status, done.at, done.ledger.doneCount], ['open', tomorrow.getTime(), 1], 'open again at the same time tomorrow');
  assert.equal(isLater(done, h.clock.now()), true, 'tomorrow\'s ring waits under Later');
  assert.equal(h.receipts().length, 1);
  assert.equal(h.answerWakes().length, 1);
  h.at(tomorrow.getTime() + 1000);
  assert.equal(h.rings('Take the pills'), 2, 'it rings again the next day');
  h.tasks.answer({ taskId: todo.id, answer: { done: true }, by: HUMAN_ID });
  assert.equal(h.receipts().length, 2, 'each Done has its receipt');
  assert.equal(h.answerWakes().length, 1, 'the author hears only the first Done');
  const stopped = h.tasks.stopRepeating(todo.id, HUMAN_ID);
  assert.equal(stopped.status, 'done');
  assert.equal((stopped.widget as { repeat?: string }).repeat, undefined);
  assert.throws(() => h.tasks.stopRepeating(h.timer({ duration: 'PT1M' }).id, HUMAN_ID), /does not repeat/);
});

test('a To-do-only phone link may move a to-do later and stop repeating', () => {
  const info = sessionInfo(createHandlerTable(), { kind: 'device', deviceId: 'dv_phone', secure: false });
  assert.ok(info.allowedMethods.includes('todos.snooze'));
  assert.ok(info.allowedMethods.includes('todos.stopRepeating'));
});

test('a day without a time rings once at the start of that working day, not at its midnight', () => {
  const h = setup();
  const zone = dayZone({}); // the harness has no settings: the process zone, as the ring reads it
  const day = addDays(wallOf(h.clock.now(), zone).date, 2);
  const midnight = wallTime(day, 0, zone);
  const todo = h.tasks.create({ title: 'Call the tax office', assigneeKind: 'human', createdBy: HUMAN_ID, at: midnight });
  assert.equal(isDayOnly(todo, zone), true);
  h.at(midnight + M);
  assert.equal(h.rings('Due: Call the tax office'), 0, 'not at 00:00');
  const start = wallTime(day, 8 * 60, zone); // the default work start
  h.at(start + 1000);
  assert.equal(h.rings('Due: Call the tax office'), 1, 'at the start of work');
  h.at(start + 2 * H);
  assert.equal(h.rings('Due: Call the tax office'), 1, 'once');
});

test('a timer\'s wall time and a block\'s due time are read in the person\'s zone; a duration counts from the message', () => {
  const from = Date.UTC(2026, 9, 20, 7, 0);
  for (const zone of ['Asia/Tokyo', 'America/New_York']) {
    const armed = prepareWidget({ type: 'timer', label: 'Tea', at: '2026-10-25T09:00' }, from, HUMAN_ID, zone);
    assert.equal(armed.at, wallTime('2026-10-25', 9 * 60, zone), zone);
  }
  assert.equal(prepareWidget({ type: 'timer', label: 'Tea', duration: 'PT10M' }, from, HUMAN_ID, 'Asia/Tokyo').at, from + 10 * M);
  const h = setup();
  (h.services as { settings?: unknown }).settings = { get: () => ({ profile: { timezone: 'Asia/Tokyo' } }) };
  const body = '```ui\n' + JSON.stringify({ type: 'confirm', instructions: 'Sign the lease', important: true, due: '2026-10-25T09:00', why: 'The landlord hands over the keys once it is signed.' }) + '\n```';
  const message = h.chats.send({ conversationId: h.chat.id, body, authorId: 'ag_ava', authorKind: 'agent' });
  const blocks = uiBlocksOf(body);
  const [todo] = h.tasks.ingestBlocks(message, blocks.map((entry) => entry.block), blocks.map((entry) => entry.index));
  assert.equal(todo.at, wallTime('2026-10-25', 9 * 60, 'Asia/Tokyo'), 'the due time is 09:00 in Tokyo');
});

/** A monthly to-do of 31 January 2027, 09:00 in the person's zone; `done` ticks it at its time and answers the next one. */
function monthEnd(assignee: 'human' | 'ag_ava' = 'human') {
  const h = setup();
  const zone = dayZone(h.services as unknown as RuntimeServices);
  const nine = (date: string) => wallTime(date, 9 * 60, zone);
  const { id } = h.tasks.create({ title: 'Month end', assigneeKind: assignee === 'human' ? 'human' : 'agent', ...(assignee === 'human' ? {} : { assigneeId: assignee }), createdBy: HUMAN_ID, at: nine('2027-01-31'), repeat: 'monthly' });
  const time = () => h.tasks.get(id)!.at!;
  const done = () => { h.clock.set(time()); h.tasks.finish(id, { status: 'done', summary: 'Done' }, HUMAN_ID); return time(); };
  return { ...h, id, nine, time, done };
}

test('a monthly series keeps its day through "Later"', () => {
  const h = monthEnd();
  h.clock.set(h.nine('2027-01-31'));
  h.tasks.snooze(h.id, h.nine('2027-02-02'));
  assert.equal(h.done(), h.nine('2027-02-28'), 'snoozed before the first Done');
  h.clock.set(h.time());
  h.tasks.snooze(h.id, h.nine('2027-03-02'));
  assert.equal(h.done(), h.nine('2027-03-31'), 'snoozed after it');
});

test('a snoozed repeating timer posted again with a new time repeats at that time', () => {
  const h = setup();
  const zone = dayZone(h.services as unknown as RuntimeServices);
  const time = (date: string, hour: number) => wallTime(date, hour * 60, zone);
  const post = (at: string) => {
    const body = '```ui\n' + JSON.stringify({ type: 'timer', id: 'pills', label: 'Pills', at, repeat: 'daily' }) + '\n```';
    const message = h.chats.send({ conversationId: h.chat.id, body, authorId: 'ag_ava', authorKind: 'agent' });
    const blocks = uiBlocksOf(body);
    return h.tasks.ingestBlocks(message, blocks.map((entry) => entry.block), blocks.map((entry) => entry.index))[0];
  };
  const { id } = post('2027-01-10T09:00');
  h.clock.set(time('2027-01-10', 9));
  h.tasks.snooze(id, time('2027-01-10', 10));
  post('2027-01-10T18:00');
  h.clock.set(time('2027-01-10', 18));
  h.tasks.finish(id, { status: 'done', summary: 'Done' }, HUMAN_ID);
  assert.equal(h.tasks.get(id)!.at, time('2027-01-11', 18));
});
