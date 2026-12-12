// 29.11.2026: the CalDAV provider on a fake server in two dialects (iCloud: prefix-less DAV: namespace, partition host,
// no ETag on PUT; Nextcloud: d:/cal: prefixes, CDATA, well-known redirect) – discovery (preset, server given, well-known,
// SRV), a refused login, reading (series, override, invitations, declined, Teams link), creating, changing with
// If-Match and a 412, removing, answering an invitation.
// Owns: checks of runtime/calendar/sources/caldav/{index,dav,discover}.ts only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { CaldavCalendar } from '../../../src/runtime/calendar/sources/caldav/index.ts';
import { parseXml } from '../../../src/runtime/calendar/sources/caldav/dav.ts';
import type { FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import { SourceRows } from '../../../src/runtime/calendar/sources/apply.ts';
import type { Landing, ProviderDeps, ProviderRead, ReadResult } from '../../../src/runtime/calendar/sources/provider.ts';
import { SourcesRepo, type SourceRecord } from '../../../src/runtime/calendar/sources/repo.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { harness } from '../chat/harness.ts';
import { FakeCaldav } from './caldav-fake.ts';
import { vienna, VIENNA } from './ics-fixtures.ts';

const crlf = (...rows: string[]) => `${rows.join('\r\n')}\r\n`;
const WINDOW = { from: vienna('2026-10-19'), to: vienna('2026-11-02') };
/** A read of a window the person looks at (no cursor), and of the kept window. */
const RANGE: ProviderRead = { window: WINDOW, zone: VIENNA, mode: 'range' };
const HOME: ProviderRead = { window: WINDOW, zone: VIENNA, mode: 'home' };
const itemsOf = (read: ReadResult) => read.streams.flatMap((stream) => (stream.kind === 'snapshot' ? stream.items : []));
const entry = (landing: Landing) => landing.upserts[0];

function setup(fake: FakeCaldav, options: { beforePut?: (path: string) => void } = {}) {
  const h = harness();
  h.clock.set(vienna('2026-10-24', '09:00'));
  const vault = new SecretVault({ db: h.db, clock: h.clock, host: {
    encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
    decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
  } });
  const repo = new SourcesRepo(h.db);
  const fetch: FetchFn = async (url, init) => {
    if (init.method === 'PUT' && init.headers['if-match']) options.beforePut?.(new URL(url).pathname);
    return fake.fetch(url, init);
  };
  const deps = { s: { db: h.db, clock: h.clock, secrets: vault }, repo, fetch, env: {}, zone: () => VIENNA, changed() {}, connected() {} } as unknown as ProviderDeps;
  const caldav = new CaldavCalendar(deps);
  const secrets = () => h.db.all<{ label: string; kind: string; source: string | null; created_by: string | null }>('SELECT label, kind, source, created_by FROM secrets');
  const dump = () => h.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .flatMap(({ name }) => h.db.all<Record<string, unknown>>(`SELECT * FROM "${name}"`).map((row) => JSON.stringify(row, (_key, value) => (value instanceof Uint8Array ? '<bytes>' : value)))).join('\n');
  const rows = new SourceRows({ db: h.db, bus: h.bus, clock: h.clock }, repo);
  return { caldav, repo, rows, fake, secrets, dump, h };
}

const connect = async (fake: FakeCaldav, input: { address?: string; server?: string; user?: string } = {}, options = {}) => {
  const world = setup(fake, options);
  const source = await world.caldav.add({ address: fake.user, password: fake.password, ...input }, HUMAN_ID);
  return { ...world, source, state: world.repo.state(source.id) };
};

const row = (item: { externalId: string; startAt: number; endAt: number; etag?: string; calendarId?: string; meeting?: CalendarEvent['meeting'] }) => item as unknown as CalendarEvent;

test('iCloud by preset: principal on the preset host, the home on the account\'s partition host; only event calendars; the password goes to the vault', async () => {
  const fake = new FakeCaldav('icloud', { user: 'robin@icloud.com', address: 'robin@icloud.com' });
  const { source, state, secrets, dump } = await connect(fake);
  assert.equal(source.kind, 'caldav');
  assert.equal(source.label, 'robin@icloud.com');
  assert.equal(source.writable, true);
  assert.equal(source.status, 'ok');
  assert.match(source.id, /^cal_/);
  assert.deepEqual(state, { server: 'https://p12-caldav.icloud.com', user: 'robin@icloud.com', home: '/1234567/calendars/', address: 'robin@icloud.com',
    calendars: ['/1234567/calendars/home/', '/1234567/calendars/work/'], writeHref: '/1234567/calendars/home/' });
  assert.deepEqual(secrets().map((entry) => ({ ...entry })), [{ label: 'Calendar sign-in: p12-caldav.icloud.com', kind: 'password', source: 'p12-caldav.icloud.com', created_by: 'system' }]);
  assert.ok(!dump().includes(fake.password), 'the password is in the vault only (encrypted)');
  assert.equal(new URL(fake.calls[0].url).hostname, 'caldav.icloud.com');
  assert.equal(fake.calls[0].headers.depth, '0');
});

test('Nextcloud by server address: /.well-known/caldav redirects, the address comes from the account, the default calendar is written to', async () => {
  const fake = new FakeCaldav('nextcloud', { user: 'robin', address: 'robin@example.org' });
  const { state } = await connect(fake, { address: 'robin', server: 'https://cloud.example.org' });
  assert.equal(new URL(fake.calls[0].url).pathname, '/.well-known/caldav');
  assert.deepEqual(state, { server: 'https://cloud.example.org', user: 'robin', home: '/remote.php/dav/calendars/robin/', address: 'robin@example.org',
    calendars: ['/remote.php/dav/calendars/robin/contact_birthdays/', '/remote.php/dav/calendars/robin/personal/'], writeHref: '/remote.php/dav/calendars/robin/personal/' });
});

test('an unknown domain: its /.well-known/caldav, else its SRV record, else a sentence asking for the server', async () => {
  const wellKnown = new FakeCaldav('nextcloud', { user: 'robin@cloud.example.org', address: 'robin@cloud.example.org' });
  const a = await connect(wellKnown);
  assert.equal(a.state.server, 'https://cloud.example.org');

  const viaSrv = new FakeCaldav('nextcloud', { user: 'robin@example.org', address: 'robin@example.org' });
  const world = setup(viaSrv);
  world.caldav.srv = async (name) => { assert.equal(name, '_caldavs._tcp.example.org'); return [{ name: 'cloud.example.org.', port: 443, priority: 10 }]; };
  const source = await world.caldav.add({ address: 'robin@example.org', password: viaSrv.password }, HUMAN_ID);
  assert.equal(world.repo.state(source.id).server, 'https://cloud.example.org');

  const none = setup(new FakeCaldav('nextcloud', { user: 'robin@nowhere.test' }));
  none.caldav.srv = async () => { throw new Error('ENOTFOUND'); };
  await assert.rejects(none.caldav.add({ address: 'robin@nowhere.test', password: none.fake.password }, HUMAN_ID), { code: 'bad_request', message: 'Give the server address (for Nextcloud: https://your-cloud.example).' });
});

test('Google and Outlook addresses are sent to their own sign-in; plain http only for localhost', async () => {
  const { caldav } = setup(new FakeCaldav('icloud'));
  await assert.rejects(caldav.add({ address: 'a@gmail.com', password: 'x' }, HUMAN_ID), { code: 'bad_request', message: 'Google calendars connect through Google sign-in or their secret address in iCal format.' });
  for (const address of ['a@outlook.com', 'a@hotmail.de', 'a@live.co.uk', 'a@msn.com']) {
    await assert.rejects(caldav.add({ address, password: 'x' }, HUMAN_ID), { code: 'bad_request', message: 'Outlook calendars connect through Microsoft sign-in or their published ICS address.' });
  }
  await assert.rejects(caldav.add({ address: 'a', server: 'http://cloud.example.org', password: 'x' }, HUMAN_ID), { code: 'bad_request' });
});

test('a refused login: the sentence, nothing stored, no password or address in the error', async () => {
  const fake = new FakeCaldav('icloud', { user: 'robin@icloud.com' });
  const world = setup(fake);
  const error = await world.caldav.add({ address: 'robin@icloud.com', password: 'wrong-password' }, HUMAN_ID).catch((e: Error) => e);
  assert.equal((error as { code?: string }).code, 'forbidden');
  assert.equal((error as Error).message, 'The calendar server refused the user name or app password.');
  assert.equal(world.repo.list().length, 0);
  assert.equal(world.secrets().length, 0);
});

test('the XML reader: any prefix, default namespace, entities, CDATA, comments', () => {
  const root = parseXml('<?xml version="1.0"?><!-- x --><a:r xmlns:a="DAV:"><a:v k=\'1\'>x &amp; &#65;&#x42;</a:v><v><![CDATA[<raw>&amp;]]></v><e/></a:r>')!;
  assert.equal(root.name, 'r');
  assert.deepEqual(root.kids.map((kid) => kid.name), ['v', 'v', 'e']);
  assert.equal(root.kids[0].text, 'x & AB');
  assert.equal(root.kids[0].attrs.k, '1');
  assert.equal(root.kids[1].text, '<raw>&amp;');
});

const me = 'robin@example.org';
const EV = {
    series: crlf('BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:weekly@x', 'DTSTAMP:20261001T000000Z', 'DTSTART;TZID=Europe/Vienna:20261020T100000', 'DTEND;TZID=Europe/Vienna:20261020T104500',
      'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:Weekly', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:weekly@x', 'DTSTAMP:20261001T000000Z', 'RECURRENCE-ID;TZID=Europe/Vienna:20261027T100000',
      'DTSTART;TZID=Europe/Vienna:20261027T110000', 'DTEND;TZID=Europe/Vienna:20261027T114500', 'SUMMARY:Weekly (moved)', 'LOCATION:Room 2', 'END:VEVENT', 'END:VCALENDAR'),
    invite: crlf('BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:invite@x', 'DTSTAMP:20261001T000000Z', 'DTSTART:20261021T080000Z', 'DTEND:20261021T090000Z', 'SUMMARY:Planning',
      'LOCATION:Room 1', 'DESCRIPTION:Join: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x\\nSee you', 'ORGANIZER;CN=Boss:mailto:Boss@Example.org',
      `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${me}`, 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:Other@Example.org', 'END:VEVENT', 'END:VCALENDAR'),
    declined: crlf('BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:no@x', 'DTSTAMP:20261001T000000Z', 'DTSTART:20261022T080000Z', 'DTEND:20261022T090000Z', 'SUMMARY:Skipped',
      'ORGANIZER:mailto:boss@example.org', `ATTENDEE;PARTSTAT=DECLINED:mailto:${me}`, 'END:VEVENT', 'END:VCALENDAR'),
    mine: crlf('BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:mine@x', 'DTSTAMP:20261001T000000Z', 'DTSTART:20261023T080000Z', 'DTEND:20261023T090000Z', 'SUMMARY:Mine',
      `ORGANIZER:mailto:${me}`, 'ATTENDEE:mailto:other@example.org', 'END:VEVENT', 'END:VCALENDAR'),
};
const seed = (fake: FakeCaldav, base: string) => Object.fromEntries(Object.entries(EV).map(([key, text]) => [key, fake.put(`${base}${key}.ics`, text)]));

for (const style of ['icloud', 'nextcloud'] as const) {

  test(`${style}: reading – a series with its moved occurrence, an invitation (response, Teams link, addresses), a declined one left out, the person's own entry`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source, state } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const base = state.writeHref!;
    const etags = seed(fake, base);
    const read = await caldav.read(source, RANGE);
    const items = new Map(itemsOf(read).map((item) => [item.title + (item.startAt === vienna('2026-10-27', '11:00') ? '*' : ''), item]));
    assert.deepEqual([...items.keys()].sort(), ['Mine', 'Planning', 'Weekly', 'Weekly (moved)*'].sort(), 'the declined entry is left out; the series gives Oct 20 and the moved Oct 27');
    const rep = fake.calls.find((call) => call.method === 'REPORT')!;
    assert.equal(rep.headers.depth, '1');
    assert.match(rep.body!, /time-range start="20261018T220000Z" end="20261101T230000Z"/);

    const planning = items.get('Planning')!;
    assert.deepEqual(planning.meeting, {
      location: 'Room 1', joinUrl: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x', organizer: 'boss@example.org',
      attendees: [me, 'other@example.org'], response: 'invited', ref: `${base}invite.ics`,
    });
    assert.equal(planning.etag, etags.invite);
    assert.equal(items.get('Mine')!.meeting!.response, 'organizer');
    const moved = items.get('Weekly (moved)*')!;
    assert.equal(moved.startAt, vienna('2026-10-27', '11:00'));
    assert.deepEqual(moved.meeting, { location: 'Room 2', ref: `${base}series.ics` });
    assert.equal(items.get('Weekly')!.startAt, vienna('2026-10-20', '10:00'));
    assert.equal(items.get('Weekly')!.meeting!.ref, `${base}series.ics`);
  });

  test(`${style}: creating – escaped and folded text, organizer and invitations, If-None-Match, the answer is the written entry`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source, state } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const notes = `Agenda: budget, hiring; and more\nSecond line with ünïcödé ${'x'.repeat(120)}`;
    const answer = entry(await caldav.put(source, { title: 'Review, Q4; "final"', startAt: vienna('2026-10-26', '14:00'), endAt: vienna('2026-10-26', '15:00'), notes, location: 'Café Central', attendees: ['Anna@Example.org', 'bad address', me, 'anna@example.org'], online: 'any' }));
    const call = fake.calls.find((item) => item.method === 'PUT')!;
    assert.equal(call.headers['if-none-match'], '*');
    assert.equal(call.headers['content-type'], 'text/calendar; charset=utf-8');
    assert.match(new URL(call.url).pathname, new RegExp(`^${state.writeHref}autark-[0-9a-f-]{36}\\.ics$`));
    const text = call.body!;
    assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Autark//Calendar//EN\r\n'));
    assert.ok(text.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'));
    for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, `folded: ${line}`);
    const unfolded = text.replace(/\r\n /g, '');
    assert.match(unfolded, /SUMMARY:Review\\, Q4\\; "final"\r\n/);
    assert.match(unfolded, /DESCRIPTION:Agenda: budget\\, hiring\\; and more\\nSecond line with ünïcödé x{120}\r\n/);
    assert.match(unfolded, /LOCATION:Café Central\r\n/);
    assert.match(unfolded, new RegExp(`ORGANIZER:mailto:${me}\r\n`));
    assert.equal(unfolded.match(/ATTENDEE/g)!.length, 1, 'one valid, new, distinct address');
    assert.match(unfolded, /ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:anna@example.org\r\n/);
    assert.match(unfolded, /DTSTART:20261026T130000Z\r\nDTEND:20261026T140000Z\r\n/);
    assert.match(unfolded, /DTSTAMP:20261024T070000Z\r\n/);

    assert.equal(answer.title, 'Review, Q4; "final"');
    assert.equal(answer.notes?.startsWith('Café Central\n\nAgenda'), true);
    assert.equal(answer.startAt, vienna('2026-10-26', '14:00'));
    assert.deepEqual(answer.meeting, { location: 'Café Central', organizer: me, attendees: ['anna@example.org'], response: 'organizer', ref: new URL(call.url).pathname });
    assert.equal(answer.etag, style === 'nextcloud' ? fake.resources.get(new URL(call.url).pathname)!.etag : undefined);
    assert.match(answer.externalId, /^autark-/);
  });

  test(`${style}: an all-day entry is written as dates in the profile zone`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const answer = entry(await caldav.put(source, { title: 'Holiday', startAt: vienna('2026-10-26'), endAt: vienna('2026-10-28'), allDay: true }));
    const text = fake.calls.find((item) => item.method === 'PUT')!.body!;
    assert.match(text, /DTSTART;VALUE=DATE:20261026\r\nDTEND;VALUE=DATE:20261028\r\n/);
    assert.equal(answer.allDay, true);
    assert.equal(answer.endAt, vienna('2026-10-28'));
    assert.equal(answer.meeting?.attendees, undefined);
  });

  test(`${style}: a join URL in online goes into LOCATION only; a changed link replaces the old one and the read gives the new one`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const zoom = 'https://us02web.zoom.us/j/12345?pwd=hidden';
    const times = { startAt: vienna('2026-10-26', '10:00'), endAt: vienna('2026-10-26', '10:30') };
    const made = entry(await caldav.put(source, { title: 'Zoom call', ...times, notes: 'Agenda', online: zoom }));
    const text = fake.calls.find((item) => item.method === 'PUT')!.body!.replace(/\r\n /g, '');
    assert.ok(text.includes(`LOCATION:${zoom}`), text);
    assert.ok(text.includes('DESCRIPTION:Agenda'), 'the notes stay as they are: the link lives in one place');
    assert.equal(made.meeting?.joinUrl, zoom);
    // the tool sends the place it read back; a new link replaces the old one in it
    const webex = 'https://acme.webex.com/meet/robin';
    const current = row({ ...made, etag: fake.resources.get(made.meeting!.ref!)!.etag });
    const changed = entry(await caldav.put(source, { title: 'Zoom call', ...times, location: made.meeting!.location, online: webex }, current));
    const after = fake.calls.filter((item) => item.method === 'PUT').at(-1)!.body!.replace(/\r\n /g, '');
    assert.ok(!after.includes('zoom.us'), `the old link is gone: ${after}`);
    assert.equal(changed.meeting?.joinUrl, webex, 'read back: the new link only');
    assert.equal(changed.meeting?.location, webex);
  });

  test(`${style}: changing – GET, rewrite with SEQUENCE + 1, PUT If-Match; a change in between is a conflict`, async () => {
    let touch: (path: string) => void = () => undefined;
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source, state } = await connect(fake, { address: me, server: `https://${fake.entry}` }, { beforePut: (path: string) => touch(path) });
    const made = entry(await caldav.put(source, { title: 'Sync', startAt: vienna('2026-10-26', '10:00'), endAt: vienna('2026-10-26', '10:30'), notes: 'old notes', location: 'Room 1', attendees: ['anna@example.org'] }));
    const path = made.meeting!.ref!;
    const before = fake.resources.get(path)!.text.replace(/\r\n/g, '\n');
    assert.match(before, /SEQUENCE:0/);
    // a VALARM inside the entry must stay as it is
    fake.resources.set(path, { etag: fake.resources.get(path)!.etag, text: before.replace('END:VEVENT', 'BEGIN:VALARM\nACTION:DISPLAY\nDESCRIPTION:Reminder\nTRIGGER:-PT10M\nEND:VALARM\nEND:VEVENT').replace(/\n/g, '\r\n') });
    const current = row({ ...made, endAt: made.endAt, etag: fake.resources.get(path)!.etag });
    const changed = entry(await caldav.put(source, { title: 'Sync (moved)', startAt: vienna('2026-10-26', '11:00'), endAt: vienna('2026-10-26', '11:45'), notes: '', attendees: ['anna@example.org', 'ben@example.org'] }, current));
    const put = fake.calls.filter((item) => item.method === 'PUT').at(-1)!;
    assert.equal(put.headers['if-match'], current.etag);
    const after = put.body!.replace(/\r\n /g, '').replace(/\r\n/g, '\n');
    assert.match(after, /SEQUENCE:1\n/);
    assert.match(after, new RegExp(`UID:${made.externalId}\\n`));
    assert.match(after, /SUMMARY:Sync \(moved\)/);
    assert.match(after, /DTSTART:20261026T100000Z\nDTEND:20261026T104500Z\n/);
    assert.ok(!/\nDESCRIPTION:old notes/.test(after), 'cleared notes are gone');
    assert.match(after, /LOCATION:Room 1\n/, 'untouched props stay');
    assert.match(after, /BEGIN:VALARM\nACTION:DISPLAY\nDESCRIPTION:Reminder\nTRIGGER:-PT10M\nEND:VALARM/, 'the alarm is not touched');
    assert.match(after, /ATTENDEE;[^\n]*mailto:ben@example.org/);
    assert.match(after, /DTSTAMP:20261024T070000Z\n/);
    assert.equal(changed.title, 'Sync (moved)');
    assert.equal(changed.startAt, vienna('2026-10-26', '11:00'));
    assert.deepEqual(changed.meeting!.attendees, ['anna@example.org', 'ben@example.org']);

    // someone else writes between our GET and PUT
    touch = (target) => { touch = () => undefined; fake.touch(target); };
    await assert.rejects(caldav.put(source, { title: 'Again', startAt: vienna('2026-10-26', '11:00'), endAt: vienna('2026-10-26', '11:45') }, row({ ...changed })),
      { code: 'conflict', message: 'The entry changed meanwhile; read the calendar again.' });

    await assert.rejects(caldav.put(source, { title: 'x', startAt: 1, endAt: 2 }, row({ externalId: 'a', startAt: 1, endAt: 2 })), { code: 'bad_request' });
  });

  test(`${style}: removing – DELETE with If-Match; gone is fine; stale is a conflict`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source, state } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const made = entry(await caldav.put(source, { title: 'Gone soon', startAt: vienna('2026-10-26', '10:00'), endAt: vienna('2026-10-26', '10:30') }));
    const path = made.meeting!.ref!;
    const stale = row({ ...made, etag: '"old"' });
    await assert.rejects(caldav.remove(source, stale), { code: 'conflict' });
    assert.ok(fake.resources.has(path));
    const etag = fake.resources.get(path)!.etag;
    await caldav.remove(source, row({ ...made, etag }));
    assert.equal(fake.calls.filter((item) => item.method === 'DELETE').at(-1)!.headers['if-match'], etag);
    assert.ok(!fake.resources.has(path));
    await caldav.remove(source, row({ ...made, etag })); // already gone
  });

  test(`${style}: a series – one date gets an override, the whole series keeps its day, one date is an EXDATE, all of it is deleted`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source, state } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const base = state.writeHref!;
    const path = `${base}standup.ics`;
    fake.put(path, crlf('BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:standup@x', 'DTSTAMP:20261001T000000Z', 'DTSTART;TZID=Europe/Vienna:20261020T100000', 'DTEND;TZID=Europe/Vienna:20261020T104500',
      'RRULE:FREQ=WEEKLY;UNTIL=20261110T090000Z', 'SUMMARY:Standup', 'END:VEVENT', 'END:VCALENDAR'));
    const rows = async () => itemsOf(await caldav.read(source, RANGE)).filter((item) => item.meeting?.ref === path).sort((a, b) => a.startAt - b.startAt).map((item) => row({ ...item, calendarId: base }));
    const text = () => fake.resources.get(path)!.text.replace(/\r\n /g, '');
    const starts = async () => (await rows()).map((one) => one.startAt);
    const at = (date: string, time: string) => vienna(date, time);
    assert.deepEqual(await starts(), [at('2026-10-20', '10:00'), at('2026-10-27', '10:00')]);

    // one date moves: it gets its own entry, the master stays
    const second = (await rows())[1]!;
    const moved = entry(await caldav.put(source, { title: 'Standup late', startAt: at('2026-10-27', '15:00'), endAt: at('2026-10-27', '15:45') }, second, { scope: 'this' }));
    assert.equal(moved.startAt, at('2026-10-27', '15:00'));
    assert.equal(moved.externalId, second.externalId, 'still the same date of the series');
    assert.match(text(), /RECURRENCE-ID;TZID=Europe\/Vienna:20261027T100000\r\n/);
    assert.match(text(), /RRULE:FREQ=WEEKLY;UNTIL=20261110T090000Z/);
    assert.equal(fake.calls.filter((item) => item.method === 'PUT').at(-1)!.headers['if-match'], second.etag);

    // all dates an hour earlier, on both sides of the clock change (25.10.); the moved one keeps its own time
    const first = (await rows())[0]!;
    await caldav.put(source, { title: 'Standup', startAt: at('2026-10-20', '09:00'), endAt: at('2026-10-20', '09:45') }, first, { scope: 'all' });
    assert.match(text(), /DTSTART;TZID=Europe\/Vienna:20261020T090000\r\n/);
    assert.match(text(), /DTEND;TZID=Europe\/Vienna:20261020T094500\r\n/);
    assert.match(text(), /UNTIL=20261110T080000Z/, 'the end of the rule moves along');
    assert.match(text(), /RECURRENCE-ID;TZID=Europe\/Vienna:20261027T090000\r\n/, 'the moved date still stands for that date');
    assert.deepEqual(await starts(), [at('2026-10-20', '09:00'), at('2026-10-27', '15:00')]);

    // a whole series keeps its day
    await assert.rejects(caldav.put(source, { title: 'Standup', startAt: at('2026-10-21', '09:00'), endAt: at('2026-10-21', '09:45') }, (await rows())[0]!, { scope: 'all' }), { code: 'bad_request' });

    // one date out: the rest of the series stays
    const gone = await caldav.remove(source, (await rows())[1]!, { scope: 'this' });
    assert.equal(gone.reread, true);
    assert.match(text(), /EXDATE;TZID=Europe\/Vienna:20261027T090000\r\n/);
    assert.ok(!/RECURRENCE-ID/.test(text()), 'its override is gone with it');
    assert.deepEqual(await starts(), [at('2026-10-20', '09:00')]);

    // all of it
    await caldav.remove(source, (await rows())[0]!, { scope: 'all' });
    assert.ok(!fake.resources.has(path));
  });

  test(`${style}: a create that is tried again with its clientId makes one entry`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const meeting = { title: 'Once', startAt: vienna('2026-10-26', '10:00'), endAt: vienna('2026-10-26', '10:30') };
    const first = entry(await caldav.put(source, meeting, undefined, { clientId: 'draft-1' }));
    const again = entry(await caldav.put(source, meeting, undefined, { clientId: 'draft-1' }));
    assert.equal(again.externalId, first.externalId);
    assert.equal(fake.resources.size, 1);
  });

  test(`${style}: answering an invitation – PARTSTAT on the person's ATTENDEE line, RSVP dropped; a decline leaves the calendar; no invitation is refused`, async () => {
    const fake = new FakeCaldav(style, { user: me, address: me });
    const { caldav, source, state } = await connect(fake, { address: me, server: `https://${fake.entry}` });
    const base = state.writeHref!;
    seed(fake, base);
    const read = await caldav.read(source, RANGE);
    const planning = itemsOf(read).find((item) => item.title === 'Planning')!;
    const accepted = entry(await caldav.reply(source, row(planning), 'accepted', 'See you'));
    assert.equal(accepted.meeting!.response, 'accepted');
    assert.equal(accepted.meeting!.ref, `${base}invite.ics`);
    const text = fake.resources.get(`${base}invite.ics`)!.text.replace(/\r\n /g, '');
    assert.match(text, /ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:robin@example\.org/);
    assert.ok(!/RSVP/.test(text));
    assert.match(text, /PARTSTAT=ACCEPTED:mailto:Other@Example\.org/, 'the other attendees are untouched');
    assert.equal(fake.calls.filter((item) => item.method === 'PUT').at(-1)!.headers['if-match'], planning.etag);

    const declined = await caldav.reply(source, row({ ...planning, etag: fake.resources.get(`${base}invite.ics`)!.etag }), 'declined');
    assert.deepEqual([declined.upserts, declined.removals], [[], [planning.externalId]], 'a declined entry leaves the calendar');
    assert.match(fake.resources.get(`${base}invite.ics`)!.text, /PARTSTAT=DECLINED/);

    const mine = itemsOf(read).find((item) => item.title === 'Mine')!;
    await assert.rejects(caldav.reply(source, row(mine), 'accepted'), { code: 'bad_request', message: 'This entry is no invitation to the person.' });

    // a series: the whole series is answered
    fake.put(`${base}team.ics`, crlf('BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:team@x', 'DTSTART:20261020T080000Z', 'DTEND:20261020T090000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:Team', 'ORGANIZER:mailto:boss@example.org',
      `ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${me}`, 'END:VEVENT', 'END:VCALENDAR'));
    const team = itemsOf(await caldav.read(source, RANGE)).filter((item) => item.title === 'Team');
    assert.equal(team.length, 2);
    const answered = entry(await caldav.reply(source, row(team[0]), 'tentative'));
    assert.equal(answered.meeting!.response, 'tentative');
    assert.equal(answered.externalId, team[0].externalId);
  });
}

test('cannotWrite: an account without a writable calendar says so; a refused read says the login sentence', async () => {
  const fake = new FakeCaldav('icloud', { user: 'robin@icloud.com', address: 'robin@icloud.com' });
  const { caldav, source, repo } = await connect(fake);
  assert.equal(caldav.cannotWrite(source), undefined);
  repo.setState(source.id, { ...repo.state(source.id), writeHref: undefined }, 1);
  assert.equal(caldav.cannotWrite(source), 'This CalDAV account has no calendar Autark may write to.');
  fake.failWith = 401;
  await assert.rejects(caldav.read(source, RANGE), { code: 'forbidden', message: 'The calendar server refused the user name or app password.' });
});

test('429 and 503 ask the scheduler to slow down, for as long as Retry-After says, on reads and writes', async () => {
  const fake = new FakeCaldav('icloud', { user: 'robin@icloud.com', address: 'robin@icloud.com' });
  const { caldav, source } = await connect(fake);
  for (const status of [429, 503]) {
    fake.failWith = status;
    fake.retryAfter = 30;
    await assert.rejects(caldav.read(source, HOME), { code: 'rate_limited', retryAfterMs: 30_000 });
    await assert.rejects(caldav.put(source, { title: 'x', startAt: 1, endAt: 2 }), { code: 'rate_limited', retryAfterMs: 30_000 });
    fake.retryAfter = undefined;
    await assert.rejects(caldav.read(source, HOME), { code: 'rate_limited', retryAfterMs: undefined });
  }
});

test('an unchanged calendar fetches no events; a changed entry fetches only that one; the same UID in two calendars stays two', async () => {
  const fake = new FakeCaldav('icloud', { user: me, address: me });
  const { caldav, source, state, rows, repo, h } = await connect(fake, { address: me, server: `https://${fake.entry}` });
  const base = state.writeHref!;
  const other = '/1234567/calendars/work/';
  fake.put(`${base}mine.ics`, EV.mine);
  fake.put(`${base}invite.ics`, EV.invite);
  fake.put(`${other}mine.ics`, EV.mine);
  const held = () => h.db.all<{ calendar_id: string; external_id: string }>('SELECT calendar_id, external_id FROM calendar_events WHERE source_id = ? ORDER BY calendar_id, external_id', [source.id])
    .map((found) => `${found.calendar_id}${found.external_id}`);
  const sync = async () => {
    const before = fake.calls.length;
    rows.apply(source, await caldav.read(source, HOME), { window: WINDOW, mode: 'home' });
    return fake.calls.slice(before).filter((call) => call.method === 'REPORT');
  };

  await sync();
  assert.deepEqual(held(), [`${base}invite@x`, `${base}mine@x`, `${other}mine@x`]);
  assert.deepEqual(await sync(), [], 'no calendar changed: nothing is listed or fetched');

  fake.put(`${base}mine.ics`, EV.mine.replace('SUMMARY:Mine', 'SUMMARY:Mine, later'));
  const reports = await sync();
  assert.equal(reports.length, 2, 'only the changed calendar: its inventory, then one multiget');
  assert.ok(reports.every((call) => new URL(call.url).pathname === base));
  assert.deepEqual([...reports[1].body!.matchAll(/<d:href>([^<]*)<\/d:href>/g)].map((match) => match[1]), [`${base}mine.ics`]);
  assert.equal(h.db.get<{ title: string }>('SELECT title FROM calendar_events WHERE calendar_id = ? AND external_id = ?', [base, 'mine@x'])!.title, 'Mine, later');

  fake.resources.delete(`${base}invite.ics`);
  fake.touch(`${base}mine.ics`); // the calendar's ctag moves
  await sync();
  assert.deepEqual(held(), [`${base}mine@x`, `${other}mine@x`], 'what the server no longer lists is gone');
  assert.equal(repo.stream(source.id, base)!.query, 'caldav:etags:v1');
});
test('the login goes only to the server\'s own site: a redirect to another site is refused', async () => {
  const fake = new FakeCaldav('icloud', { user: 'robin@icloud.com' });
  const world = setup(fake);
  const evil: FetchFn = async (url, init) => (new URL(url).hostname === 'caldav.icloud.com'
    ? { ok: false, status: 302, headers: { get: (name) => (name.toLowerCase() === 'location' ? 'https://evil.example.net/' : null) }, text: async () => '' }
    : fake.fetch(url, init));
  const caldav = new CaldavCalendar({ ...(world.caldav.d), fetch: evil });
  await assert.rejects(caldav.add({ address: 'robin@icloud.com', password: fake.password }, HUMAN_ID), (error: Error) => /another site/.test(error.message) && !error.message.includes('evil'));
  assert.equal(fake.calls.length, 0);
});

void ({} as SourceRecord);
