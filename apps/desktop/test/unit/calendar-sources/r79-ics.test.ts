// Round 79 I, J: a later cancellation of a moved instance wins over the moved record; a parenthesized meeting link keeps
// its last letter when the room holds an emoji.
// Owns: these two checks. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readIcs } from '../../../src/runtime/calendar/sources/ics.ts';
import { firstMeetingUrl } from '../../../src/shared/model/meeting-addresses.ts';

const FROM = Date.parse('2026-12-01T00:00Z');
const TO = Date.parse('2027-01-01T00:00Z');
const calendar = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((event) => event.split('\n')), 'END:VCALENDAR', ''].join('\r\n');
const master = 'BEGIN:VEVENT\nUID:s1\nDTSTART:20261207T090000Z\nDTEND:20261207T100000Z\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:Weekly\nEND:VEVENT';
const moved = 'BEGIN:VEVENT\nUID:s1\nRECURRENCE-ID:20261214T090000Z\nDTSTART:20261215T140000Z\nDTEND:20261215T150000Z\nSEQUENCE:1\nSUMMARY:Moved\nEND:VEVENT';
const cancelled = 'BEGIN:VEVENT\nUID:s1\nRECURRENCE-ID:20261214T090000Z\nDTSTART:20261215T140000Z\nDTEND:20261215T150000Z\nSEQUENCE:2\nSTATUS:CANCELLED\nEND:VEVENT';

test('I: a moved instance followed by its cancellation leaves neither the move nor the original', () => {
  const { occurrences } = readIcs(calendar(master, moved, cancelled), FROM, TO, 'UTC');
  assert.deepEqual(occurrences.map((item) => item.externalId), ['s1#20261207T090000Z', 's1#20261221T090000Z']);
});

test('I: the later record wins in either order', () => {
  const { occurrences } = readIcs(calendar(master, cancelled, moved), FROM, TO, 'UTC');
  assert.deepEqual(occurrences.map((item) => item.title), ['Weekly', 'Moved', 'Weekly']);
});

test('J: a parenthesized link with an emoji room stays complete', () => {
  assert.equal(firstMeetingUrl('Join (https://meet.jit.si/Launch🚀Team) now'), 'https://meet.jit.si/Launch🚀Team');
  assert.equal(firstMeetingUrl('https://meet.jit.si/Room(1).'), 'https://meet.jit.si/Room(1)');
});
