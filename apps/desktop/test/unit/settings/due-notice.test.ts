// Einfach-Runde 2 point 17 (30.11.2026; the owner 17.11.2026: three stacked "Due: …" cards that stay far too long): the
// runtime builds the one due notice per person (src/runtime/notify/due.ts) – one to-do keeps its own words and opens it,
// several say how many with their titles (each once, the newest five, oldest first) and open the Tasks page; to-dos that
// fall due while it is still open join it; another person gets their own.
// Owns: these assertions only. Never: a real push or window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DUE_SHOW_MS, DUE_TAG, DueNotices, type DueItem } from '../../../src/runtime/notify/due.ts';

const item = (title: string, who = 'human'): DueItem => ({ who, title, body: `${title} notes`, taskId: `ta_${title.replace(/\W/g, '')}` });

test('one to-do: "Due: <title>" with its notes, its to-do, tag "due", closes after 6 s', () => {
  const [{ who, notice }] = new DueNotices().notices([item('Call the tax office')], 0);
  assert.equal(who, 'human');
  assert.deepEqual(notice, { kind: 'todo', tag: DUE_TAG, closeAfterMs: DUE_SHOW_MS, route: '#/tasks', title: 'Due: Call the tax office', body: 'Call the tax office notes', taskId: 'ta_Callthetaxoffice' });
});

test('three to-dos fall due in the same millisecond: one notice "3 to-dos due"; a fourth 4 s later joins it; after it closed a new group starts', () => {
  const due = new DueNotices();
  const three = due.notices([item('2 minutes at the PC'), item('Recording'), item('At the server')], 1_000);
  assert.equal(three.length, 1);
  assert.deepEqual([three[0].notice.title, three[0].notice.body, three[0].notice.taskId], ['3 to-dos due', '2 minutes at the PC · Recording · At the server', undefined]);
  const four = due.notices([item('Book the train')], 5_000);
  assert.equal(four[0].notice.title, '4 to-dos due');
  assert.equal(four[0].notice.body, '2 minutes at the PC · Recording · At the server · Book the train');
  assert.equal(due.notices([item('Next morning')], 5_000 + DUE_SHOW_MS)[0].notice.title, 'Due: Next morning', 'the notice closed: a new one');
});

test('each title once, the newest five; another person gets their own notice', () => {
  const due = new DueNotices();
  due.notices(['a', 'b', 'c', 'd', 'e'].map((title) => item(title)), 0);
  const [mine, theirs] = due.notices([item('c'), item('f'), item('Report', 'per_lena000001')], 1);
  assert.deepEqual([mine.who, mine.notice.body], ['human', 'b · d · e · c · f']);
  assert.deepEqual([theirs.who, theirs.notice.title], ['per_lena000001', 'Due: Report']);
});

test('4A3: an appointment that starts soon has a notice of its own that stays until it starts – the phone still shows it', () => {
  const due = new DueNotices();
  const soon = (title: string, startsAt: number): DueItem => ({ who: 'human', lead: 'Soon', title: `${title} at 10:00`, body: 'Room 2', startsAt, key: `human/${title}/${startsAt}` });
  const out = due.notices([item('Call the tax office'), soon('Standup', 600_000), soon('Review', 600_000)], 0);
  assert.equal(out.length, 3, 'each appointment its own, the to-do in the due notice');
  const standup = out.find((entry) => entry.notice.title === 'Soon: Standup at 10:00')!;
  assert.deepEqual(standup.notice, { kind: 'todo', tag: 'soon:human/Standup/600000', closeAfterMs: 600_000, route: '#/tasks', title: 'Soon: Standup at 10:00', body: 'Room 2' });
  assert.notEqual(out.find((entry) => entry.notice.title.startsWith('Soon: Review'))!.notice.tag, standup.notice.tag, 'two appointments do not replace each other');
  assert.equal(out.find((entry) => entry.notice.tag === DUE_TAG)!.notice.title, 'Due: Call the tax office', 'an appointment does not join the to-dos');
  assert.equal(due.notices([soon('Late', 1_000)], 0)[0].notice.closeAfterMs, DUE_SHOW_MS, 'one about to start still stays a moment');
});
