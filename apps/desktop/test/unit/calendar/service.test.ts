// B-041 track A1 / Quests round 20.11.2026: the CalendarService – the window: appointments, the to-dos with a time read
// from their tasks (the person's, a done one at the time it was done) with those tasks, the company calendar's
// entries beside the person's own, the profile zone and sources not synced for a day; slot
// clicks (calendar.add: a to-do is the person's line at that time – day/intake.ts –, an event a row with its title,
// 'auto' reads nothing from the text, a resend answers the first result); moves (an event rev-checked and pinned, a
// to-do row moves the to-do's time), removal (an event goes, a to-do only loses its time), busy spans – every change,
// a to-do's time too, sent as calendar.upserted / calendar.removed and handed to the sources' mirror hook.
// Owns: checks of runtime/calendar/{service,add}.ts only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { COMPANY_CALENDAR } from '../../../src/shared/model/calendar.ts';
import { wallTime } from '../../../src/shared/text/when.ts';
import { ANNA, at, MIN, TZ, world } from './fixture.ts';

const code = (run: () => unknown) => { try { run(); return 'ok'; } catch (error) { return (error as { code?: string }).code ?? String(error); } };

test('list: appointments, the to-dos with a time and their tasks, the zone and stale sources – nothing of the agents\' work', () => {
  const w = world({ now: '06:00' });
  w.row({ id: 'cev_meeting', title: 'Meeting', startAt: at('10:00'), endAt: at('11:00') });
  const taxes = w.todo('Steuern', { at: at('12:00'), minutes: 45 });
  w.todo('Irgendwann'); // no time: not on the calendar
  w.tasks.create({ title: 'Draft', assigneeKind: 'agent', assigneeId: 'ag_mara', createdBy: 'ag_mara', at: at('16:00') });
  w.source('cal_old', { syncedAt: w.clock.now() - 30 * 60 * MIN });
  const list = w.calendar.list(HUMAN_ID, at('00:00'), at('00:00', '2026-10-30'));
  assert.deepEqual(list.events.map((row) => [row.id, row.kind, row.ownerId, row.startAt, row.endAt]), [
    ['cev_meeting', 'event', HUMAN_ID, at('10:00'), at('11:00')], [taxes.id, 'todo', HUMAN_ID, at('12:00'), at('12:45')],
  ]);
  assert.equal(list.events[1].title, undefined, 'a to-do row carries no text');
  assert.deepEqual(list.tasks.map((task) => task.id), [taxes.id], 'the tasks the rows show');
  assert.equal(list.tz, TZ);
  assert.deepEqual(list.staleSources, ['cal_old']);
  assert.equal(w.db.get<{ n: number }>('SELECT count(*) AS n FROM calendar_events')?.n, 1, 'to-dos are never stored');
});

test('private per person, plus one company calendar: everybody reads and changes the company\'s, nobody another\'s', () => {
  const w = world({ now: '08:00' });
  const mine = w.calendar.create({ ownerId: HUMAN_ID, title: 'Dentist', startAt: at('10:00'), endAt: at('11:00') }, HUMAN_ID);
  const hers = w.calendar.create({ ownerId: ANNA, title: 'Doctor', startAt: at('10:00'), endAt: at('11:00') }, ANNA);
  const all = w.calendar.create({ ownerId: COMPANY_CALENDAR, title: 'Fair', startAt: at('12:00'), endAt: at('13:00') }, ANNA);
  const ids = (owner: string) => w.calendar.list(owner, at('00:00'), at('23:59')).events.map((row) => row.id).sort();
  assert.deepEqual(ids(HUMAN_ID), [mine.id, all.id].sort());
  assert.deepEqual(ids(ANNA), [hers.id, all.id].sort());
  assert.equal(code(() => w.calendar.move(hers.id, at('14:00'), at('15:00'), hers.rev, HUMAN_ID)), 'not_found');
  assert.equal(code(() => w.calendar.remove(hers.id, HUMAN_ID)), 'not_found');
  assert.equal(w.calendar.move(all.id, at('14:00'), at('15:00'), all.rev, HUMAN_ID, { title: 'Trade fair' }).title, 'Trade fair');
  w.calendar.remove(all.id, ANNA);
  assert.deepEqual(ids(HUMAN_ID), [mine.id]);
});

test('a done to-do stays on the calendar at the time it was done (the logbook); a dropped one goes', () => {
  const w = world({ now: '09:00' });
  const call = w.todo('Bank anrufen', { at: at('14:00') });
  const skip = w.todo('Skip', { at: at('15:00') });
  w.clock.set(at('09:30'));
  w.tasks.finish(call.id, { status: 'done', summary: 'Done' }, HUMAN_ID);
  w.tasks.finish(skip.id, { status: 'dropped', summary: 'Not needed' }, HUMAN_ID);
  const rows = w.calendar.list(HUMAN_ID, at('00:00'), at('23:59')).events;
  assert.deepEqual(rows.map((row) => [row.id, row.state, row.startAt]), [[call.id, 'done', at('09:30')]]);
  assert.deepEqual(w.removedEvents().at(-1), { id: skip.id, ownerId: HUMAN_ID, taskId: skip.id }, 'the dropped one\'s row is sent as removed');
});

test("a slot click with a to-do: the person's line at that time – their own to-do with the range's minutes, nobody woken", async () => {
  const w = world({ now: '08:00' });
  const { event, task } = await w.calendar.add({ text: 'Steuern', startAt: at('10:00'), endAt: at('10:45') }, HUMAN_ID);
  assert.ok(task);
  assert.deepEqual([task.title, task.assigneeKind, task.createdBy, task.conversationId, task.at, task.minutes], ['Steuern', 'human', HUMAN_ID, undefined, at('10:00'), 45], 'chat-free (B-054)');
  assert.deepEqual([event.kind, event.id, event.taskId, event.title, event.setBy, event.startAt, event.endAt, event.ownerId], ['todo', task.id, task.id, undefined, 'person', at('10:00'), at('10:45'), HUMAN_ID]);
  assert.equal(w.wakes.list('ag_mara').length, 0, 'a line that stays theirs wakes nobody (tasks/quick.ts, the one intake)');
  assert.ok(w.changes.some((change) => 'id' in change && change.id === task.id), 'the mirror hears the to-do\'s row');
  const plain = await w.calendar.add({ text: 'Küche aufräumen 45 min', startAt: at('13:00') }, HUMAN_ID);
  assert.deepEqual([plain.task?.minutes, plain.event.endAt], [undefined, at('13:30')], 'no guessing from words: the default length');
  const only = world({ now: '08:00', day: { aiHelps: false } });
  assert.equal((await only.calendar.add({ text: 'Steuern', startAt: at('10:00') }, HUMAN_ID)).task?.private, true, '"Only me" makes it private');
  const first = await w.calendar.add({ text: 'Bad', startAt: at('16:00'), clientId: 'c1' }, HUMAN_ID);
  assert.equal((await w.calendar.add({ text: 'Bad', startAt: at('16:00'), clientId: 'c1' }, HUMAN_ID)).task?.id, first.task?.id, 'a resend answers the first');
});

test("a slot click with kind 'event': an event with its title; 'auto' is a to-do; the click decides the time", async () => {
  const w = world({ now: '08:00' });
  const dentist = await w.calendar.add({ text: 'Zahnarzt', startAt: at('10:00'), kind: 'event' }, HUMAN_ID);
  assert.equal(dentist.task, undefined);
  assert.deepEqual([dentist.event.kind, dentist.event.title, dentist.event.setBy, dentist.event.endAt], ['event', 'Zahnarzt', 'person', at('11:00')], 'an hour by default');
  assert.equal((await w.calendar.add({ text: 'Meeting mit Anna', startAt: at('14:00'), kind: 'auto' }, HUMAN_ID)).event.kind, 'todo', 'no guessing from words');
  const notes = await w.calendar.add({ text: 'Notar\nUnterlagen mitnehmen', startAt: at('17:00'), kind: 'event' }, HUMAN_ID);
  assert.deepEqual([notes.event.title, notes.event.notes], ['Notar', 'Unterlagen mitnehmen']);
  const resent = await w.calendar.add({ text: 'Zahnarzt', startAt: at('18:00'), clientId: 'e1', kind: 'event' }, HUMAN_ID);
  assert.equal((await w.calendar.add({ text: 'Zahnarzt', startAt: at('18:00'), clientId: 'e1', kind: 'event' }, HUMAN_ID)).event.id, resent.event.id);
  await assert.rejects(w.calendar.add({ text: '   ', startAt: at('18:00') }, HUMAN_ID), { code: 'bad_request' });
  const all = await w.calendar.add({ text: 'Messe', startAt: at('20:00'), company: true }, HUMAN_ID);
  assert.deepEqual([all.task, all.event.kind, all.event.ownerId], [undefined, 'event', 'company'], 'a company entry is an event, never one person\'s to-do');
});

test('a slot click keeps an appointment title up to the edit limit; a longer first line is cut and kept whole in the notes', async () => {
  const w = world({ now: '08:00' });
  const title = `${'X'.repeat(120)} FINAL`;
  const kept = await w.calendar.add({ text: `${title}\nBring the file`, startAt: at('10:00'), kind: 'event' }, HUMAN_ID);
  assert.deepEqual([kept.event.title, kept.event.notes], [title, 'Bring the file'], 'a title that fits the edit limit stays whole');
  const long = `${'Y'.repeat(250)} END`;
  const cut = await w.calendar.add({ text: long, startAt: at('11:00'), kind: 'event' }, HUMAN_ID);
  assert.deepEqual([cut.event.title?.length, cut.event.notes], [200, long], 'the overflow is not lost: the whole line is in the notes');
});

test('a new all-day to-do comes back all day in the profile zone, even when the process zone differs', async () => {
  const w = world({ now: '08:00' });
  const zone = 'Pacific/Auckland'; // far from any machine's own zone
  w.settings.profile.timezone = zone;
  const midnight = wallTime('2026-10-27', 0, zone);
  const { event, task } = await w.calendar.add({ text: 'All day', startAt: midnight, allDay: true }, HUMAN_ID);
  assert.equal(event.allDay, true, 'the answer is all day like the listing');
  assert.equal(event.endAt, wallTime('2026-10-28', 0, zone), 'it spans the profile-zone day');
  assert.equal(w.calendar.list(HUMAN_ID, midnight, midnight + 3_600_000).events.find((row) => row.id === task?.id)?.allDay, true);
  const timed = await w.calendar.add({ text: 'Midnight call', startAt: midnight, endAt: midnight + 30 * MIN }, HUMAN_ID);
  assert.equal(timed.event.allDay, undefined, 'a timed midnight to-do stays timed');
});

test("an agent's event is refused over an appointment or a to-do the person placed; agents give to-dos through their task tools", async () => {
  const w = world({ now: '08:00' });
  w.row({ title: 'Meeting', startAt: at('10:00'), endAt: at('11:00') });
  w.todo('Buch', { at: at('12:00'), minutes: 60 });
  w.tasks.create({ title: 'Wäsche', assigneeKind: 'human', createdBy: 'ag_mara', at: at('14:00') });
  await assert.rejects(w.calendar.add({ text: 'Dentist', startAt: at('10:30'), endAt: at('11:30'), kind: 'event' }, 'ag_mara'), { code: 'conflict' });
  await assert.rejects(w.calendar.add({ text: 'Dentist', startAt: at('12:30'), kind: 'event' }, 'ag_mara'), { code: 'conflict' });
  const ok = await w.calendar.add({ text: 'Dentist', startAt: at('14:00'), endAt: at('15:00'), kind: 'event' }, 'ag_mara');
  assert.deepEqual([ok.event.setBy, ok.event.createdBy], ['agent', 'ag_mara'], 'an agent\'s to-do yields');
  await assert.rejects(w.calendar.add({ text: 'Kitchen', startAt: at('16:00'), kind: 'todo' }, 'ag_mara'), { code: 'bad_request' });
});

test('move and remove: an event rev-checked and pinned; a to-do row moves or clears the to-do\'s time; read-only rows refused', () => {
  const w = world({ now: '08:00' });
  const event = w.row({ title: 'Call', setBy: 'agent', startAt: at('10:00'), endAt: at('10:30') });
  assert.equal(code(() => w.calendar.move(event.id, at('11:00'), at('11:30'), event.rev + 1, HUMAN_ID)), 'conflict');
  const moved = w.calendar.move(event.id, at('11:00'), at('11:30'), event.rev, HUMAN_ID);
  assert.deepEqual([moved.startAt, moved.endAt, moved.setBy, moved.rev], [at('11:00'), at('11:30'), 'person', event.rev + 1]);
  assert.equal(code(() => w.calendar.move(event.id, at('12:00'), at('11:00'), moved.rev, HUMAN_ID)), 'bad_request');
  const task = w.todo('Steuern', { at: at('13:00') });
  const row = w.calendar.repo.get(task.id)!;
  const shifted = w.calendar.move(task.id, at('15:00'), at('16:30'), row.rev, HUMAN_ID);
  assert.deepEqual([shifted.startAt, shifted.endAt], [at('15:00'), at('16:30')]);
  assert.deepEqual([w.tasks.get(task.id)!.at, w.tasks.get(task.id)!.minutes], [at('15:00'), 90], 'the to-do got the time');
  w.calendar.remove(task.id, HUMAN_ID);
  assert.deepEqual([w.tasks.get(task.id)!.status, w.tasks.get(task.id)!.at], ['open', undefined], 'the to-do stays, without its time');
  assert.deepEqual(w.removedEvents().at(-1), { id: task.id, ownerId: HUMAN_ID, taskId: task.id });
  assert.equal(code(() => w.calendar.remove(task.id, HUMAN_ID)), 'not_found');
  w.source('cal_1');
  const mirrored = w.row({ title: 'Team sync', sourceId: 'cal_1', externalId: 'uid-1', readOnly: true, setBy: 'sync', startAt: at('15:00'), endAt: at('16:00') });
  assert.equal(code(() => w.calendar.move(mirrored.id, at('16:00'), at('17:00'), 0, HUMAN_ID)), 'bad_request');
  assert.equal(code(() => w.calendar.remove(mirrored.id, HUMAN_ID)), 'bad_request');
  assert.equal(code(() => w.calendar.move('cev_none', at('16:00'), at('17:00'), 0, HUMAN_ID)), 'not_found');
  w.calendar.remove(event.id, HUMAN_ID);
  assert.equal(w.calendar.repo.get(event.id), undefined);
  assert.deepEqual(w.removedEvents().at(-1), { id: event.id, ownerId: HUMAN_ID });
});

test('busy: timed appointments and open to-dos with a time – not all-day rows, not done to-dos', () => {
  const w = world({ now: '08:00' });
  w.row({ title: 'Meeting', startAt: at('10:00'), endAt: at('11:00') });
  w.row({ title: 'Holiday', allDay: true, startAt: at('00:00'), endAt: at('00:00', '2026-10-28') });
  w.todo('Buch', { at: at('12:00'), minutes: 60 });
  const done = w.todo('Done early', { at: at('07:00') });
  w.tasks.finish(done.id, { status: 'done', summary: 'ok' }, HUMAN_ID);
  assert.deepEqual(w.calendar.busy(HUMAN_ID, at('00:00'), at('23:59')), [{ startAt: at('10:00'), endAt: at('11:00') }, { startAt: at('12:00'), endAt: at('13:00') }]);
});

test('moving a day-only to-do to another day keeps it all-day and not busy; a timed midnight to-do keeps its length and blocks time', () => {
  const w = world({ now: '08:00' });
  const day = w.todo('Call', { at: at('00:00', '2026-10-28') });
  const row = w.calendar.repo.get(day.id)!;
  const moved = w.calendar.move(day.id, at('00:00', '2026-10-29'), at('00:00', '2026-10-30'), row.rev, HUMAN_ID);
  assert.deepEqual([moved.allDay, w.tasks.get(day.id)!.minutes], [true, undefined]);
  assert.deepEqual(w.calendar.busy(HUMAN_ID, at('00:00', '2026-10-29'), at('23:59', '2026-10-29')), []);
  const timed = w.todo('Midnight', { at: at('00:00', '2026-10-28'), minutes: 30 });
  const next = w.calendar.move(timed.id, at('00:00', '2026-10-29'), at('00:30', '2026-10-29'), w.calendar.repo.get(timed.id)!.rev, HUMAN_ID);
  assert.deepEqual([next.allDay, w.tasks.get(timed.id)!.minutes], [undefined, 30]);
  assert.deepEqual(w.calendar.busy(HUMAN_ID, at('00:00', '2026-10-29'), at('23:59', '2026-10-29')), [{ startAt: at('00:00', '2026-10-29'), endAt: at('00:30', '2026-10-29') }]);
});

test('a day without a time is an all-day row of that day – the Google mirror writes it so – and blocks no hour; 00:00 with minutes is a time', () => {
  const w = world({ now: '08:00' });
  const day = w.todo('Steuerberater anrufen', { at: at('00:00', '2026-10-28') });
  const timed = w.todo('Mitternacht', { at: at('00:00', '2026-10-28'), minutes: 30 });
  const rows = w.calendar.list(HUMAN_ID, at('00:00', '2026-10-28'), at('00:00', '2026-10-29')).events;
  const row = rows.find((entry) => entry.id === day.id);
  assert.deepEqual([row?.allDay, row?.startAt, row?.endAt], [true, at('00:00', '2026-10-28'), at('00:00', '2026-10-29')]);
  assert.equal(w.calendar.repo.get(day.id)?.allDay, true, 'the row the mirror reads');
  assert.equal(rows.find((entry) => entry.id === timed.id)?.allDay, undefined);
  assert.deepEqual(w.calendar.busy(HUMAN_ID, at('00:00', '2026-10-28'), at('23:59', '2026-10-28')), [{ startAt: at('00:00', '2026-10-28'), endAt: at('00:30', '2026-10-28') }]);
});
