// Round 43 B, J, H: a change sends the whole entry back from the row, a capped reading copy. Through calendar.meeting and
// the CalDAV writer: guests and a long place the row only repeats stay whole, and a changed link is the one a read finds.
// Owns: these three checks. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaldavCalendar } from '../../../src/runtime/calendar/sources/caldav/index.ts';
import { unfold } from '../../../src/runtime/calendar/sources/ics-parse.ts';
import { cleanMeeting } from '../../../src/runtime/calendar/sources/writes.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';

const NOW = Date.parse('2026-12-16T08:00Z');
const OLD = 'https://meet.jit.si/old';
const NEW = 'https://meet.jit.si/new';
const guest = (i: number) => `p${i}@example.org`;
const guests = (n: number) => Array.from({ length: n }, (_, i) => `ATTENDEE:mailto:${guest(i)}`);

/** calendar.meeting change on one server entry holding `extra`; `lines` are those of the PUT, unfolded. */
async function change(extra: string[], args: Record<string, unknown>) {
  const entry = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:x', 'DTSTART:20261217T090000Z', 'DTEND:20261217T100000Z', 'SUMMARY:Trip', ...extra, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const report = `<multistatus><response><href>/main/x.ics</href><propstat><prop><calendar-data><![CDATA[${entry}]]></calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`;
  const source = { kind: 'caldav', id: 's' } as never;
  const clock = { now: () => NOW };
  const provider = new CaldavCalendar({ s: { clock }, zone: () => 'UTC' } as never);
  let sent: string | undefined;
  Object.assign(provider, { session: async () => ({ state: { server: 'https://calendar.example.org', calendars: ['/main/'], address: 'me@example.org' }, dav: { send: async (method: string, url: string, options: { body?: string }) => {
    if (method === 'PUT') sent = options.body;
    return { url, status: method === 'REPORT' ? 207 : method === 'GET' ? 200 : 204, text: method === 'REPORT' ? report : entry };
  } } }) });
  const read = await provider.read(source, { from: NOW, to: NOW + 7 * 86_400_000 }, 'UTC');
  const row = { id: 'r', kind: 'event', ownerId: 'human', sourceId: 's', state: 'planned', ...(read as { full: object[] }).full[0] };
  const calendarSources = {
    list: () => [source], row: () => row, whyNot: () => undefined, freshen: async () => {}, refreshForWrite: async () => true,
    putMeeting: async (_: string, input: never) => ({ ...row, ...await provider.put(source, cleanMeeting(input), row as never) }),
  };
  const ctx = { services: { calendar: {}, calendarSources, clock, settings: { get: () => ({ profile: { timezone: 'UTC' } }) } } };
  const result = await calendarTools.find((tool) => tool.name === 'calendar.meeting')!.run({ action: 'change', id: 'r', ...args } as never, ctx as never);
  const lines = sent === undefined ? [] : unfold(sent);
  const text = (result.content[0] as { text: string }).text;
  return {
    error: result.isError ? text : undefined,
    join: result.isError ? undefined : (JSON.parse(text) as { entry: { join?: string } }).entry.join,
    lines,
    guests: lines.filter((line) => line.startsWith('ATTENDEE')).map((line) => line.slice(line.lastIndexOf('mailto:') + 7)),
    of: (name: string) => lines.filter((line) => line.startsWith(`${name}:`)).map((line) => line.slice(name.length + 1)),
  };
}

test('B: a rename keeps every guest, past the 50 the row shows', async () => {
  const out = await change([...guests(51), 'ATTENDEE;CN=Room:urn:uuid:room-1'], { title: 'Budget' });
  assert.equal(out.error, undefined);
  assert.deepEqual(out.of('SUMMARY'), ['Budget']);
  assert.equal(out.lines.filter((line) => line.startsWith('ATTENDEE')).length, 52);
  assert.ok(out.guests.includes(guest(50)));
});

test('B: with and without at the cap change only the named guests; without everyone leaves none', async () => {
  const swapped = await change(guests(51), { with: ['new@example.org'], without: [guest(0)] });
  assert.equal(swapped.error, undefined);
  assert.equal(swapped.guests.length, 51);
  assert.ok(swapped.guests.includes(guest(50)) && swapped.guests.includes('new@example.org') && !swapped.guests.includes(guest(0)));
  const none = await change(guests(2), { without: [guest(0), guest(1)] });
  assert.deepEqual(none.guests, []);
});

const LONG = `Hall ${'A'.repeat(195)} Gate 9`;

test('J: a rename keeps a long place whole; clearing and a new place still work', async () => {
  assert.deepEqual((await change([`LOCATION:${LONG}`], { title: 'Budget' })).of('LOCATION'), [LONG]);
  assert.deepEqual((await change([`LOCATION:${LONG}`], { where: '' })).of('LOCATION'), []);
  assert.deepEqual((await change([`LOCATION:Hall · ${OLD}`], { where: 'Room 2' })).of('LOCATION'), [`Room 2 · ${OLD}`]);
});

test('J: a new link keeps the long place it joins', async () => {
  assert.deepEqual((await change([`LOCATION:${LONG}`], { online: NEW })).of('LOCATION'), [`${LONG} · ${NEW}`]);
  assert.deepEqual((await change([`LOCATION:${OLD} · ${LONG}`], { online: NEW })).of('LOCATION'), [`${NEW} · ${LONG}`]);
});

test('H: a changed link replaces the old meeting URL; a website URL and nested ones stay', async () => {
  const nested = ['BEGIN:VALARM', `URL:${OLD}`, 'END:VALARM'];
  const out = await change([`URL:${OLD}`, ...nested], { online: NEW });
  assert.equal(out.join, NEW);
  assert.deepEqual(out.of('URL'), [OLD], 'only the alarm\'s');
  assert.deepEqual(out.of('LOCATION'), [NEW]);
  const site = await change(['URL:https://example.org/agenda', `LOCATION:${OLD}`], { online: NEW });
  assert.equal(site.join, NEW);
  assert.deepEqual(site.of('URL'), ['https://example.org/agenda']);
});

test('H: an unchanged link and a new place leave the meeting URL alone', async () => {
  const out = await change([`URL:${OLD}`, `LOCATION:Hall · ${NEW}`], { where: 'Room 2' });
  assert.deepEqual(out.of('URL'), [OLD]);
  assert.equal(out.join, OLD);
});

test('H: a conference of the calendar service cannot be replaced: refused before anything is sent', async () => {
  for (const name of ['X-GOOGLE-CONFERENCE', 'X-MICROSOFT-SKYPETEAMSMEETINGURL']) {
    const out = await change([`${name}:${OLD}`], { online: NEW });
    assert.match(out.error ?? '', /cannot be replaced/);
    assert.deepEqual(out.lines, []);
    assert.equal((await change([`${name}:${OLD}`], { title: 'Budget' })).error, undefined);
  }
});
