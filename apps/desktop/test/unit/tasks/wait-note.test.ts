// A waiting task's own next look (12.12.2026, Rebuild C step 1; runtime/tasks/wait-note.ts): a wait with no follow-up time of its
// own holds the owner's FIRST note once as that follow-up – one wake with its words. Everything else stays a note in `schedules`
// with its own id, time and words: a second note, a note beside a follow-up time (explicit or default), notes saved before the
// task waited or before this version. Nothing is merged, moved by a restart, or overwritten; a cancel takes back only what the
// note put there; a look goes back to a note when its wait ends or gets a time of its own. Fake clock throughout.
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
  /** Waiting on a colleague, no time of its own. */
  const bare = async () => {
    const id = await add();
    h.tasks.update(id, { status: 'waiting', waitingOn: { on: 'who', who: 'ag_lea', why: 'Lea\'s review', since: now } }, 'ag_tom');
    assert.equal(h.tasks.get(id)!.waitingOn?.until, undefined, 'a wait with no time of its own');
    return id;
  };
  /** Waiting on the store with an explicit follow-up time. */
  const timed = async (hours: number) => {
    const id = await add({ waiting: 'The store review', until: `+${hours}h` });
    assert.equal(h.tasks.get(id)!.waitingOn?.until, now + hours * H);
    return id;
  };
  const note = async (id: string, at: string, text: string) => {
    const out = await h.call('ag_tom', 'tasks.remind', { about: id, at, text });
    assert.equal(out.error, false, out.text);
    return out.data!;
  };
  const wait = (id: string) => h.tasks.get(id)!.waitingOn;
  const notes = () => h.scheduler.list({ ownerId: 'ag_tom' }).filter((schedule) => schedule.active);
  const shape = () => notes().map((schedule) => [schedule.id, schedule.taskId, schedule.nextAt, schedule.payload.note]).sort((a, b) => Number(a[2]) - Number(b[2]));
  return { ...h, add, bare, timed, note, wait, notes, shape, now: () => now, advance: (at: number) => { now = at; }, watcher: () => new TaskWatcher(h.s) };
}

test('my first note once on a wait with no time of its own is its next look: one wake with its words, no schedule', async () => {
  const h = setup();
  const id = await h.bare();
  const out = await h.note(id, '+2h', 'Ask Lea again');
  const at = h.now() + 2 * H;
  assert.equal(out.noteId, id);
  assert.equal(h.notes().length, 0);
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [at, 'Ask Lea again']);
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at, note: 'Ask Lea again', taskId: id });
  assert.match(calendarSection(h.s, 'ag_tom', 'UTC'), /Ask Lea again/);
  assert.match((await h.call('ag_tom', 'tasks.remind', { list: true })).text, new RegExp(`${id} .*Ask Lea again`));
  h.db.run('DELETE FROM wakes');
  h.advance(at - 1);
  h.watcher().recover(); // a restart: the watcher starts again from the stored row
  assert.equal(h.wakeRows().length, 0, 'not before its time');
  h.advance(at);
  h.watcher().recover();
  const woken = h.wakeRows();
  assert.equal(woken.length, 1);
  assert.match(String(woken[0]!.note), /My note on .*Ask Lea again/s);
  h.watcher().recover();
  assert.equal(h.wakeRows().length, 1, 'delivered once, not again after another restart');
  assert.equal(nextWake(h.s, 'ag_tom'), undefined, 'delivered: nothing ahead');
});

test('a second note on that wait is a note of its own: the look keeps its time and words, both are cancelled on their own', async () => {
  const h = setup();
  const id = await h.bare();
  await h.note(id, '+3h', 'Morning check');
  const evening = await h.note(id, '+9h', 'Evening check');
  assert.notEqual(evening.noteId, id, 'a schedule with its own id');
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [h.now() + 3 * H, 'Morning check']);
  assert.deepEqual(h.shape().map((row) => row.slice(1)), [[id, h.now() + 9 * H, 'Evening check']]);
  h.watcher().recover();
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [h.now() + 3 * H, 'Morning check'], 'a restart changes nothing');
  assert.equal(h.notes().length, 1);
  // each one is cancelled by its own id and takes nothing of the other with it
  assert.equal((await h.call('ag_tom', 'tasks.remind', { cancel: String(evening.noteId) })).error, false);
  assert.equal(h.notes().length, 0);
  assert.equal(h.wait(id)?.note, 'Morning check');
});

test('a note beside a follow-up time is a note of its own: the wait keeps its time, cancelling the note leaves it', async () => {
  const h = setup();
  const id = await h.timed(24);
  const sooner = await h.note(id, '+2h', 'Look at the store');
  assert.notEqual(sooner.noteId, id);
  assert.equal(h.wait(id)?.until, h.now() + 24 * H, 'the wait\'s own time is not moved');
  assert.equal(h.wait(id)?.note, undefined);
  const only = h.shape();
  assert.deepEqual(only.map((row) => [row[1], row[2], row[3]]), [[id, h.now() + 2 * H, 'Look at the store']]);
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at: h.now() + 2 * H, note: 'Look at the store', scheduleId: only[0]![0], taskId: id }, 'one reader, the earlier of the two');
  assert.equal((await h.call('ag_tom', 'tasks.remind', { cancel: String(sooner.noteId) })).error, false);
  assert.equal(h.notes().length, 0);
  assert.equal(h.wait(id)?.until, h.now() + 24 * H, 'the independent follow-up time survives the cancel');
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at: h.now() + 24 * H, note: 'Publish the build', taskId: id });
  // and it still follows up once, at its own time
  h.db.run('DELETE FROM wakes');
  h.advance(h.now() + 24 * H);
  h.watcher().recover();
  assert.equal(h.wakeRows().filter((w) => /Follow up on/.test(String(w.note))).length, 1, 'the follow-up is delivered at its own time');
});

test('cancelling a held look drops its time and words and leaves no wake; a delivered one cannot be cancelled again', async () => {
  const h = setup();
  const id = await h.bare();
  const at = h.now() + H;
  await h.note(id, '+1h', 'Check the mail');
  assert.equal((await h.call('ag_tom', 'tasks.remind', { cancel: id })).error, false);
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [undefined, undefined]);
  assert.equal(h.notes().length, 0);
  assert.equal(nextWake(h.s, 'ag_tom'), undefined);
  h.db.run('DELETE FROM wakes');
  h.advance(at + H);
  h.watcher().recover();
  assert.equal(h.wakeRows().length, 0, 'nothing left to fire');
  const after = await h.call('ag_tom', 'tasks.remind', { cancel: id });
  assert.equal(after.error, true, 'no look left to cancel; the task itself is not touched');
  assert.equal(h.tasks.get(id)?.status, 'waiting');
});

test('cancelling by the wait\'s own task id never erases a follow-up time that is not a look', async () => {
  const h = setup();
  const id = await h.timed(6);
  const out = await h.call('ag_tom', 'tasks.remind', { cancel: id });
  assert.equal(out.error, true);
  assert.equal(h.wait(id)?.until, h.now() + 6 * H);
});

test('notes saved before the task waits, or before this version, stay as they are: id, time, words – through a wait, a restart and its end', async () => {
  const h = setup();
  const id = await h.add();
  await h.note(id, '+3h', 'Morning check');
  await h.note(id, '+9h', 'Evening check');
  const before = h.shape();
  assert.equal(before.length, 2, 'an open task: ordinary notes');
  await h.call('ag_tom', 'tasks.update', { id, waiting: 'The store review', until: '+30h' });
  h.watcher().recover();
  h.watcher().recover();
  assert.deepEqual(h.shape(), before, 'the wait neither merged nor moved them');
  assert.equal(h.wait(id)?.until, h.now() + 30 * H);
  assert.equal(h.wait(id)?.note, undefined);
  const bareWait = await h.bare();
  h.scheduler.create({ ownerId: 'ag_tom', taskId: bareWait, kind: 'reminder', title: 'Old note', spec: { at: h.now() + 2 * H }, payload: { note: 'Old note' } });
  const old = h.shape().find((row) => row[1] === bareWait)!;
  h.watcher().recover();
  assert.deepEqual(h.shape().find((row) => row[1] === bareWait), old, 'a row from before one home stays a schedule with its id');
  assert.equal(h.wait(bareWait)?.note, undefined);
  // each is delivered from its own place, at its own time
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at: h.now() + 2 * H, note: 'Old note', scheduleId: old[0], taskId: bareWait });
});

test('a look goes back to a note when its wait ends or gets a time of its own; a reworded wait keeps it', async () => {
  const h = setup();
  const id = await h.bare();
  await h.note(id, '+3h', 'Look at the build');
  const at = h.now() + 3 * H;
  await h.call('ag_tom', 'tasks.update', { id, waiting: 'The second store review' });
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [at, 'Look at the build'], 'a reworded wait keeps its look');
  assert.equal(h.notes().length, 0);
  await h.call('ag_tom', 'tasks.update', { id, waiting: 'The second store review', until: '+20h' });
  assert.deepEqual([h.wait(id)?.until, h.wait(id)?.note], [h.now() + 20 * H, undefined], 'the new time is the wait\'s own');
  assert.deepEqual(h.shape().map((row) => row.slice(1)), [[id, at, 'Look at the build']], 'the look is a note again, same time and words');
  await h.call('ag_tom', 'tasks.update', { id, status: 'open' });
  assert.equal(h.notes().length, 1, 'a note on an open task stays');
  const ended = await h.bare();
  await h.note(ended, '+1h', 'Check the mail');
  await h.call('ag_tom', 'tasks.update', { id: ended, status: 'open' });
  assert.deepEqual(h.shape().filter((row) => row[1] === ended).map((row) => row.slice(1)), [[ended, h.now() + H, 'Check the mail']]);
});

test('the task and the note it hands back change together: a schedule that cannot be written leaves the wait as it was', async () => {
  const h = setup();
  const id = await h.bare();
  await h.note(id, '+3h', 'Look at the build');
  const rev = h.tasks.get(id)!.rev;
  const create = h.scheduler.create.bind(h.scheduler);
  h.scheduler.create = () => { throw new Error('disk full'); };
  await h.call('ag_tom', 'tasks.update', { id, status: 'open' }).catch(() => undefined);
  h.scheduler.create = create;
  assert.equal(h.tasks.get(id)!.status, 'waiting');
  assert.equal(h.tasks.get(id)!.rev, rev);
  assert.equal(h.wait(id)?.note, 'Look at the build');
});

test('a finished task keeps no look and no note on it', async () => {
  const h = setup();
  const done = await h.bare();
  await h.note(done, '+1h', 'Ask for the number');
  h.tasks.finish(done, { status: 'done', summary: 'Sent' }, 'ag_tom');
  assert.equal(h.notes().length, 0);
  assert.equal(nextWake(h.s, 'ag_tom'), undefined);
});

test('nextWake gives the earlier of a waiting task\'s look and a reminder without a task', async () => {
  const h = setup();
  const id = await h.bare();
  await h.note(id, '+4h', 'Ask Lea again');
  const reminder = (hours: number) => h.scheduler.create({ ownerId: 'ag_tom', kind: 'reminder', title: `Water in ${hours} h`, spec: { at: h.now() + hours * H }, payload: { note: 'Water the plant' } });
  reminder(6);
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at: h.now() + 4 * H, note: 'Ask Lea again', taskId: id });
  const sooner = reminder(1);
  assert.deepEqual(nextWake(h.s, 'ag_tom'), { at: h.now() + H, note: 'Water in 1 h', scheduleId: sooner.id });
});
