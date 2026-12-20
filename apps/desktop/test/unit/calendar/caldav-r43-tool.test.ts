// Round 43 (16.12.2026): calendar.save on a CalDAV calendar is honest – a change reads the calendar again first (and
// stops when that fails), a guest is invited or the write is refused, a calendar address with a query gets the entry as a
// file of its own, and a message with an answer is never dropped silently. The real tool and the real CalDAV provider
// against a fake DAV session.
// Owns: checks of these four defects only. Never: a real calendar, network or secret vault.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent, MeetingInput, MeetingReply } from '../../../src/shared/model/calendar.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { CaldavCalendar } from '../../../src/runtime/calendar/sources/caldav/index.ts';
import { unfold } from '../../../src/runtime/calendar/sources/ics-parse.ts';
import type { ProviderDeps } from '../../../src/runtime/calendar/sources/provider.ts';
import type { SourceRecord } from '../../../src/runtime/calendar/sources/repo.ts';
import { cleanMeeting } from '../../../src/runtime/calendar/sources/writes.ts';

const NOW = Date.parse('2026-12-16T08:00Z');
const ME = 'me@example.org';
const SOURCE = { kind: 'caldav', id: 's' } as unknown as SourceRecord;
const ENTRY = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:x', 'DTSTAMP:20261215T000000Z', 'DTSTART:20261217T090000Z', 'DTEND:20261217T100000Z', 'SUMMARY:Trip', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
const INVITATION = ENTRY.replace('SUMMARY:Trip', `SUMMARY:Trip\r\nORGANIZER:mailto:host@example.org\r\nATTENDEE;RSVP=TRUE:mailto:${ME}`);
const CREATE = { action: 'create', title: 'Trip', start: '2026-12-17T09:00:00Z' };

function setup(options: { entry?: string; writeHref?: string; refresh?: boolean; whyNot?: string } = {}) {
  const entry = options.entry ?? ENTRY;
  const state = { server: 'https://calendar.example.org', calendars: ['/main/'], address: ME, writeHref: options.writeHref ?? '/main/' };
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  const provider = new CaldavCalendar({ s: { clock: { now: () => NOW } }, zone: () => 'UTC' } as unknown as ProviderDeps);
  const dav = { send: async (method: string, url: string, sent: { body?: string } = {}) => {
    calls.push({ method, url, body: sent.body });
    if (method === 'PUT') return { url, status: 204, text: '' };
    if (method === 'GET') return { url, status: 200, text: entry, etag: '"v1"' };
    return { url, status: 207, text: `<multistatus><response><href>/main/x.ics</href><propstat><prop><calendar-data><![CDATA[${entry}]]></calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>` };
  } };
  (provider as unknown as { session: () => Promise<unknown> }).session = async () => ({ state, dav });
  const written: CalendarEvent[] = [];
  let row: CalendarEvent | undefined;
  const asRow = (item: object) => ({ id: 'r', kind: 'event', ownerId: 'human', sourceId: 's', state: 'planned', readOnly: true, ...item }) as unknown as CalendarEvent;
  const calendarSources = {
    list: () => [SOURCE], writer: () => ({ source: SOURCE }), row: () => row, freshen: async () => undefined,
    whyNot: () => options.whyNot,
    refreshForWrite: async () => { calls.push({ method: 'REFRESH', url: '' }); return options.refresh ?? true; },
    putMeeting: async (_owner: string, input: MeetingInput, put: { rowId?: string }) => {
      written.push(asRow(await provider.put(SOURCE, cleanMeeting(input), put.rowId ? row : undefined)));
      return written.at(-1)!;
    },
    replyMeeting: async (_id: string, answer: MeetingReply, comment?: string) => {
      const item = await provider.reply(SOURCE, row!, answer, comment);
      return item && asRow(item);
    },
  };
  const ctx = { services: { calendar: {}, calendarSources, clock: { now: () => NOW }, settings: { get: () => ({ profile: { timezone: 'UTC' } }) } } } as unknown as ToolContext;
  const call = async (args: Record<string, unknown>) => {
    // The stored row of the entry, as a sync leaves it: connected rows are read only in the database.
    row = asRow((await provider.read(SOURCE, { from: NOW, to: NOW + 7 * 86_400_000 }, 'UTC') as { full: object[] }).full[0]);
    calls.length = 0;
    const tool = calendarTools.find((one) => one.name === 'calendar.save')!;
    const out = await tool.run((tool.shape?.({ id: 'r', ...args }) ?? args) as never, ctx); // the old `action` values go through shape, as in the registry
    const text = (out.content[0] as { text: string }).text;
    return { error: out.isError === true, text, data: out.isError ? undefined : JSON.parse(text) as Record<string, unknown> };
  };
  const puts = () => calls.filter((item) => item.method === 'PUT');
  const attendees = () => unfold(puts().at(-1)!.body!).filter((line) => line.startsWith('ATTENDEE'));
  return { call, calls, puts, attendees, written };
}

test('D: a change of a connected appointment reads its calendar first; a failed refresh writes nothing; an unwritable calendar keeps its own reason', async () => {
  const stale = setup({ refresh: false });
  const failed = await stale.call({ action: 'change', title: 'Budget' });
  assert.equal(failed.error, true, failed.text);
  assert.match(failed.text, /couldn't refresh/);
  assert.equal(stale.puts().length, 0);

  const fresh = setup();
  const done = await fresh.call({ action: 'change', title: 'Budget' });
  assert.equal(done.error, false, done.text);
  assert.deepEqual(fresh.calls.map((item) => item.method), ['REFRESH', 'GET', 'PUT']);

  const locked = setup({ refresh: false, whyNot: 'Holidays is read only.' });
  assert.equal((await locked.call({ action: 'change', title: 'Budget' })).text, 'Holidays is read only.');
  assert.deepEqual(locked.calls, []);
});

test('E: a guest with an apostrophe is invited; an address the writer cannot carry refuses the write instead of vanishing', async () => {
  const good = setup();
  const done = await good.call({ ...CREATE, with: ["O'Neil@example.org", "o'neil@example.org", ME] });
  assert.equal(done.error, false, done.text);
  assert.equal(good.attendees().length, 1, 'once, and not the organizer');
  assert.ok(good.attendees()[0].endsWith("mailto:o'neil@example.org"));

  const bad = setup();
  const refused = await bad.call({ ...CREATE, with: ['bob@example.org', 'a:b@example.org'] });
  assert.equal(refused.error, true, refused.text);
  assert.match(refused.text, /a:b@example\.org/);
  assert.equal(bad.puts().length, 0);
});

test('G: a calendar address with a query gets the new entry as a file under its path, the query kept', async () => {
  for (const writeHref of ['/events/?book=work', '/events?book=work', '/events/', '/events']) {
    const w = setup({ writeHref });
    const done = await w.call(CREATE);
    assert.equal(done.error, false, done.text);
    const url = new URL(w.puts()[0].url);
    assert.match(url.pathname, /^\/events\/autark-[0-9a-f-]+\.ics$/, writeHref);
    assert.equal(url.search, writeHref.includes('?') ? '?book=work' : '', writeHref);
    assert.equal(w.written[0].meeting!.ref, url.pathname + url.search, writeHref);
  }
});

test('I: a message with an answer that cannot go along is refused before anything is sent; a plain answer works', async () => {
  const late = setup({ entry: INVITATION });
  const refused = await late.call({ action: 'answer', answer: 'accepted', comment: 'Arriving late' });
  assert.equal(refused.error, true, refused.text);
  assert.match(refused.text, /without a comment/);
  assert.equal(late.puts().length, 0);

  const plain = setup({ entry: INVITATION });
  const done = await plain.call({ action: 'answer', answer: 'accepted', comment: '  ' });
  assert.equal(done.error, false, done.text);
  assert.ok(plain.puts()[0].body!.includes('PARTSTAT=ACCEPTED'));
});
