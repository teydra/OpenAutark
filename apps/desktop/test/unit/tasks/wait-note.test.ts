// One home for a waiting task's next look (12.12.2026, Rebuild C step 1; runtime/tasks/wait-note.ts): an agent's note once
// on its own waiting task is held by the wait – one wake with its words, never also a schedule; a note set before the task
// waited moves in; a wait that ends or changes before the note's time hands it back; nextWake and "## My calendar" read it.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { center, company } from '../task-center/fixture.ts';
import { TaskWatcher, nextWake } from '../../../src/runtime/tasks/watch.ts';
import { calendarSection } from '../../../src/runtime/context/calendar.ts';

const H = 3_600_000;

function setup() {
  const h = center();
  company(h);
  let now = h.s.clock.now();
  h.s.clock.now = () => now;
  const add = async (args: Record<string, unknown> = {}) => String((await h.call('ag_tom', 'tasks.add', { title: 'Publish the build', ...args })).data?.taskId);
  const waiting = () => add({ waiting: 'The store review' });
  const note = async (id: string, at: string, text: string) => {
    const out = await h.call('ag_tom', 'tasks.remind', { about: id, at, text });
    assert.equal(out.error, false, out.text);
    return out.data!;
  };
  const wait = (id: string) => h.tasks.get(id)!.waitingOn;
  const notes = () => h.scheduler.list({ ownerId: 'ag_tom' }).filter((schedule) => schedule.active);
  return { ...h, add, waiting, note, wait, notes, now: () => now, advance: (at: number) => { now = at; }, watcher: () => new TaskWatcher(h.s) };
}

test('a note once on my waiting task is the next look of that wait: one wake with its words, no schedule', async () => {
  const h = setup();
  const id = await h.waiting();
  const out = await h.note(id, '+2h', 'Ask the store again');
  const at = h.now() + 2 * H;
  assert.equal(out.noteId, id);
  assert.equal(h.notes().length, 0);
  assert.equal(h.wait(id)?.until, at);
  assert.equal(h.wait(id)?.note, 'Ask the store again');
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at, note: 'Ask the store again', taskId: id });
  assert.match(calendarSection(h.s, 'ag_tom', 'UTC'), /Ask the store again/);
  assert.match((await h.call('ag_tom', 'tasks.remind', { list: true })).text, new RegExp(`${id} .*Ask the store again`));
  const again = await h.note(id, '+4h', 'Ask by mail');
  assert.equal(again.replaced, 'Ask the store again');
  h.db.run('DELETE FROM wakes');
  h.advance(h.now() + 4 * H - 1);
  h.watcher().recover();
  assert.equal(h.wakeRows().length, 0, 'not before its time');
  h.advance(h.now() + 1);
  h.watcher().recover();
  const woken = h.wakeRows();
  assert.equal(woken.length, 1);
  assert.match(String(woken[0]!.note), /My note on .*Ask by mail/s);
  assert.equal(nextWake(h.s, 'ag_tom'), undefined, 'delivered: nothing ahead');
});

test('a note set before the task waits moves in; a reworded wait keeps it; an early end hands it back', async () => {
  const h = setup();
  const id = await h.add();
  await h.note(id, '+3h', 'Look at the build');
  const at = h.now() + 3 * H;
  assert.equal(h.notes().length, 1, 'an open task: an ordinary note');
  await h.call('ag_tom', 'tasks.update', { id, waiting: 'The store review' });
  assert.equal(h.notes().length, 0);
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [at, 'Look at the build']);
  await h.call('ag_tom', 'tasks.update', { id, waiting: 'The second store review' });
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [at, 'Look at the build']);
  await h.call('ag_tom', 'tasks.update', { id, status: 'open' });
  assert.deepEqual(h.notes().map((s) => [s.taskId, s.nextAt, s.payload.note]), [[id, at, 'Look at the build']]);
});

test('cancel drops the look, and a finished task keeps none', async () => {
  const h = setup();
  const dropped = await h.waiting();
  await h.note(dropped, '+1h', 'Check the mail');
  const out = await h.call('ag_tom', 'tasks.remind', { cancel: dropped });
  assert.equal(out.error, false, out.text);
  assert.equal(h.wait(dropped)?.note, undefined);
  assert.equal(h.notes().length, 0);
  const done = await h.add({ title: 'Send the invoice', waiting: 'The order number' });
  await h.note(done, '+1h', 'Ask for the number');
  h.tasks.finish(done, { status: 'done', summary: 'Sent' }, 'ag_tom');
  assert.equal(h.notes().length, 0);
  assert.equal(nextWake(h.s, 'ag_tom'), undefined);
});

test('nextWake gives the earlier of a waiting task\'s look and a reminder without a task', async () => {
  const h = setup();
  const id = await h.waiting();
  await h.note(id, '+4h', 'Ask the store again');
  const reminder = (hours: number) => h.scheduler.create({ ownerId: 'ag_tom', kind: 'reminder', title: `Water in ${hours} h`, spec: { at: h.now() + hours * H }, payload: { note: 'Water the plant' } });
  reminder(6);
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at: h.now() + 4 * H, note: 'Ask the store again', taskId: id });
  const sooner = reminder(1);
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at: h.now() + H, note: 'Water in 1 h', scheduleId: sooner.id });
});

test('a note saved beside a waiting task moves into it at the watcher start', async () => {
  const h = setup();
  const id = await h.waiting();
  const at = h.now() + 2 * H;
  h.scheduler.create({ ownerId: 'ag_tom', taskId: id, kind: 'reminder', title: 'Old note', spec: { at }, payload: { note: 'Old note' } });
  h.watcher().recover();
  assert.equal(h.notes().length, 0);
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [at, 'Old note']);
});
