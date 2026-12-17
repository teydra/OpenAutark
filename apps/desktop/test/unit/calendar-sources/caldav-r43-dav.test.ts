// Round 43 A, C, F: a CalDAV address is not an appointment's identity, a newer version is not overwritten with the old one,
// and a calendar with an entry that could not be read just now is not the whole calendar. The server is a stub of the DAV
// answers only.
// Owns: these three checks of runtime/calendar/sources/caldav/{index,dav}.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { CaldavCalendar } from '../../../src/runtime/calendar/sources/caldav/index.ts';
import type { ProviderDeps } from '../../../src/runtime/calendar/sources/provider.ts';
import type { SourceRecord } from '../../../src/runtime/calendar/sources/repo.ts';

const NOW = Date.UTC(2026, 11, 16, 8);
const REF = '/main/x.ics';
const ME = 'me@example.org';
const source = { id: 's', kind: 'caldav' } as SourceRecord;
const window = { from: NOW, to: NOW + 7 * 86_400_000 };
const change = { title: 'Budget', startAt: Date.UTC(2026, 11, 17, 9), endAt: Date.UTC(2026, 11, 17, 10) };

const event = (uid = 'x', ...extra: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', ...(uid ? [`UID:${uid}`] : []), 'DTSTART:20261217T090000Z',
  'DTEND:20261217T100000Z', 'SUMMARY:Trip', ...extra, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
const found = (href: string, text: string) => `<response><href>${href}</href><propstat><prop><calendar-data><![CDATA[${text}]]></calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
const status = (code: number) => `<status>HTTP/1.1 ${code} Whatever</status>`;

/** A provider whose server holds `text` under REF (version `etag`); REPORT answers `report`. */
function server(held: { text?: string; etag?: string; report?: string } = {}) {
  const calls: Array<{ method: string; headers?: Record<string, string>; body?: string }> = [];
  const provider = new CaldavCalendar({ s: { clock: { now: () => NOW } }, zone: () => 'UTC' } as unknown as ProviderDeps);
  Object.assign(provider, { session: async () => ({ state: { server: 'https://calendar.example.org', calendars: ['/main/'], address: ME }, dav: {
    send: async (method: string, url: string, options: { headers?: Record<string, string>; body?: string }) => {
      calls.push({ method, ...options });
      if (method === 'REPORT') return { url, status: 207, text: `<multistatus>${held.report ?? ''}</multistatus>` };
      return method === 'GET' ? { url, status: 200, text: held.text ?? event(), etag: held.etag } : { url, status: 204, text: '' };
    },
  } }) });
  return { provider, calls, writes: () => calls.filter((call) => call.method === 'PUT' || call.method === 'DELETE') };
}

const row = (more: Partial<CalendarEvent> = {}) => ({ externalId: 'x', startAt: change.startAt, endAt: change.endAt, meeting: { ref: REF }, ...more }) as CalendarEvent;

test('A: an address that now holds another appointment, or one without a UID, is neither cancelled, changed nor answered', async () => {
  for (const uid of ['other', '', 'x#2']) {
    const world = server({ text: event(uid, 'ORGANIZER:mailto:host@example.org', `ATTENDEE:mailto:${ME}`), etag: '"v2"' });
    await assert.rejects(world.provider.remove(source, row()), { code: 'conflict' }, `cancel ${uid}`);
    await assert.rejects(world.provider.put(source, change, row()), { code: 'conflict' }, `change ${uid}`);
    await assert.rejects(world.provider.reply(source, row(), 'declined'), { code: 'conflict' }, `answer ${uid}`);
    assert.deepEqual(world.writes(), []);
  }
});

test('A: the own appointment is still cancelled, a series still answered from one of its rows', async () => {
  const own = server({ etag: '"v1"' });
  await own.provider.remove(source, row({ etag: '"v1"' }));
  assert.deepEqual(own.writes().map((call) => [call.method, call.headers]), [['DELETE', { 'if-match': '"v1"' }]]);

  const series = server({ text: event('x', 'RRULE:FREQ=DAILY;COUNT=2', 'ORGANIZER:mailto:host@example.org', `ATTENDEE:mailto:${ME}`) });
  assert.equal(await series.provider.reply(source, row({ externalId: 'x#2026-12-17T09:00:00Z' }), 'declined'), undefined);
  assert.equal(series.writes().length, 1);
});

test('C: a version newer than the row\'s is not rewritten', async () => {
  const world = server({ text: event('x', 'LOCATION:B'), etag: '"v2"' });
  await assert.rejects(world.provider.put(source, change, row({ etag: '"v1"' })), { code: 'conflict', message: 'The entry changed meanwhile; read the calendar again.' });
  assert.deepEqual(world.writes(), []);
});

test('C: the same version is changed under the row\'s tag – also when GET names none or a weak one; a row without a tag takes GET\'s', async () => {
  for (const [rowTag, getTag, sent] of [['"v1"', '"v1"', '"v1"'], ['"v1"', undefined, '"v1"'], ['"v1"', 'W/"v1"', '"v1"'], [undefined, '"v2"', '"v2"']]) {
    const world = server({ etag: getTag });
    await world.provider.put(source, change, row(rowTag ? { etag: rowTag } : {}));
    assert.deepEqual(world.writes().map((call) => call.headers?.['if-match']), [sent], `row ${rowTag}, GET ${getTag}`);
  }
});

test('F: an entry that failed for now fails the read, so the rows stay; a gone or forbidden one is left out; an empty calendar is one', async () => {
  const readable = found(REF, event());
  const lost = [
    ...[429, 500, 503].map((code) => `<response><href>/main/y.ics</href>${status(code)}</response>`),
    `<response><href>/main/y.ics</href><propstat><prop><calendar-data/></prop>${status(503)}</propstat></response>`,
  ];
  for (const one of lost) await assert.rejects(server({ report: readable + one }).provider.read(source, window, 'UTC'), { code: 'unavailable' }, one);
  for (const code of [403, 404, 410]) {
    const read = await server({ report: `${readable}<response><href>/main/y.ics</href>${status(code)}</response>` }).provider.read(source, window, 'UTC');
    assert.deepEqual('full' in read && read.full.map((item) => item.externalId), ['x'], String(code));
  }
  assert.deepEqual(await server().provider.read(source, window, 'UTC'), { full: [] });
});
