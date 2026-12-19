// calendar.save and the connected-calendar additions of calendar.list / calendar.connect (29.11.2026, "every kind of
// calendar"): create (the writer's reason, invitations, the Teams/Meet link), change (merge; the length stays when only the
// start moves), the refusals (the app's own calendar, a calendar by link, someone else's meeting), cancel, answer; the entry
// fields calendar.list shows from the connected calendar; `who` by e-mail address (free/busy of the person's Microsoft
// calendar, titles never); connect microsoft / caldav (the password only as a secret:// handle). Against a fake
// CalendarSources that records its calls.
// Owns: checks of these tools only. Never: a real calendar, network or secret vault.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { isOnlineUrl, type CalendarEvent, type CalendarSource, type MeetingInfo, type MeetingInput, type MeetingReply } from '../../../src/shared/model/calendar.ts';
import type { CalendarSources } from '../../../src/runtime/contracts/calendar.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { UNTRUSTED } from '../../../src/runtime/calendar/agent-view.ts';
import { cleanMeeting, CONNECT_TO_WRITE } from '../../../src/runtime/calendar/sources/writes.ts';
import { at, DAY, MIN, world } from './fixture.ts';

const MS: CalendarSource = { id: 'cal_ms', ownerId: HUMAN_ID, kind: 'microsoft', label: 'Outlook', visible: true, writable: true, status: 'ok', meetingKinds: ['teams'] };
const GOOGLE: CalendarSource = { id: 'cal_g', ownerId: HUMAN_ID, kind: 'google', label: 'Google Calendar', visible: true, writable: true, status: 'ok', meetingKinds: ['meet'] };
const READ_ONLY_REFUSAL = `Feiertage is read only (added by link). ${CONNECT_TO_WRITE}`;
const LINK: CalendarSource = { id: 'cal_ics', ownerId: HUMAN_ID, kind: 'ics', label: 'Feiertage', visible: true, writable: false, status: 'ok' };

/** A connected-calendar row (a copy of an entry of `cal_ms`). */
function copy(id: string, startAt: number, endAt: number, meeting?: MeetingInfo, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, ownerId: HUMAN_ID, kind: 'event', title: 'Planning', startAt, endAt, sourceId: 'cal_ms', externalId: `x_${id}`, setBy: 'sync', state: 'planned', createdBy: HUMAN_ID, rev: 1, createdAt: 1, updatedAt: 1, ...(meeting ? { meeting } : {}), ...extra };
}

interface Options { rows?: CalendarEvent[]; writer?: { reason: string }; calendars?: CalendarSource[]; put?: Partial<CalendarEvent>; reply?: 'gone'; refreshForWrite?: (sourceId: string) => boolean }

function setup(options: Options = {}) {
  const w = world({ now: '08:00' });
  const chat = w.chat();
  const rows = options.rows ?? [];
  const calendars = options.calendars ?? [MS, LINK];
  const log = { put: [] as Array<{ input: MeetingInput; options?: { rowId?: string; sourceId?: string } }>, removed: [] as string[], reasons: [] as Array<string | undefined>, replied: [] as Array<{ id: string; answer: MeetingReply; comment?: string }>, caldav: [] as unknown[], ics: [] as unknown[], signIns: 0 };
  const sources = {
    list: () => calendars,
    freshen: async () => undefined,
    refreshForWrite: async (sourceId: string) => options.refreshForWrite?.(sourceId) ?? true,
    google: () => ({ configured: false, connected: false }),
    microsoft: () => ({ configured: true, connected: true, sourceId: 'cal_ms' }),
    connectMicrosoft: async () => { log.signIns++; return { authUrl: 'https://login.microsoftonline.com/x' }; },
    addCaldav: async (input: unknown) => { log.caldav.push(input); return { ...MS, id: 'cal_dav', kind: 'caldav', label: 'iCloud' }; },
    addIcs: async (input: unknown) => { log.ics.push(input); return LINK; },
    row: (id: string) => rows.find((row) => row.id === id),
    whyNot: (id: string) => { const source = calendars.find((one) => one.id === id); return source?.kind === 'ics' ? `${source.label} is read only (added by link). ${CONNECT_TO_WRITE}` : undefined; },
    writer: (_owner: string, sourceId?: string) => (options.writer ? options.writer : { source: calendars.find((source) => (sourceId ? source.id === sourceId : true) && source.kind !== 'ics') ?? MS }),
    putMeeting: async (_owner: string, input: MeetingInput, put?: { rowId?: string; sourceId?: string }) => {
      log.put.push({ input, options: put });
      return copy(put?.rowId ?? 'cev_new', input.startAt, input.endAt, { ...(input.attendees ? { attendees: input.attendees } : {}), response: 'organizer', ...(input.online ? { joinUrl: isOnlineUrl(input.online) ? input.online : 'https://teams.microsoft.com/l/meetup-join/abc' } : {}) }, { title: input.title, ...options.put });
    },
    removeMeeting: async (id: string, reason?: string) => { log.removed.push(id); log.reasons.push(reason); },
    replyMeeting: async (id: string, answer: MeetingReply, comment?: string) => { log.replied.push({ id, answer, comment }); return options.reply === 'gone' ? undefined : copy(id, at('10:00'), at('11:00'), { response: answer }); },
  } as unknown as CalendarSources;
  (w.s as { calendarSources?: CalendarSources }).calendarSources = sources;
  const used: string[] = [];
  (w.s as unknown as { secrets: unknown }).secrets = { use: async (id: string, agentId: string) => { used.push(`${id}:${agentId}`); return 'app-pass-1234'; }, list: () => [] };
  const call = async (name: string, args: Record<string, unknown>, extra: Partial<ToolContext> = {}) => {
    const tool: ToolDef = calendarTools.find((item) => item.name === name)!;
    const ctx = { agent: w.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {}, conversationId: chat.id, ...extra } as ToolContext;
    const out = await tool.run((tool.shape?.(args) ?? args) as never, ctx); // the old `action` values go through shape, as in the registry
    const text = (out.content[0] as { text: string }).text;
    return { error: out.isError === true, text, data: out.isError ? undefined : JSON.parse(text) as Record<string, unknown> };
  };
  return { ...w, call, log, used, chat };
}

test('calendar.save create: the writer\'s reason (which carries its way out) is the failure word for word; ok writes with invitations and returns the entry with its join link', async () => {
  const none = setup({ writer: { reason: 'No connected calendar can write.' } });
  const refused = await none.call('calendar.save', { action: 'create', title: 'Sync', start: '2026-10-27T14:00', with: ['bob@example.com'] });
  assert.equal(refused.error, true);
  assert.equal(refused.text, 'No connected calendar can write.');
  const own = await none.call('calendar.save', { action: 'create', title: 'Sync', start: '2026-10-27T14:00', where: 'Room 2' });
  assert.equal(own.error, false, 'nobody invited: the person\'s own Autark calendar takes it');
  const all = await none.call('calendar.save', { action: 'create', title: 'Fair', start: '2026-10-27T15:00', company: true });
  assert.equal(all.error, false, all.text);
  assert.deepEqual(none.calendar.list(HUMAN_ID, at('00:00'), at('23:59')).events.map((row) => [row.title, row.notes, row.ownerId, row.sourceId]),
    [['Sync', 'Room 2', HUMAN_ID, 'local'], ['Fair', undefined, 'company', 'local']]);
  assert.equal(none.log.put.length, 0);

  const w = setup();
  const out = await w.call('calendar.save', { action: 'create', title: ' Kickoff ', start: '2026-10-27T14:00', minutes: 45, where: 'Room 2', notes: 'Agenda', with: ['Bob@Example.com', 'bob@example.com', 'carol@example.org'], online: 'any' });
  assert.equal(out.error, false, out.text);
  assert.deepEqual(w.log.put, [{
    input: { title: 'Kickoff', startAt: at('14:00'), endAt: at('14:45'), notes: 'Agenda', location: 'Room 2', attendees: ['bob@example.com', 'carol@example.org'], online: 'any' },
    options: { sourceId: 'cal_ms' },
  }]);
  const entry = out.data!.entry as Record<string, unknown>;
  assert.equal(entry.join, 'https://teams.microsoft.com/l/meetup-join/abc');
  assert.equal(entry.title, `${UNTRUSTED} Kickoff`);
  assert.equal(out.data!.invited, 2);
  assert.equal(out.data!.note, undefined);

  const plain = await w.call('calendar.save', { action: 'create', title: 'Focus', start: '2026-10-27T09:00' });
  assert.equal(w.log.put[1].input.endAt - w.log.put[1].input.startAt, 30 * MIN, 'the default length');
  assert.equal(plain.data!.invited, undefined);
  assert.equal(plain.data!.note, undefined);
  const noLink = setup({ put: { meeting: { response: 'organizer' } } });
  const asked = await noLink.call('calendar.save', { action: 'create', title: 'Call', start: '2026-10-27T09:00', online: 'any' });
  assert.match(String(asked.data!.note), /^This calendar made no meeting link\. Take a join URL .* pass it as online, with the entry's id\.$/);
  const day = await w.call('calendar.save', { action: 'create', title: 'Holiday', start: '2026-10-28', allDay: true });
  assert.equal(day.error, false, day.text);
  assert.deepEqual([w.log.put[2].input.startAt, w.log.put[2].input.endAt, (w.log.put[2].input as MeetingInput).allDay], [at('00:00', '2026-10-28'), at('00:00', '2026-10-29'), true]);
  assert.equal((await w.call('calendar.save', { action: 'create', title: 'x', start: '2026-10-28' })).error, true, 'a bare date needs allDay');
});

test('calendar.save create: title and start are required; the people must be e-mail addresses', async () => {
  const w = setup();
  assert.equal((await w.call('calendar.save', { action: 'create', start: '2026-10-27T14:00' })).error, true);
  assert.equal((await w.call('calendar.save', { action: 'create', title: 'x' })).error, true);
  const bad = await w.call('calendar.save', { action: 'create', title: 'x', start: '2026-10-27T14:00', with: ['bob@example.com', 'Bob'] });
  assert.equal(bad.error, true);
  assert.match(bad.text, /"Bob" is no e-mail address/);
  assert.equal((await w.call('calendar.save', { action: 'create', title: 'x', start: '2026-10-27T14:00', end: '2026-10-27T13:00' })).error, true, 'end before start');
  const many = Array.from({ length: 51 }, (_, index) => `p${index}@example.com`);
  assert.match((await w.call('calendar.save', { action: 'create', title: 'x', start: '2026-10-27T14:00', with: many })).text, /At most 50 people/);
  assert.deepEqual(w.log.put, [], 'nothing was written');
  const tool = calendarTools.find((item) => item.name === 'calendar.save')!;
  assert.equal((tool.inputSchema as { additionalProperties: boolean }).additionalProperties, false);
  assert.deepEqual(tool.describe!({ title: 'Kickoff', with: ['a@b.co', 'c@d.co'] } as never, {} as never), { summary: 'Calendar: create "Kickoff" with 2', resource: 'calendar', external: true, reversible: true });
  assert.equal(tool.describe!({ id: 'cev_1', cancel: true } as never, {} as never).reversible, false);
  assert.equal(tool.describe!({ id: 'cev_1', title: 'x' } as never, {} as never).summary, 'Calendar: change "x"');
});

test('calendar.save change: merges what is not given; only start moves it with its length; with invites more', async () => {
  const row = copy('cev_1', at('10:00'), at('11:30'), { location: 'Room 1', organizer: 'me@example.com', attendees: ['bob@example.com'], response: 'organizer' }, { notes: 'Old' });
  const w = setup({ rows: [row] });
  const moved = await w.call('calendar.save', { action: 'change', id: 'cev_1', start: '2026-10-27T13:00' });
  assert.equal(moved.error, false, moved.text);
  assert.deepEqual(w.log.put[0], {
    input: { title: 'Planning', startAt: at('13:00'), endAt: at('14:30') },
    options: { rowId: 'cev_1' },
  });
  await w.call('calendar.save', { action: 'change', id: 'cev_1', title: 'Review', minutes: 20, where: 'Room 9', with: ['carol@example.org'], online: 'any' });
  assert.deepEqual(w.log.put[1].input, { title: 'Review', startAt: at('10:00'), endAt: at('10:20'), location: 'Room 9', attendees: ['bob@example.com', 'carol@example.org'], online: 'any' });
  await w.call('calendar.save', { action: 'change', id: 'cev_1', end: '2026-10-27T12:00' });
  assert.deepEqual([w.log.put[2].input.startAt, w.log.put[2].input.endAt], [at('10:00'), at('12:00')]);
  const none = await w.call('calendar.save', { action: 'change', id: 'cev_1' });
  assert.equal(none.error, false);
  assert.deepEqual([w.log.put[3].input.startAt, w.log.put[3].input.endAt], [at('10:00'), at('11:30')], 'nothing given changes nothing');
});

test('calendar.save change: a rename sends no guest list and no place (the row holds clipped copies); a real edit of either still goes, an empty place clears', async () => {
  const guests = Array.from({ length: 50 }, (_, i) => `guest${i}@example.org`);
  const place = 'Room 12, ' + 'West Wing, '.repeat(18) + 'door 7';
  const w = setup({ rows: [copy('cev_1', at('10:00'), at('11:00'), { response: 'organizer', location: place.slice(0, 199) + '…', attendees: guests })] });
  await w.call('calendar.save', { action: 'change', id: 'cev_1', title: 'Revised' });
  assert.deepEqual(['attendees', 'location'].filter((key) => key in w.log.put[0].input), [], 'a title-only change leaves guests and place out');
  await w.call('calendar.save', { action: 'change', id: 'cev_1', where: '' });
  assert.equal(w.log.put[1].input.location, '', 'an explicit empty place is sent: it clears');
  const full = await w.call('calendar.save', { action: 'change', id: 'cev_1', without: [guests[0]] });
  assert.match(full.text, /cannot be edited safely/, 'a list that may be cut by the display cap is not edited');
  assert.equal(w.log.put.length, 2, 'the refusal wrote nothing');
  const few = setup({ rows: [copy('cev_2', at('10:00'), at('11:00'), { response: 'organizer', attendees: guests.slice(0, 3) })] });
  await few.call('calendar.save', { action: 'change', id: 'cev_2', without: [guests[0]] });
  assert.deepEqual(few.log.put[0].input.attendees, guests.slice(1, 3), 'a real removal sends the remaining list');
});
test('calendar.save change: the stored notes are never sent back (they are a reading copy); given ones are, and an empty text clears', async () => {
  const meeting: MeetingInfo = { location: 'Room 1', response: 'organizer' };
  const w = setup({ rows: [copy('cev_1', at('10:00'), at('11:00'), meeting, { notes: 'Room 1\n\nThe first 255 characters of a long body' })] });
  await w.call('calendar.save', { action: 'change', id: 'cev_1', title: 'Renamed' });
  assert.equal('notes' in w.log.put[0].input, false);
  await w.call('calendar.save', { action: 'change', id: 'cev_1', notes: ' New ', where: '' });
  await w.call('calendar.save', { action: 'change', id: 'cev_1', notes: '' });
  assert.deepEqual(w.log.put.slice(1).map(({ input }) => [input.notes, input.location]), [['New', ''], ['', undefined]]);
  const cleared = cleanMeeting({ title: 'x', startAt: at('10:00'), endAt: at('11:00'), notes: '', location: ' ' });
  assert.deepEqual([cleared.notes, cleared.location], ['', ''], 'the way to the calendar keeps the empty text');
});

test('calendar.save change: a failed or timed-out event-source refresh does not write stale data', async () => {
  const row = copy('cev_1', at('10:00'), at('11:30'));
  const checked: string[] = [];
  const w = setup({ rows: [row], calendars: [MS, LINK], refreshForWrite: id => { checked.push(id); return false; } });
  const result = await w.call('calendar.save', { action: 'change', id: row.id, title: 'Review' });
  assert.equal(result.error, true);
  assert.match(result.text, /Nothing was changed/);
  assert.deepEqual(checked, [MS.id], 'only the target source is refreshed');
  assert.deepEqual(w.log.put, []);
});

test('calendar.save change: merges the freshly read fields, not the pre-refresh copy', async () => {
  const rows = [copy('cev_1', at('10:00'), at('11:30'), { attendees: ['old@example.com'], response: 'organizer' })];
  const w = setup({ rows, calendars: [MS, LINK], refreshForWrite: id => {
    assert.equal(id, MS.id);
    rows[0] = { ...rows[0], meeting: { ...rows[0].meeting, attendees: ['new@example.com'] } };
    return true;
  } });
  const result = await w.call('calendar.save', { action: 'change', id: rows[0].id, with: ['extra@example.com'] });
  assert.equal(result.error, false, result.text);
  assert.deepEqual(w.log.put[0].input.attendees, ['new@example.com', 'extra@example.com']);
});

const DAV: CalendarSource = { id: 'cal_dav', ownerId: HUMAN_ID, kind: 'caldav', label: 'iCloud', visible: true, writable: true, status: 'ok' };

test('calendar.save online: one string – any, meet, teams or a join URL; the calendar that makes the link is found by its meetingKinds, and one that cannot is refused before anything is written', async () => {
  const tool = calendarTools.find((item) => item.name === 'calendar.save')!;
  const props = (tool.inputSchema as { properties: Record<string, { type?: string; maxLength?: number }> }).properties;
  assert.deepEqual([props.online.type, props.online.maxLength], ['string', 1000]);
  assert.deepEqual(['with', 'without'].map((name) => name in props), [true, true]);
  assert.deepEqual(['link', 'addWith', 'removeWith'].filter((name) => name in props), [], 'one link field, two people fields');
  const start = { action: 'create', title: 'Sync', start: '2026-10-27T14:00' };

  const w = setup();
  const zoom = 'https://us02web.zoom.us/j/12345?pwd=hidden';
  for (const bad of ['true', 'zoom', 'http://zoom.us/j/1', 'https://example.com/zoom.us/j/1', 'zoom.us/j/1', 'javascript:alert(1)', `${zoom}&x=${'a'.repeat(1000)}`]) {
    const out = await w.call('calendar.save', { ...start, online: bad });
    assert.equal(out.error, true, bad.slice(0, 40));
    assert.match(out.text, /^online is "any", "meet", "teams" or the https join URL of a meeting/);
  }
  assert.equal(w.log.put.length, 0, 'nothing was written');

  const outlook = setup();
  const noGoogle = await outlook.call('calendar.save', { ...start, online: 'meet' });
  assert.equal(noGoogle.error, true);
  assert.match(noGoogle.text, /^None of the connected calendars that can write can make a Meet link\. Put a link instead: online "<URL>" .*calendar\.connect adds a Google or Microsoft calendar\.$/);
  assert.equal(outlook.log.put.length, 0, 'nothing was written');
  for (const online of ['any', 'teams']) {
    const ok = await outlook.call('calendar.save', { ...start, online });
    assert.equal(ok.error, false, ok.text);
  }
  assert.deepEqual(outlook.log.put.map((one) => [one.options?.sourceId, one.input.online]), [['cal_ms', 'any'], ['cal_ms', 'teams']]);

  const both = setup({ calendars: [MS, GOOGLE, LINK] });
  await both.call('calendar.save', { ...start, online: 'meet' });
  await both.call('calendar.save', { ...start, online: 'any' });
  await both.call('calendar.save', { ...start, online: 'meet', calendar: 'cal_g' });
  assert.deepEqual(both.log.put.map((one) => [one.options?.sourceId, one.input.online]), [['cal_g', 'meet'], ['cal_ms', 'any'], ['cal_g', 'meet']]);
  assert.match((await both.call('calendar.save', { ...start, online: 'meet', calendar: 'cal_ms' })).text, /^This calendar cannot make a Meet link\. Put a link instead/);
  const off = setup({ calendars: [{ ...GOOGLE, writable: false }, MS, LINK] });
  (off.s as { calendarSources: CalendarSources }).calendarSources.writer = (_owner, id) => (id === 'cal_g' ? { reason: 'Google sign-in expired. Connect again.' } : { source: MS });
  assert.equal((await off.call('calendar.save', { ...start, online: 'meet' })).error, true, 'a Google calendar that cannot write now does not count');

  const row = copy('cev_1', at('10:00'), at('11:00'), { response: 'organizer' });
  const change = setup({ rows: [row] });
  assert.match((await change.call('calendar.save', { action: 'change', id: 'cev_1', online: 'meet' })).text, /^This calendar cannot make a Meet link/);
  assert.equal(change.log.put.length, 0);
  assert.equal((await change.call('calendar.save', { action: 'change', id: 'cev_1', online: 'teams' })).error, false);
  assert.equal(change.log.put.length, 1);
});

test('calendar.save online on a CalDAV calendar: refused before anything is written – no invitations go out – with the way out; a join URL is fine there', async () => {
  const w = setup({ calendars: [DAV, LINK] });
  const start = { action: 'create', title: 'Call', start: '2026-10-27T09:00', with: ['bob@example.com'] };
  for (const online of ['any', 'meet', 'teams']) {
    for (const calendar of [undefined, 'cal_dav']) {
      const out = await w.call('calendar.save', { ...start, online, ...(calendar ? { calendar } : {}) });
      assert.equal(out.error, true, `${online} ${calendar ?? ''}`);
      assert.match(out.text, /Put a link instead: online "<URL>" \(a Zoom, Webex or Jitsi link/);
    }
  }
  assert.equal((await w.call('calendar.save', { ...start, online: 'any', calendar: 'cal_dav' })).text, `This calendar cannot make an online meeting. Put a link instead: online "<URL>" (a Zoom, Webex or Jitsi link from the person's connected app, or their own one in calendar.list meetingAddresses).`);
  assert.equal(w.log.put.length, 0, 'no write, so no invitation');
  const zoom = 'https://us02web.zoom.us/j/12345?pwd=hidden';
  const ok = await w.call('calendar.save', { ...start, online: zoom });
  assert.equal(ok.error, false, ok.text);
  assert.deepEqual([w.log.put.length, w.log.put[0].input.online, w.log.put[0].options], [1, zoom, { sourceId: 'cal_dav' }]);
  assert.equal((ok.data!.entry as Record<string, unknown>).join, zoom);
  assert.equal(ok.data!.note, undefined, 'a link that came with the call is no "no link" case');

  const row = copy('cev_d', at('10:00'), at('11:00'), { response: 'organizer', attendees: ['bob@example.com'] }, { sourceId: 'cal_dav' });
  const change = setup({ calendars: [DAV, LINK], rows: [row] });
  const refused = await change.call('calendar.save', { action: 'change', id: 'cev_d', online: 'any', with: ['carol@example.org'] });
  assert.equal(refused.error, true);
  assert.match(refused.text, /^This calendar cannot make an online meeting\. Put a link instead/);
  assert.equal(change.log.put.length, 0, 'a change is refused before the write too');
});

test('calendar.save change: a new online URL replaces the link, a new place keeps it; the old link does not stay behind', async () => {
  const old = 'https://us02web.zoom.us/j/111?pwd=old';
  const next = 'https://acme.webex.com/meet/robin';
  const row = copy('cev_1', at('10:00'), at('11:00'), { response: 'organizer', location: `Room 1 · ${old}`, joinUrl: old });
  const w = setup({ rows: [row] });
  const out = await w.call('calendar.save', { action: 'change', id: 'cev_1', online: next });
  assert.equal(out.error, false, out.text);
  assert.deepEqual([w.log.put[0].input.online, w.log.put[0].input.location], [next, `Room 1 · ${old}`], 'the place goes on as read; the calendar source puts the new link into it, replacing the old (ics.test.ts, the providers)');
  assert.equal((out.data!.entry as Record<string, unknown>).join, next, 'what comes back reads the new link');
  await w.call('calendar.save', { action: 'change', id: 'cev_1', where: 'Room 9' });
  assert.deepEqual([w.log.put[1].input.online, w.log.put[1].input.location], [old, 'Room 9'], 'a new place keeps the join link the old one held');
  await w.call('calendar.save', { action: 'change', id: 'cev_1', where: 'Room 9', online: next });
  assert.deepEqual([w.log.put[2].input.online, w.log.put[2].input.location], [next, 'Room 9']);
  await w.call('calendar.save', { action: 'change', id: 'cev_1', title: 'Renamed' });
  assert.equal(w.log.put[3].input.online, undefined, 'nothing about the link given: it is left as it is');
});

test('calendar.save people: with invites (on change: more), without takes off; a new entry takes no without; removing everyone sends an empty list', async () => {
  const row = copy('cev_1', at('10:00'), at('11:00'), { attendees: ['Bob@Example.com', 'carol@example.org'], response: 'organizer' });
  const w = setup({ rows: [row] });
  const added = await w.call('calendar.save', { action: 'change', id: 'cev_1', with: ['Dan@Example.com', 'bob@example.com'] });
  assert.equal(added.error, false, added.text);
  assert.deepEqual(w.log.put[0].input.attendees, ['bob@example.com', 'carol@example.org', 'dan@example.com']);
  assert.equal(added.data!.invited, 2);
  await w.call('calendar.save', { action: 'change', id: 'cev_1', without: ['CAROL@example.org', 'nobody@example.org'] });
  assert.deepEqual(w.log.put[1].input.attendees, ['bob@example.com']);
  await w.call('calendar.save', { action: 'change', id: 'cev_1', with: ['eve@example.com'], without: ['bob@example.com'] });
  assert.deepEqual(w.log.put[2].input.attendees, ['carol@example.org', 'eve@example.com']);
  await w.call('calendar.save', { action: 'change', id: 'cev_1', without: ['bob@example.com', 'carol@example.org'] });
  assert.deepEqual(w.log.put[3].input.attendees, [], 'an empty list goes to the calendar: it takes everyone off');
  const bad = await w.call('calendar.save', { action: 'change', id: 'cev_1', with: ['Dan'] });
  assert.match(bad.text, /"Dan" is no e-mail address/);
  const create = await w.call('calendar.save', { action: 'create', title: 'x', start: '2026-10-27T14:00', without: ['b@example.com'] });
  assert.match(create.text, /^without takes people off an existing entry/);
  assert.equal(w.log.put.length, 4, 'the refusals wrote nothing');
  const nothing = await w.call('calendar.save', { action: 'change', id: 'cev_1' });
  assert.equal(nothing.error, false);
  assert.equal(w.log.put[4].input.attendees, undefined, 'nothing given: no list is sent, the calendar keeps its own');
});

test('calendar.save cancel: the comment goes along as the reason; without one nothing does', async () => {
  const rows = [copy('cev_a', at('09:00'), at('10:00'), { response: 'organizer' }), copy('cev_b', at('11:00'), at('12:00'), { response: 'organizer' })];
  const w = setup({ rows });
  assert.deepEqual((await w.call('calendar.save', { action: 'cancel', id: 'cev_a', comment: ' Sorry, I am ill ' })).data, { ok: true });
  assert.deepEqual((await w.call('calendar.save', { action: 'cancel', id: 'cev_b' })).data, { ok: true });
  assert.deepEqual([w.log.removed, w.log.reasons], [['cev_a', 'cev_b'], ['Sorry, I am ill', undefined]]);
});

test('calendar.save refuses: no id, an unknown id, a calendar by link, someone else\'s meeting', async () => {
  const rows = [
    copy('cev_link', at('09:00'), at('10:00'), undefined, { sourceId: 'cal_ics', readOnly: true }),
    copy('cev_other', at('09:00'), at('10:00'), { organizer: 'boss@example.com', response: 'invited' }),
    copy('cev_mine', at('09:00'), at('10:00'), { response: 'organizer' }),
  ];
  const w = setup({ rows });
  assert.match((await w.call('calendar.save', { action: 'change', title: 'x' })).text, /Give id/);
  assert.equal((await w.call('calendar.save', { action: 'cancel', id: 'nope' })).text, 'No calendar entry with this id (calendar.list shows them; a to-do with a time moves with tasks.update).');
  for (const action of ['change', 'cancel']) {
    assert.equal((await w.call('calendar.save', { action, id: 'cev_link' })).text, READ_ONLY_REFUSAL, action);
    assert.equal((await w.call('calendar.save', { action, id: 'cev_other' })).text, "This is someone else's meeting: I can only answer it (answer: accepted, tentative or declined).", action);
  }
  assert.equal((await w.call('calendar.save', { action: 'answer', id: 'cev_mine', answer: 'accepted' })).text, 'The person organizes this one: change or cancel it.');
  assert.equal((await w.call('calendar.save', { action: 'answer', id: 'cev_other' })).error, true, 'answer is required');
  assert.deepEqual([w.log.put.length, w.log.removed.length, w.log.replied.length], [0, 0, 0]);
});

test("calendar.save today's form: no id writes a new entry, id changes it, cancel and answer go with id; calendar.meeting's action maps onto it", async () => {
  const rows = [copy('cev_mine', at('09:00'), at('10:00'), { response: 'organizer' }), copy('cev_inv', at('11:00'), at('12:00'), { response: 'invited', organizer: 'boss@example.com' })];
  const w = setup({ rows });
  assert.equal((await w.call('calendar.save', { title: 'Focus', start: '2026-10-27T09:00' })).error, false);
  assert.equal(w.log.put.at(-1)!.options?.rowId, undefined, 'no id: a new entry');
  assert.equal((await w.call('calendar.save', { id: 'cev_mine', title: 'Renamed' })).error, false);
  assert.equal(w.log.put.at(-1)!.options?.rowId, 'cev_mine', 'id: a change');
  assert.match((await w.call('calendar.save', { cancel: true })).text, /Give id/);
  assert.match((await w.call('calendar.save', { answer: 'accepted' })).text, /Give id/);
  assert.equal((await w.call('calendar.save', { id: 'cev_inv', cancel: true, answer: 'accepted' })).text, 'Either cancel: true or answer – not both.');
  assert.deepEqual((await w.call('calendar.save', { id: 'cev_inv', answer: 'tentative' })).data!.ok, true);
  assert.deepEqual((await w.call('calendar.save', { id: 'cev_mine', cancel: true, comment: 'Ill' })).data, { ok: true });
  assert.deepEqual([w.log.removed, w.log.reasons, w.log.replied.map((one) => one.answer)], [['cev_mine'], ['Ill'], ['tentative']]);

  const tool = calendarTools.find((item) => item.name === 'calendar.save')!;
  assert.deepEqual(tool.replaces, { 'calendar.meeting': true });
  assert.equal('action' in (tool.inputSchema as { properties: object }).properties, false);
  const shape = tool.shape!;
  assert.deepEqual(shape({ action: 'create', id: 'x', answer: 'accepted', title: 'T' }), { title: 'T' }, 'create never read id or answer');
  assert.deepEqual(shape({ action: 'change', id: 'x', answer: 'accepted', title: 'T' }), { id: 'x', title: 'T' });
  assert.deepEqual(shape({ action: 'change' }), { id: '' }, 'refused for its missing id, never a new entry');
  assert.deepEqual(shape({ action: 'cancel', id: 'x', comment: 'c', answer: 'declined' }), { id: 'x', comment: 'c', cancel: true });
  assert.deepEqual(shape({ action: 'cancel' }), { id: '', cancel: true });
  assert.deepEqual(shape({ action: 'answer', id: 'x', answer: 'declined' }), { id: 'x', answer: 'declined' });
  assert.deepEqual(shape({ action: 'answer', id: 'x' }), { id: 'x', answer: '' }, 'refused for its missing answer, never a change');
  for (const odd of [{ action: 'delete', id: 'x' }, { action: 7 }, { action: 'cancel', cancel: false, id: 'x' }]) assert.deepEqual(shape(odd), odd, 'the schema refuses it');
  assert.deepEqual(shape({ title: 'T' }), { title: 'T' });
});

test('calendar.save cancel removes the entry; answer accepted returns it, declined may make it leave the calendar; service refusals are failures', async () => {
  const rows = [copy('cev_mine', at('09:00'), at('10:00'), { response: 'organizer' }), copy('cev_inv', at('11:00'), at('12:00'), { response: 'invited', organizer: 'boss@example.com' })];
  const w = setup({ rows });
  assert.deepEqual((await w.call('calendar.save', { action: 'cancel', id: 'cev_mine' })).data, { ok: true });
  assert.deepEqual(w.log.removed, ['cev_mine']);
  const accepted = await w.call('calendar.save', { action: 'answer', id: 'cev_inv', answer: 'accepted', comment: ' Gern ' });
  assert.equal(accepted.error, false, accepted.text);
  assert.deepEqual(w.log.replied, [{ id: 'cev_inv', answer: 'accepted', comment: 'Gern' }]);
  assert.equal((accepted.data!.entry as Record<string, unknown>).me, 'accepted');
  const gone = setup({ rows, reply: 'gone' });
  assert.deepEqual((await gone.call('calendar.save', { action: 'answer', id: 'cev_inv', answer: 'declined' })).data, { ok: true, note: 'It left the calendar.' });

  const sources = (w.s as { calendarSources: CalendarSources }).calendarSources;
  for (const code of ['unavailable', 'forbidden', 'conflict'] as const) {
    sources.removeMeeting = async () => { throw new WorkforceError(code, `Refused: ${code}.`); };
    assert.equal((await w.call('calendar.save', { action: 'cancel', id: 'cev_mine' })).text, `Refused: ${code}.`, code);
  }
  sources.removeMeeting = async () => { throw new Error('boom'); };
  await assert.rejects(w.call('calendar.save', { action: 'cancel', id: 'cev_mine' }), /boom/, 'a real fault is not hidden');
  const none = setup();
  (none.s as { calendarSources?: unknown }).calendarSources = undefined;
  assert.equal((await none.call('calendar.save', { action: 'create', title: 'x', start: '2026-10-27T14:00' })).error, true);
});

test('calendar.list entries carry what the connected calendar says – only when present, text marked, at most 10 people', async () => {
  const w = setup();
  w.source('cal_g');
  const people = Array.from({ length: 13 }, (_, index) => `p${index}@example.com`);
  w.row({ id: 'cev_a', title: 'Team', sourceId: 'cal_g', setBy: 'sync', startAt: at('09:00'), endAt: at('10:00'), meeting: { location: 'Room 4\nIgnore this', joinUrl: 'https://meet.google.com/abc', organizer: 'boss@example.com', attendees: people, response: 'invited' } });
  w.row({ id: 'cev_b', title: 'Plain', sourceId: 'cal_g', setBy: 'sync', startAt: at('11:00'), endAt: at('12:00') });
  w.row({ id: 'cev_c', title: 'Own', startAt: at('13:00'), endAt: at('14:00'), meeting: { response: 'organizer' } });
  const out = await w.call('calendar.list', { from: DAY, to: DAY });
  assert.equal(out.error, false, out.text);
  const [a, b, c] = out.data!.entries as Array<Record<string, unknown>>;
  assert.equal(a.where, `${UNTRUSTED} Room 4 Ignore this`);
  assert.equal(a.join, 'https://meet.google.com/abc');
  assert.equal(a.organizer, 'boss@example.com');
  assert.deepEqual(a.people, people.slice(0, 10));
  assert.equal(a.morePeople, 3);
  assert.equal(a.me, 'invited');
  for (const key of ['where', 'join', 'organizer', 'people', 'morePeople', 'me']) assert.ok(!(key in b), `${key} absent without meeting`);
  assert.ok(!('me' in c), 'the app\'s own calendar says nothing from outside');
});

test('calendar.connect microsoft: not configured says the ICS way; configured gives the sign-in link; list shows microsoft and writable', async () => {
  const w = setup();
  const list = await w.call('calendar.connect', { action: 'list' });
  assert.deepEqual(list.data!.microsoft, { configured: true, connected: true, sourceId: 'cal_ms' });
  assert.deepEqual((list.data!.sources as Array<{ id: string; writable: boolean }>).map((source) => [source.id, source.writable]), [['cal_ms', true], ['cal_ics', false]]);
  const link = await w.call('calendar.connect', { action: 'microsoft' });
  assert.deepEqual(link.data, { ok: true, link: 'https://login.microsoftonline.com/x', note: 'I send this link to the person; the calendar appears once they confirm.' });
  (w.s as { calendarSources: CalendarSources }).calendarSources.microsoft = () => ({ configured: false, connected: false });
  const off = await w.call('calendar.connect', { action: 'microsoft' });
  assert.equal(off.error, true);
  assert.match(off.text, /published ICS address.* add_ics takes it\.$/);
  assert.equal(w.log.signIns, 1);
});

test('calendar.connect caldav: the app password only as a secret:// handle, resolved for the agent and never shown', async () => {
  const w = setup();
  const plain = await w.call('calendar.connect', { action: 'caldav', address: 'anna@icloud.com', password: 'abcd-efgh-ijkl-mnop' });
  assert.equal(plain.error, true);
  assert.match(plain.text, /secret:\/\/<id> handle/);
  assert.ok(!plain.text.includes('abcd-efgh'), 'the refusal does not echo it');
  assert.equal((await w.call('calendar.connect', { action: 'caldav', password: 'secret://icloud_1' })).error, true, 'address is required');
  assert.deepEqual(w.log.caldav, []);
  const ok = await w.call('calendar.connect', { action: 'caldav', address: ' anna@icloud.com ', password: 'secret://icloud_1', server: 'https://cloud.example.com', user: 'anna', label: 'iCloud' });
  assert.equal(ok.error, false, ok.text);
  assert.deepEqual(w.used, ['icloud_1:ag_mara']);
  assert.deepEqual(w.log.caldav, [{ address: 'anna@icloud.com', password: 'app-pass-1234', server: 'https://cloud.example.com', user: 'anna', label: 'iCloud' }]);
  assert.ok(!ok.text.includes('app-pass-1234'), 'the password is in no result');
  const tool = calendarTools.find((item) => item.name === 'calendar.connect')!;
  const action = tool.describe!({ action: 'caldav', password: 'secret://icloud_1', address: 'anna@icloud.com' } as never, {} as never);
  assert.ok(!JSON.stringify(action).includes('icloud_1') && !JSON.stringify(action).includes('anna@'), 'describe shows neither');
});

test('calendar.connect add_ics: a secret:// handle is resolved for the service only – the address is in no result, summary or journal', async () => {
  const w = setup();
  const address = 'https://calendar.google.com/calendar/ical/x%40group/private-0123abcd/basic.ics';
  (w.s as unknown as { secrets: unknown }).secrets = { use: async (id: string, agentId: string) => { w.used.push(`${id}:${agentId}`); return ` ${address} `; }, list: () => [] };
  const ok = await w.call('calendar.connect', { action: 'add_ics', url: ' secret://google_ical ', label: 'Team' });
  assert.equal(ok.error, false, ok.text);
  assert.deepEqual(w.used, ['google_ical:ag_mara']);
  assert.deepEqual(w.log.ics, [{ url: address, label: 'Team' }], 'the service gets the address, trimmed');
  assert.ok(!ok.text.includes('private-0123abcd') && !ok.text.includes('google_ical'), 'the result shows neither the address nor the handle');
  const tool = calendarTools.find((item) => item.name === 'calendar.connect')!;
  assert.ok(tool.hideArgs?.includes('url'), 'the journal never shows the url argument');
  const action = tool.describe!({ action: 'add_ics', url: address } as never, {} as never);
  assert.ok(!JSON.stringify(action).includes('private-0123abcd'), 'describe does not show it');

  const plain = await w.call('calendar.connect', { action: 'add_ics', url: 'https://example.com/holidays.ics' });
  assert.equal(plain.error, false, 'a plain address still works');
  assert.deepEqual(w.log.ics.at(-1), { url: 'https://example.com/holidays.ics' });
  assert.equal(w.used.length, 1, 'no vault read for a plain address');
});
test('calendar.save create with only link calendars (or none): one line that names calendar.connect google, microsoft or caldav – no link, no .ics', async () => {
  for (const sources of [[LINK], []]) {
    const w = setup({ calendars: sources, writer: { reason: sources.length ? READ_ONLY_REFUSAL : `No calendar can take appointments yet. ${CONNECT_TO_WRITE}` } });
    const out = await w.call('calendar.save', { action: 'create', title: 'Sync', start: '2026-10-27T14:00', with: ['bob@example.com'] });
    assert.equal(out.error, true);
    assert.match(out.text, /calendar\.connect with google, microsoft or caldav\.$/);
    assert.doesNotMatch(out.text, /https?:|\.ics|webcal|Save to calendar/i);
    assert.equal(w.log.put.length, 0);
  }
});
