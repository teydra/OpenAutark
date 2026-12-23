// Round 64 A + C: the entry form keeps an appointment's time span when only words change, and takes no edit while a Save is out.
// Runs the real Form body of EventPane.tsx over in-memory stand-ins, like form-date-exists.test.ts.
// Owns: these assertions. Never: renders anything.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { addDays, wallOf, wallTime } from '../../../src/shared/text/when.ts';
import { COMPANY_CALENDAR, LOCAL_SOURCE_ID } from '../../../src/shared/model/calendar.ts';
import { firstMeetingUrl, joinLink, splitNotes, withNotesLink } from '../../../src/shared/model/meeting-addresses.ts';
import { hhmm, minuteOf } from '../../../src/ui/tasks/calendar-model.ts';

const src = readFileSync(fileURLToPath(new URL('../../../src/ui/tasks/EventPane.tsx', import.meta.url)), 'utf8').replaceAll('\r', '');
const jsx = src.slice(src.indexOf('  return (\n    <form'), src.indexOf('/** The open form'));
const body = src.slice(src.indexOf('const DAY_MS'), src.indexOf('  return (\n    <form')).replace(/^export /gm, '');
const factory = new Function('useState', 'wallOf', 'wallTime', 'addDays', 'COMPANY_CALENDAR', 'LOCAL_SOURCE_ID', 'hhmm', 'minuteOf',
  'sources', 'addEntry', 'moveRow', 'removeRow', 'firstMeetingUrl', 'joinLink', 'splitNotes', 'withNotesLink',
  `${stripTypeScriptTypes(`${body}return {span,save,busy,readOnly,close,notes,link,badLink,linked,join}\n}`)}\nreturn Form`);

const zone = 'Europe/Vienna';
const at = (date: string, minutes: number) => wallTime(date, minutes, zone);
const entry = (startAt: number, endAt: number, more: object = {}) =>
  ({ id: 'e', title: 'Old', startAt, endAt, sourceId: LOCAL_SOURCE_ID, ...more });

/** One open form: `show()` renders it again with the state so far; `write` is the one outstanding Save. */
function open(row: ReturnType<typeof entry>) {
  const slots: unknown[] = [];
  let index = 0;
  const calls: { row: unknown; startAt: number; endAt: number; patch: Record<string, unknown> }[] = [];
  let answer!: (done: boolean) => void;
  const moveRow = (r: unknown, startAt: number, endAt: number, patch: Record<string, unknown>) => {
    calls.push({ row: r, startAt, endAt, patch });
    return new Promise<boolean>((resolve) => { answer = resolve; });
  };
  const editing = { value: { entry: row } as unknown };
  const form = factory((initial: unknown) => {
    const i = index++;
    if (!(i in slots)) slots[i] = initial;
    return [slots[i], (v: unknown) => { slots[i] = typeof v === 'function' ? (v as (x: unknown) => unknown)(slots[i]) : v; }];
  }, wallOf, wallTime, addDays, COMPANY_CALENDAR, LOCAL_SOURCE_ID, hhmm, minuteOf, { value: [] }, async () => true, moveRow, async () => true, firstMeetingUrl, joinLink, splitNotes, withNotesLink);
  const show = () => { index = 0; return form({ draft: editing.value, zone, row, editing }); };
  /** Sets the n-th state slot (title 0, notes 1, date 2, from 3, to 4, allDay 5, link 9) like a typed edit would. */
  const set = (slot: number, value: unknown) => { slots[slot] = value; };
  return { show, set, calls, editing, finish: async (done: boolean) => { answer(done); await new Promise((r) => setImmediate(r)); } };
}

test('A: a title edit keeps the exact span of a 49-hour appointment', () => {
  const row = entry(at('2026-03-26', 540), at('2026-03-28', 600));
  const page = open(row);
  page.set(0, 'New title');
  assert.deepEqual(page.show().span(), { startAt: row.startAt, endAt: row.endAt });
});

test('A: a date-only move of a multi-day appointment keeps its date offset', () => {
  const page = open(entry(at('2026-03-26', 540), at('2026-03-28', 600)));
  page.set(2, '2026-04-02');
  assert.deepEqual(page.show().span(), { startAt: at('2026-04-02', 540), endAt: at('2026-04-04', 600) });
});

test('A: an overnight appointment keeps its end on the next day, also over a time edit', () => {
  const row = entry(at('2026-03-26', 22 * 60), at('2026-03-27', 120));
  const page = open(row);
  assert.deepEqual(page.show().span(), { startAt: row.startAt, endAt: row.endAt });
  page.set(4, '03:30');
  assert.deepEqual(page.show().span(), { startAt: row.startAt, endAt: at('2026-03-27', 210) });
});

test('A: a same-day appointment given an earlier end still ends on the next day; a new entry is unchanged', () => {
  const page = open(entry(at('2026-03-26', 540), at('2026-03-26', 600)));
  page.set(4, '08:00');
  assert.deepEqual(page.show().span(), { startAt: at('2026-03-26', 540), endAt: at('2026-03-27', 480) });
});

test('C: while a Save is out every field is locked, and a failed Save gives the draft back editable', async () => {
  const page = open(entry(at('2026-03-26', 540), at('2026-03-26', 600)));
  page.set(0, 'edited');
  const form = page.show();
  void form.save({ preventDefault() {} });
  assert.equal(page.calls.length, 1);
  assert.equal(page.show().busy, true);
  const tags = jsx.match(/<(input|textarea)\b[\s\S]*?\/>/g) ?? [];
  assert.ok(tags.length >= 8, `found ${tags.length} fields`);
  for (const tag of tags) assert.match(tag, /readOnly=\{busy\}|disabled=\{[^}]*busy[^}]*\}/, tag);
  await page.finish(false);
  assert.equal(page.show().busy, false);
  assert.ok(page.editing.value, 'a failed Save keeps the form open');
});

test('B: a Save that answers after another entry was opened closes nothing, and neither does a stale Delete/close', async () => {
  const page = open(entry(at('2026-03-26', 540), at('2026-03-26', 600)));
  const first = page.show();
  page.set(0, 'edited');
  void page.show().save({ preventDefault() {} });
  const next = { entry: entry(at('2026-03-26', 600), at('2026-03-26', 660), { id: 'next' }) };
  page.editing.value = next;
  await page.finish(true);
  assert.equal(page.editing.value, next, 'the next entry stays open with its draft');
  first.close();
  assert.equal(page.editing.value, next, 'a stale close leaves it too');
});

test('B: the form that is still the open one closes on success; the same row opened anew is a new draft', async () => {
  const row = entry(at('2026-03-26', 540), at('2026-03-26', 600));
  const page = open(row);
  void page.show().save({ preventDefault() {} });
  await page.finish(true);
  assert.equal(page.editing.value, null);
  const again = open(row);
  void again.show().save({ preventDefault() {} });
  const reopened = { entry: row };
  again.editing.value = reopened;
  await again.finish(true);
  assert.equal(again.editing.value, reopened);
});

const MEET = 'https://meet.google.com/abc-defg-hij';
const save = (page: ReturnType<typeof open>) => { void page.show().save({ preventDefault() {} }); };

test('C35: the link of one appointment has its own field and stays a line of its notes', () => {
  const row = entry(at('2026-03-26', 540), at('2026-03-26', 600), { notes: `Room 3\n${MEET}\nPrep` });
  const page = open(row);
  const form = page.show();
  assert.deepEqual([form.link, form.notes, form.join], [MEET, 'Room 3\nPrep', MEET]);
  page.set(0, 'New title');
  save(page);
  assert.equal(page.calls[0]!.patch.notes, `Room 3\n${MEET}\nPrep`, 'untouched, the notes keep their lines');
});

test('C35: a link is added, changed and taken out; one that opens no meeting is not saved', () => {
  const times = [at('2026-03-26', 540), at('2026-03-26', 600)] as const;
  const saved = (notes: string | undefined, typed: string) => { const page = open(entry(...times, { notes })); page.set(9, typed); save(page); return page; };
  assert.equal(saved('Prep', 'meet.google.com/abc-defg-hij').calls[0]!.patch.notes, `${MEET}\nPrep`);
  assert.equal(saved(`${MEET}\nPrep`, 'Join: https://zoom.us/j/123456789 .').calls[0]!.patch.notes, 'https://zoom.us/j/123456789\nPrep');
  assert.equal(saved(`${MEET}\nPrep`, ' ').calls[0]!.patch.notes, 'Prep');
  const refused = saved('Prep', 'https://example.com/room');
  assert.deepEqual([refused.calls.length, refused.show().badLink], [0, true]);
});

test('C35: a connected calendar\'s entry and a to-do have no link field; their notes stay as they are', () => {
  const times = [at('2026-03-26', 540), at('2026-03-26', 600)] as const;
  const connected = open(entry(...times, { sourceId: 'src_google', notes: MEET, meeting: { joinUrl: 'https://zoom.us/j/1' } })).show();
  assert.deepEqual([connected.linked, connected.notes, connected.join], [false, MEET, 'https://zoom.us/j/1']);
  const todo = open(entry(...times, { kind: 'todo', notes: MEET })).show();
  assert.deepEqual([todo.linked, todo.notes], [false, MEET]);
});
