// State without quirks (rebuild tasks P8, 30.11.2026): paused is a kind of wait (`waitingOn.on 'paused'`, who stopped it) –
// the person's Stop writes it and resuming ends it; one repeat form – a task repeats by a word (ledger.repeat, the timer
// card shows the same), its Done moves to the next time, and a to-do an older build stored with its repeat in the widget
// only (a word or a rule) takes the word over at start and goes on repeating.
// Owns: these assertions only. Never: real timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { addDays, wallOf, wallTime, weekdayOf } from '../../../src/shared/text/when.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import { adoptSchedules } from '../../../src/runtime/tasks/old-schedules.ts';
import { waitIn } from '../../../src/runtime/tasks/transitions.ts';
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

test('a repeating to-do\'s Done moves to its next time – weekdays skip the weekend; an older row\'s rule is taken over and repeats', () => {
  const h = setup();
  let friday = wallOf(h.clock.now(), h.zone).date;
  while (weekdayOf(friday) !== 5) friday = addDays(friday, 1);
  const at = wallTime(addDays(friday, 7), 9 * 60, h.zone);
  const todo = h.tasks.create({ title: 'Stand-up', assigneeKind: 'human', createdBy: HUMAN_ID, at, widget: { type: 'timer', label: 'Stand-up', at: new Date(at).toISOString(), repeat: 'weekdays' } });
  h.clock.set(at + M);
  const done = h.tasks.answer({ taskId: todo.id, answer: { event: 'done' }, by: HUMAN_ID })!;
  assert.deepEqual([done.status, done.at], ['open', wallTime(addDays(friday, 10), 9 * 60, h.zone)], 'Friday → Monday 09:00');
  const old = h.tasks.create({ title: 'Pills', assigneeKind: 'human', createdBy: HUMAN_ID, at: at + H });
  h.db.run('UPDATE tasks SET widget = ? WHERE id = ?', [JSON.stringify({ type: 'timer', label: 'Pills', at: new Date(at + H).toISOString(), repeat: { times: ['10:00'] } }), old.id]);
  adoptSchedules(h.services as never);
  assert.equal(h.tasks.get(old.id)!.ledger.repeat, 'daily', 'the rule reads as its word');
  h.clock.set(at + H + M);
  const next = h.tasks.answer({ taskId: old.id, answer: { event: 'done' }, by: HUMAN_ID })!;
  assert.equal(next.at, wallTime(addDays(friday, 8), 10 * 60, h.zone), 'it still repeats: the next day at its time');
  const stopped = h.tasks.stopRepeating(next.id, HUMAN_ID);
  assert.deepEqual([stopped.status, (stopped.widget as { repeat?: unknown }).repeat], ['done', undefined]);
});

test('an older build\'s wait with a follow-up date gets that time on its task, once; one already followed up stays as it is', () => {
  const h = setup();
  const wait = (title: string, extra: Record<string, unknown>) => {
    const task = h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
    h.db.run("UPDATE tasks SET status = 'waiting', waiting_on = ? WHERE id = ?", [JSON.stringify({ on: 'outside', why: 'A reply', since: h.clock.now(), ...extra }), task.id]);
    return task.id;
  };
  const due = wait('Ask again', { until: h.clock.now() + H });
  const done = wait('Asked already', { until: h.clock.now() - H, followedUp: true });
  adoptSchedules(h.services as never);
  assert.equal(h.tasks.get(due)!.at, h.clock.now() + H);
  assert.equal(h.tasks.get(done)!.at, undefined);
  h.clock.advance(H);
  h.ring();
  assert.equal(h.tasks.get(due)!.status, 'open', 'its time came: it opens for its agent');
});

test('an agent\'s timer block with a repeat word makes its to-do repeat', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const day = addDays(wallOf(h.clock.now(), h.zone).date, 1);
  const body = '```ui\n' + JSON.stringify({ type: 'timer', label: 'Pills', at: `${day}T08:30`, repeat: 'daily' }) + '\n```';
  const message = h.chats.send({ conversationId: chat.id, body, authorId: 'ag_ava', authorKind: 'agent' });
  const [todo] = h.tasks.ingestBlocks(message, [JSON.parse(body.split('\n')[1])]);
  assert.equal(todo.at, wallTime(day, 8 * 60 + 30, h.zone));
  assert.deepEqual([todo.widget?.repeat, todo.ledger.repeat], ['daily', 'daily']);
});
