// State without quirks (rebuild tasks P8, 30.11.2026): paused is a kind of wait (`waitingOn.on 'paused'`, who stopped it) –
// the person's Stop writes it, a row an older PC sends in the old words ("Paused by you" on a wait on the person) reads the
// same, and either form resumes the same way; one repeat form – a person's to-do repeats by a ScheduleSpec: Repeat › Daily ·
// Weekdays · Weekly and an agent's timer block write one at the to-do's time in the person's zone, the same spec
// tasks.remind's words give, its Done moves to the spec's next time, and an older row's word still repeats and is stored
// as its spec at its next Done.
// Owns: these assertions only. Never: real timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isPaused, presetOf } from '../../../src/shared/model/tasks.ts';
import { addDays, wallOf, wallTime, weekdayOf } from '../../../src/shared/text/when.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import { specFromWhen } from '../../../src/runtime/schedules/when.ts';
import { waitIn } from '../../../src/runtime/tasks/transitions.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { waitingLine } from '../../../src/ui/tasks/waiting.ts';
import { agent, harness } from '../chat/harness.ts';

const M = 60_000;
const H = 60 * M;

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const zone = dayZone({}); // the harness has no settings: the process zone, as the runtime reads it
  return { ...h, zone };
}

test('the person\'s Stop is a wait on \'paused\' with who stopped it; resuming ends it; it is no wait on the person', () => {
  const h = setup();
  const work = h.tasks.create({ title: 'Cut the video', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
  const paused = h.tasks.pause(work.id, HUMAN_ID);
  assert.equal(paused.status, 'waiting');
  assert.deepEqual({ ...paused.waitingOn, since: 0 }, { on: 'paused', who: HUMAN_ID, why: 'Paused', since: 0 });
  assert.ok(isPaused(paused));
  assert.equal(waitIn(h.tasks, work.id, 'ag_ava'), undefined, 'a pause is no wait on the person');
  assert.match(waitingLine(paused, (id) => id, h.clock.now()) ?? '', /^Paused by you since /);
  const open = h.tasks.update(work.id, { status: 'open' }, HUMAN_ID);
  assert.deepEqual([open.status, open.waitingOn, isPaused(open)], ['open', undefined, false]);
});

test('a pause in the old words (a row an older PC sends) reads as paused and resumes the same way – by Resume or by the person\'s line in its room', () => {
  const h = setup();
  const oldForm = (title: string) => {
    const task = h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
    h.db.run('UPDATE tasks SET status = ?, waiting_on = ? WHERE id = ?', ['waiting', JSON.stringify({ on: 'who', who: HUMAN_ID, why: 'Paused by you', since: h.clock.now() }), task.id]);
    return h.tasks.get(task.id)!;
  };
  const first = oldForm('Book the hall');
  assert.ok(isPaused(first));
  assert.equal(h.tasks.pause(first.id, HUMAN_ID).waitingOn?.on, 'who', 'already paused: nothing changes');
  assert.equal(h.tasks.resume(first.id, HUMAN_ID).status, 'open');
  const second = oldForm('Order the chairs');
  const room = threadOf(h.services as RuntimeServices, second.id).id;
  h.chats.send({ conversationId: room, authorId: HUMAN_ID, body: 'Go on, please.' });
  assert.equal(h.tasks.get(second.id)!.status, 'open', 'the person\'s line in its room ends the pause');
  assert.equal(isPaused({ status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'Which logo?', since: 0 } }), false, 'a real wait on the person is no pause');
});

test('Repeat › Daily · Weekdays · Weekly writes one ScheduleSpec at the to-do\'s time – the same tasks.remind\'s words give – and the menu reads it back', () => {
  const h = setup();
  const day = addDays(wallOf(h.clock.now(), h.zone).date, 1);
  const nine = wallTime(day, 9 * 60, h.zone);
  const make = (title: string) => h.tasks.create({ title, assigneeKind: 'human', createdBy: HUMAN_ID, at: nine });
  const daily = h.tasks.changeWidget(make('Pills').id, 'timer', 'daily');
  const weekdays = h.tasks.changeWidget(make('Stand-up').id, 'timer', 'weekdays');
  const weekly = h.tasks.changeWidget(make('Plants').id, 'timer', 'weekly');
  const words = (repeat: Record<string, unknown>) => specFromWhen({ repeat }, h.clock.now(), h.zone);
  assert.deepEqual(daily.widget?.repeat, words({ times: ['09:00'] }));
  assert.deepEqual(weekdays.widget?.repeat, words({ times: ['09:00'], days: ['mon', 'tue', 'wed', 'thu', 'fri'] }));
  assert.deepEqual(weekly.widget?.repeat, words({ times: ['09:00'], days: [['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][weekdayOf(day)]] }));
  assert.deepEqual([daily, weekdays, weekly].map((task) => presetOf(task.widget?.repeat)), ['daily', 'weekdays', 'weekly']);
  assert.deepEqual([daily.at, weekdays.at, weekly.at], [nine, nine, nine], 'its time stays');
  assert.equal(presetOf(words({ times: ['09:00', '18:00'] }) as never), undefined, 'any other rule is no preset');
});

test('a repeating to-do\'s Done moves to its spec\'s next time – weekdays skip the weekend; an older row\'s word still repeats and is stored as its spec', () => {
  const h = setup();
  let friday = wallOf(h.clock.now(), h.zone).date;
  while (weekdayOf(friday) !== 5) friday = addDays(friday, 1);
  const at = wallTime(addDays(friday, 7), 9 * 60, h.zone);
  const todo = h.tasks.changeWidget(h.tasks.create({ title: 'Stand-up', assigneeKind: 'human', createdBy: HUMAN_ID, at }).id, 'timer', 'weekdays');
  h.clock.set(at + M);
  const done = h.tasks.answer({ taskId: todo.id, answer: { event: 'done' }, by: HUMAN_ID })!;
  assert.deepEqual([done.status, done.at], ['open', wallTime(addDays(friday, 10), 9 * 60, h.zone)], 'Friday → Monday 09:00');
  const old = h.tasks.create({ title: 'Pills', assigneeKind: 'human', createdBy: HUMAN_ID, at: at + H });
  h.db.run('UPDATE tasks SET widget = ? WHERE id = ?', [JSON.stringify({ type: 'timer', label: 'Pills', at: new Date(at + H).toISOString(), repeat: 'daily' }), old.id]);
  assert.equal(presetOf(h.tasks.get(old.id)!.widget?.repeat), 'daily', 'the word reads as its preset');
  h.clock.set(at + H + M);
  const next = h.tasks.answer({ taskId: old.id, answer: { event: 'done' }, by: HUMAN_ID })!;
  assert.equal(next.at, wallTime(addDays(friday, 8), 10 * 60, h.zone), 'it still repeats: the next day at its time');
  assert.deepEqual(next.widget?.repeat, specFromWhen({ repeat: { times: ['10:00'] } }, h.clock.now(), h.zone), 'stored as its spec now');
  const stopped = h.tasks.stopRepeating(next.id, HUMAN_ID);
  assert.deepEqual([stopped.status, (stopped.widget as { repeat?: unknown }).repeat], ['done', undefined]);
});

test('an agent\'s timer block with a repeat word is stored as its spec', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const day = addDays(wallOf(h.clock.now(), h.zone).date, 1);
  const body = '```ui\n' + JSON.stringify({ type: 'timer', label: 'Pills', at: `${day}T08:30`, repeat: 'daily' }) + '\n```';
  const message = h.chats.send({ conversationId: chat.id, body, authorId: 'ag_ava', authorKind: 'agent' });
  const [todo] = h.tasks.ingestBlocks(message, [JSON.parse(body.split('\n')[1])]);
  assert.equal(todo.at, wallTime(day, 8 * 60 + 30, h.zone));
  assert.deepEqual(todo.widget?.repeat, specFromWhen({ repeat: { times: ['08:30'] } }, h.clock.now(), h.zone));
});
