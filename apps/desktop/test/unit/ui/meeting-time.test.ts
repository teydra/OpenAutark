// A meeting's time on screen (ui/meeting/meeting-time.ts) and its calendar row in the client's window (ui/lib/day-window.ts):
// what the form sends, the words, when the Upcoming list asks again, a meeting starting and ending, one row through a
// reschedule, and whose rows a registered person sees. Invented meetings only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { inDayScope, withChanges, type CalendarWindow } from '../../../src/ui/lib/day-window.ts';
import { session } from '../../../src/ui/lib/session.ts';
import {
  lengthOptions, lengthText, meetingTimeText, startInput, stillAhead, timeDraft, upcomingKey, upcomingLine, whenFromInput,
} from '../../../src/ui/meeting/meeting-time.ts';

const MIN = 60_000;
const H = 60 * MIN;
const ZONE = 'Europe/Vienna';
const NOW = Date.UTC(2040, 2, 5, 8); // Monday 5 March 2040, 09:00 in Vienna

test('the start field and a length make the time that is sent; nothing while there is no start', () => {
  const at = new Date(2040, 2, 5, 14, 0).getTime(); // the device's own wall time
  assert.equal(startInput(at), '2040-03-05T14:00');
  assert.deepEqual(whenFromInput(startInput(at), 45), { start: at, end: at + 45 * MIN });
  assert.equal(whenFromInput('', 30), undefined);
  assert.equal(whenFromInput('2040-03', 30), undefined);
});

test('the form starts with the time that is set, else with the next half hour', () => {
  const now = new Date(2040, 2, 5, 9, 10).getTime();
  assert.deepEqual(timeDraft(undefined, now), { start: '2040-03-05T09:30', minutes: 30 });
  assert.equal(timeDraft(undefined, new Date(2040, 2, 5, 9, 30).getTime()).start, '2040-03-05T10:00');
  const running = { start: now - 10 * MIN, end: now + 65 * MIN };
  assert.deepEqual(timeDraft(running, now), { start: '2040-03-05T09:00', minutes: 75 });
  assert.deepEqual(timeDraft({ start: now - 2 * H, end: now - H }, now), { start: '2040-03-05T09:30', minutes: 30 }, 'an ended time is not offered again');
});

test('lengths read plainly, and a meeting\'s own length is one of the choices', () => {
  assert.deepEqual([15, 60, 75, 90, 120, 1440, 2880].map(lengthText), ['15 min', '1 hour', '1 h 15 min', '1.5 hours', '2 hours', '1 day', '2 days']);
  assert.deepEqual(lengthOptions(75).map((option) => option.value), ['15', '30', '45', '60', '75', '90', '120']);
  assert.equal(lengthOptions(30).length, 6);
});

test('a time reads by its day; a running meeting says until when', () => {
  const later = { start: NOW + 5 * H, end: NOW + 5.5 * H };
  assert.equal(meetingTimeText(later, NOW, ZONE), 'Today 14:00–14:30');
  assert.equal(meetingTimeText({ start: later.start + 7 * 24 * H, end: later.end + 7 * 24 * H }, NOW, ZONE), 'Mon 12 Mar 14:00–14:30');
  assert.equal(meetingTimeText({ start: NOW + 14.5 * H, end: NOW + 15.5 * H }, NOW, ZONE), 'Today 23:30–Tomorrow 00:30');
  assert.equal(upcomingLine(later, NOW, ZONE), 'Today 14:00–14:30');
  assert.equal(upcomingLine(later, later.start, ZONE), 'Now · until 14:30');
});

const meeting = { meetingId: 'ch_1', title: 'Weekly plan', start: NOW + H, end: NOW + 2 * H, access: 'company' as const };

test('a meeting stays in the list while it runs and leaves it the moment it ends', () => {
  assert.equal(stillAhead([meeting], NOW).length, 1);
  assert.equal(stillAhead([meeting], meeting.start).length, 1);
  assert.equal(stillAhead([meeting], meeting.end - 1).length, 1);
  assert.equal(stillAhead([meeting], meeting.end).length, 0);
  assert.equal(stillAhead([meeting], NOW, ' PLAN ').length, 1);
  assert.equal(stillAhead([meeting], NOW, 'budget').length, 0);
});

test('the list is asked again when a meeting is moved, renamed, closed or gone, not for other chats', () => {
  const chat = (settings: Partial<ConversationSettings>, title = 'Weekly plan', archivedAt?: number) =>
    ({ id: 'ch_1', title, settings: settings as ConversationSettings, ...(archivedAt ? { archivedAt } : {}) });
  const set = { room: true as const, when: { start: NOW + H, end: NOW + 2 * H } };
  const other = { id: 'ch_2', title: 'Ada', settings: {} as ConversationSettings };
  const key = upcomingKey([chat(set)]);
  assert.equal(upcomingKey([other, chat(set)]), key);
  assert.notEqual(upcomingKey([chat({ ...set, when: { start: NOW + 3 * H, end: NOW + 4 * H } })]), key, 'moved');
  assert.notEqual(upcomingKey([chat(set, 'Budget')]), key, 'renamed');
  assert.equal(upcomingKey([chat({ room: true as const })]), '', 'time removed');
  assert.equal(upcomingKey([chat(set, 'Weekly plan', NOW)]), '', 'archived');
});

const row = (ownerId: string, patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'ch_1', ownerId, kind: 'event', title: 'Weekly plan', meetingId: 'ch_1', readOnly: true, startAt: NOW + H, endAt: NOW + 2 * H,
  sourceId: 'local', setBy: 'person', state: 'planned', createdBy: 'human', rev: 1, createdAt: 1, updatedAt: 1, ...patch,
});

test('a moved meeting keeps one calendar row, and no time takes it out', () => {
  session.value = null;
  const empty: CalendarWindow = { from: NOW, to: NOW + 24 * H, list: { events: [], tasks: [], tz: ZONE, staleSources: [] } };
  const set = withChanges(empty, new Map([['ch_1', row('company')]]), new Set());
  const moved = withChanges(set, new Map([['ch_1', row('company', { startAt: NOW + 3 * H, endAt: NOW + 4 * H, rev: 2 })]]), new Set());
  assert.deepEqual(moved.list.events.map((event) => [event.id, event.startAt]), [['ch_1', NOW + 3 * H]]);
  assert.equal(withChanges(moved, new Map(), new Set(['ch_1'])).list.events.length, 0);
});

test('a registered person sees their own rows and the company\'s, the owner\'s window stays as it was', () => {
  const shown = () => ['human', 'company', 'per_a', 'per_b'].filter((ownerId) => inDayScope(row(ownerId)));
  session.value = null;
  assert.deepEqual(shown(), ['human', 'company']);
  session.value = { kind: 'person', allowedMethods: [], person: { id: 'per_a', name: 'Ada', title: '', scopes: {} } } as unknown as typeof session.value;
  assert.deepEqual(shown(), ['human', 'company', 'per_a']);
  session.value = null;
});
