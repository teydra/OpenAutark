// calendar.meeting and the connected-calendar additions of calendar.list / calendar.connect (29.11.2026, "every kind of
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
import type { CalendarEvent, CalendarSource, FreeBusy, MeetingInfo, MeetingInput, MeetingReply } from '../../../src/shared/model/calendar.ts';
import type { CalendarSources } from '../../../src/runtime/contracts/calendar.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { UNTRUSTED } from '../../../src/runtime/calendar/agent-view.ts';
import { at, DAY, MIN, world } from './fixture.ts';

const MS: CalendarSource = { id: 'cal_ms', ownerId: HUMAN_ID, kind: 'microsoft', label: 'Outlook', visible: true, writable: true, status: 'ok', meetingKinds: ['teams'] };
const GOOGLE: CalendarSource = { id: 'cal_g', ownerId: HUMAN_ID, kind: 'google', label: 'Google Calendar', visible: true, writable: true, status: 'ok', meetingKinds: ['meet'] };
const LINK: CalendarSource = { id: 'cal_ics', ownerId: HUMAN_ID, kind: 'ics', label: 'Feiertage', visible: true, writable: false, status: 'ok' };

/** A connected-calendar row (a copy of an entry of `cal_ms`). */
function copy(id: string, startAt: number, endAt: number, meeting?: MeetingInfo, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, ownerId: HUMAN_ID, kind: 'event', title: 'Planning', startAt, endAt, sourceId: 'cal_ms', externalId: `x_${id}`, setBy: 'sync', state: 'planned', createdBy: HUMAN_ID, rev: 1, createdAt: 1, updatedAt: 1, ...(meeting ? { meeting } : {}), ...extra };
}

interface Options { rows?: CalendarEvent[]; writer?: { reason: string }; calendars?: CalendarSource[]; freeBusy?: (addresses: readonly string[]) => FreeBusy[]; put?: Partial<CalendarEvent>; reply?: 'gone' }

function setup(options: Options = {}) {
  const w = world({ now: '08:00' });
  const chat = w.chat();
  const rows = options.rows ?? [];
  const calendars = options.calendars ?? [MS, LINK];
  const log = { put: [] as Array<{ input: MeetingInput; options?: { rowId?: string; sourceId?: string } }>, removed: [] as string[], reasons: [] as Array<string | undefined>, replied: [] as Array<{ id: string; answer: MeetingReply; comment?: string }>, caldav: [] as unknown[], ics: [] as unknown[], freeBusy: [] as string[][], signIns: 0 };
  const sources = {
    list: () => calendars,
    google: () => ({ configured: false, connected: false }),
    microsoft: () => ({ configured: true, connected: true, sourceId: 'cal_ms' }),
    connectMicrosoft: async () => { log.signIns++; return { authUrl: 'https://login.microsoftonline.com/x' }; },
    addCaldav: async (input: unknown) => { log.caldav.push(input); return { ...MS, id: 'cal_dav', kind: 'caldav', label: 'iCloud' }; },
    addIcs: async (input: unknown) => { log.ics.push(input); return LINK; },
    row: (id: string) => rows.find((row) => row.id === id),
    writer: (_owner: string, sourceId?: string) => (options.writer ? options.writer : { source: calendars.find((source) => source.id === sourceId && source.kind !== 'ics') ?? MS }),
    putMeeting: async (_owner: string, input: MeetingInput, put?: { rowId?: string; sourceId?: string }) => {
      log.put.push({ input, options: put });
      return copy(put?.rowId ?? 'cev_new', input.startAt, input.endAt, { ...(input.attendees ? { attendees: input.attendees } : {}), response: 'organizer', ...(input.online ? { joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc' } : {}), ...(input.link ? { joinUrl: input.link } : {}) }, { title: input.title, ...options.put });
    },
    removeMeeting: async (id: string, reason?: string) => { log.removed.push(id); log.reasons.push(reason); },
    replyMeeting: async (id: string, answer: MeetingReply, comment?: string) => { log.replied.push({ id, answer, comment }); return options.reply === 'gone' ? undefined : copy(id, at('10:00'), at('11:00'), { response: answer }); },
    freeBusy: async (_owner: string, addresses: readonly string[]) => { log.freeBusy.push([...addresses]); return options.freeBusy ? options.freeBusy(addresses) : addresses.map((address) => ({ address, unknown: 'No calendar tells.' })); },
  } as unknown as CalendarSources;
  (w.s as { calendarSources?: CalendarSources }).calendarSources = sources;
  const used: string[] = [];
  (w.s as unknown as { secrets: unknown }).secrets = { use: async (id: string, agentId: string) => { used.push(`${id}:${agentId}`); return 'app-pass-1234'; }, list: () => [] };
  const call = async (name: string, args: Record<string, unknown>, extra: Partial<ToolContext> = {}) => {
    const tool: ToolDef = calendarTools.find((item) => item.name === name)!;
    const ctx = { agent: w.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {}, conversationId: chat.id, ...extra } as ToolContext;
    const out = await tool.run(args as never, ctx);
    const text = (out.content[0] as { text: string }).text;
    return { error: out.isError === true, text, data: out.isError ? undefined : JSON.parse(text) as Record<string, unknown> };
  };
  return { ...w, call, log, used, chat };
}

test('calendar.meeting create: the writer\'s reason is a failure with the way out; ok writes with invitations and returns the entry with its join link', async () => {
  const none = setup({ writer: { reason: 'No connected calendar can write.' } });
  const refused = await none.call('calendar.meeting', { action: 'create', title: 'Sync', start: '2026-10-27T14:00' });
  assert.equal(refused.error, true);
  assert.match(refused.text, /^No connected calendar can write\. calendar\.connect connects Outlook, Google or iCloud; for the person's own work block use tasks\.add\.$/);

  const w = setup();
  const out = await w.call('calendar.meeting', { action: 'create', title: ' Kickoff ', start: '2026-10-27T14:00', minutes: 45, where: 'Room 2', notes: 'Agenda', with: ['Bob@Example.com', 'bob@example.com', 'carol@example.org'], online: true });
  assert.equal(out.error, false, out.text);
  assert.deepEqual(w.log.put, [{
    input: { title: 'Kickoff', startAt: at('14:00'), endAt: at('14:45'), notes: 'Agenda', location: 'Room 2', attendees: ['bob@example.com', 'carol@example.org'], online: true },
    options: { sourceId: 'cal_ms' },
  }]);
  const entry = out.data!.entry as Record<string, unknown>;
  assert.equal(entry.join, 'https://teams.microsoft.com/l/meetup-join/abc');
  assert.equal(entry.title, `${UNTRUSTED} Kickoff`);
  assert.equal(out.data!.invited, 2);
  assert.equal(out.data!.note, undefined);

  const plain = await w.call('calendar.meeting', { action: 'create', title: 'Focus', start: '2026-10-27T09:00' });
  assert.equal(w.log.put[1].input.endAt - w.log.put[1].input.startAt, 30 * MIN, 'the default length');
  assert.equal(plain.data!.invited, undefined);
  assert.equal(plain.data!.note, undefined);
  const noLink = setup({ put: { meeting: { response: 'organizer' } } });
  const asked = await noLink.call('calendar.meeting', { action: 'create', title: 'Call', start: '2026-10-27T09:00', online: true });
  assert.match(String(asked.data!.note), /^This calendar made no meeting link\. Take a join URL .* pass it as link \(action change\)\.$/);
  const day = await w.call('calendar.meeting', { action: 'create', title: 'Holiday', start: '2026-10-28', allDay: true });
  assert.equal(day.error, false, day.text);
  assert.deepEqual([w.log.put[2].input.startAt, w.log.put[2].input.endAt, (w.log.put[2].input as MeetingInput).allDay], [at('00:00', '2026-10-28'), at('00:00', '2026-10-29'), true]);
  assert.equal((await w.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-28' })).error, true, 'a bare date needs allDay');
});

test('calendar.meeting create: title and start are required; the people must be e-mail addresses', async () => {
  const w = setup();
  assert.equal((await w.call('calendar.meeting', { action: 'create', start: '2026-10-27T14:00' })).error, true);
  assert.equal((await w.call('calendar.meeting', { action: 'create', title: 'x' })).error, true);
  const bad = await w.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T14:00', with: ['bob@example.com', 'Bob'] });
  assert.equal(bad.error, true);
  assert.match(bad.text, /"Bob" is no e-mail address/);
  assert.equal((await w.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T14:00', end: '2026-10-27T13:00' })).error, true, 'end before start');
  const many = Array.from({ length: 51 }, (_, index) => `p${index}@example.com`);
  assert.match((await w.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T14:00', with: many })).text, /At most 50 people/);
  assert.deepEqual(w.log.put, [], 'nothing was written');
  const tool = calendarTools.find((item) => item.name === 'calendar.meeting')!;
  assert.equal((tool.inputSchema as { additionalProperties: boolean }).additionalProperties, false);
  assert.deepEqual(tool.describe!({ action: 'create', title: 'Kickoff', with: ['a@b.co', 'c@d.co'] } as never, {} as never), { summary: 'Calendar: create "Kickoff" with 2', resource: 'calendar', external: true, reversible: true });
  assert.equal(tool.describe!({ action: 'cancel' } as never, {} as never).reversible, false);
});

test('calendar.meeting change: merges what is not given; only start moves it with its length; with replaces the list', async () => {
  const row = copy('cev_1', at('10:00'), at('11:30'), { location: 'Room 1', organizer: 'me@example.com', attendees: ['bob@example.com'], response: 'organizer' }, { notes: 'Old' });
  const w = setup({ rows: [row] });
  const moved = await w.call('calendar.meeting', { action: 'change', id: 'cev_1', start: '2026-10-27T13:00' });
  assert.equal(moved.error, false, moved.text);
  assert.deepEqual(w.log.put[0], {
    input: { title: 'Planning', startAt: at('13:00'), endAt: at('14:30'), notes: 'Old', location: 'Room 1', attendees: ['bob@example.com'] },
    options: { rowId: 'cev_1' },
  });
  await w.call('calendar.meeting', { action: 'change', id: 'cev_1', title: 'Review', minutes: 20, where: 'Room 9', with: ['carol@example.org'], online: true });
  assert.deepEqual(w.log.put[1].input, { title: 'Review', startAt: at('10:00'), endAt: at('10:20'), notes: 'Old', location: 'Room 9', attendees: ['carol@example.org'], online: true });
  await w.call('calendar.meeting', { action: 'change', id: 'cev_1', end: '2026-10-27T12:00' });
  assert.deepEqual([w.log.put[2].input.startAt, w.log.put[2].input.endAt], [at('10:00'), at('12:00')]);
  const none = await w.call('calendar.meeting', { action: 'change', id: 'cev_1' });
  assert.equal(none.error, false);
  assert.deepEqual([w.log.put[3].input.startAt, w.log.put[3].input.endAt], [at('10:00'), at('11:30')], 'nothing given changes nothing');
});

test('calendar.meeting online: the schema takes true or "meet" / "teams"; a kind goes to the first calendar of that kind that can write, else a refusal with the way out', async () => {
  const tool = calendarTools.find((item) => item.name === 'calendar.meeting')!;
  const props = (tool.inputSchema as { properties: Record<string, { anyOf?: unknown; maxLength?: number }> }).properties;
  assert.deepEqual(props.online.anyOf, [{ type: 'boolean' }, { type: 'string', enum: ['meet', 'teams'] }]);
  assert.equal(props.link.maxLength, 1000);
  const start = { action: 'create', title: 'Sync', start: '2026-10-27T14:00' };

  const outlook = setup();
  const noGoogle = await outlook.call('calendar.meeting', { ...start, online: 'meet' });
  assert.equal(noGoogle.error, true);
  assert.match(noGoogle.text, /^online "meet" needs a connected Google calendar that can write\. calendar\.connect adds one; or use online true .* link with a Zoom\/Webex\/Jitsi URL\.$/);
  assert.equal(outlook.log.put.length, 0, 'nothing was written');
  const teams = await outlook.call('calendar.meeting', { ...start, online: 'teams' });
  assert.equal(teams.error, false, teams.text);
  assert.deepEqual([outlook.log.put[0].options, outlook.log.put[0].input.online], [{ sourceId: 'cal_ms' }, 'teams']);

  const both = setup({ calendars: [MS, GOOGLE, LINK] });
  await both.call('calendar.meeting', { ...start, online: 'meet' });
  await both.call('calendar.meeting', { ...start, online: true });
  assert.deepEqual(both.log.put.map((one) => [one.options?.sourceId, one.input.online]), [['cal_g', 'meet'], ['cal_ms', true]], 'true keeps the old way: the default calendar');
  assert.match((await both.call('calendar.meeting', { ...start, online: 'meet', calendar: 'cal_ms' })).text, /needs a connected Google calendar that can write \(the calendar named is none\)/);
  const off = setup({ calendars: [{ ...GOOGLE, writable: false }, MS, LINK] });
  (off.s as { calendarSources: CalendarSources }).calendarSources.writer = (_owner, id) => (id === 'cal_g' ? { reason: 'Google sign-in expired. Connect again.' } : { source: MS });
  assert.equal((await off.call('calendar.meeting', { ...start, online: 'meet' })).error, true, 'a Google calendar that cannot write now does not count');

  const row = copy('cev_1', at('10:00'), at('11:00'), { response: 'organizer' });
  const change = setup({ rows: [row] });
  assert.match((await change.call('calendar.meeting', { action: 'change', id: 'cev_1', online: 'meet' })).text, /^This entry is not in a Google calendar/);
  assert.equal((await change.call('calendar.meeting', { action: 'change', id: 'cev_1', online: 'teams' })).error, false);
  assert.equal(change.log.put.length, 1);
});

test('calendar.meeting link: only the https join URL of a meeting service, not with online; it goes on with the entry and reads back as the join link', async () => {
  const w = setup();
  const start = { action: 'create', title: 'Zoom', start: '2026-10-27T14:00' };
  const zoom = 'https://us02web.zoom.us/j/12345?pwd=abc';
  for (const bad of ['http://zoom.us/j/1', 'https://example.com/zoom.us/j/1', 'zoom.us/j/1', 'javascript:alert(1)', `${zoom}&x=${'a'.repeat(1000)}`]) {
    const out = await w.call('calendar.meeting', { ...start, link: bad });
    assert.equal(out.error, true, bad.slice(0, 40));
    assert.match(out.text, /^link must be the https join URL of a meeting/);
  }
  for (const online of [true, 'meet', 'teams']) assert.match((await w.call('calendar.meeting', { ...start, link: zoom, online })).text, /^Give online .* or link .*, not both/, String(online));
  assert.equal(w.log.put.length, 0, 'nothing was written');
  const ok =await w.call('calendar.meeting', { ...start, link: ` ${zoom} `, where: 'Online', online: false });
  assert.equal(ok.error, false, ok.text);
  assert.deepEqual(w.log.put[0].input.link, zoom);
  assert.equal(w.log.put[0].input.online, undefined);
  assert.equal((ok.data!.entry as Record<string, unknown>).join, zoom);
  assert.equal(ok.data!.note, undefined, 'a link that came with the call is no "no link" case');
  const row = copy('cev_1', at('10:00'), at('11:00'), { response: 'organizer', location: 'Room 1' });
  const later = setup({ rows: [row] });
  await later.call('calendar.meeting', { action: 'change', id: 'cev_1', link: zoom });
  assert.deepEqual([later.log.put[0].input.link, later.log.put[0].input.location], [zoom, 'Room 1']);
});

test('calendar.meeting change: addWith / removeWith edit the list; with + a delta, or a delta on create, is refused; removing everyone sends an empty list', async () => {
  const row = copy('cev_1', at('10:00'), at('11:00'), { attendees: ['Bob@Example.com', 'carol@example.org'], response: 'organizer' });
  const w = setup({ rows: [row] });
  const added = await w.call('calendar.meeting', { action: 'change', id: 'cev_1', addWith: ['Dan@Example.com', 'bob@example.com'] });
  assert.equal(added.error, false, added.text);
  assert.deepEqual(w.log.put[0].input.attendees, ['bob@example.com', 'carol@example.org', 'dan@example.com']);
  assert.equal(added.data!.invited, 2);
  await w.call('calendar.meeting', { action: 'change', id: 'cev_1', removeWith: ['CAROL@example.org', 'nobody@example.org'] });
  assert.deepEqual(w.log.put[1].input.attendees, ['bob@example.com']);
  await w.call('calendar.meeting', { action: 'change', id: 'cev_1', addWith: ['eve@example.com'], removeWith: ['bob@example.com'] });
  assert.deepEqual(w.log.put[2].input.attendees, ['carol@example.org', 'eve@example.com']);
  await w.call('calendar.meeting', { action: 'change', id: 'cev_1', removeWith: ['bob@example.com', 'carol@example.org'] });
  assert.deepEqual(w.log.put[3].input.attendees, [], 'an empty list goes to the calendar: it takes everyone off');
  await w.call('calendar.meeting', { action: 'change', id: 'cev_1', with: [] });
  assert.deepEqual(w.log.put[4].input.attendees, []);
  assert.deepEqual(w.log.put.length, 5);
  const both = await w.call('calendar.meeting', { action: 'change', id: 'cev_1', with: ['a@example.com'], addWith: ['b@example.com'] });
  assert.match(both.text, /^Give with \(the whole list\) or addWith \/ removeWith/);
  const bad = await w.call('calendar.meeting', { action: 'change', id: 'cev_1', addWith: ['Dan'] });
  assert.match(bad.text, /"Dan" is no e-mail address/);
  const create = await w.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T14:00', addWith: ['b@example.com'] });
  assert.match(create.text, /^addWith \/ removeWith change the list of an existing entry/);
  assert.equal(w.log.put.length, 5, 'the refusals wrote nothing');
  const nothing = await w.call('calendar.meeting', { action: 'change', id: 'cev_1' });
  assert.equal(nothing.error, false);
  assert.deepEqual(w.log.put[5].input.attendees, ['Bob@Example.com', 'carol@example.org'], 'nothing given: the list is kept as the calendar has it');
});

test('calendar.meeting cancel: the comment goes along as the reason; without one nothing does', async () => {
  const rows = [copy('cev_a', at('09:00'), at('10:00'), { response: 'organizer' }), copy('cev_b', at('11:00'), at('12:00'), { response: 'organizer' })];
  const w = setup({ rows });
  assert.deepEqual((await w.call('calendar.meeting', { action: 'cancel', id: 'cev_a', comment: ' Sorry, I am ill ' })).data, { ok: true });
  assert.deepEqual((await w.call('calendar.meeting', { action: 'cancel', id: 'cev_b' })).data, { ok: true });
  assert.deepEqual([w.log.removed, w.log.reasons], [['cev_a', 'cev_b'], ['Sorry, I am ill', undefined]]);
});

test('calendar.meeting refuses: no id, an unknown id, the app\'s own calendar, a calendar by link, someone else\'s meeting', async () => {
  const rows = [
    copy('cev_local', at('09:00'), at('10:00'), undefined, { sourceId: 'local' }),
    copy('cev_link', at('09:00'), at('10:00'), undefined, { sourceId: 'cal_ics', readOnly: true }),
    copy('cev_other', at('09:00'), at('10:00'), { organizer: 'boss@example.com', response: 'invited' }),
    copy('cev_mine', at('09:00'), at('10:00'), { response: 'organizer' }),
  ];
  const w = setup({ rows });
  assert.match((await w.call('calendar.meeting', { action: 'change', title: 'x' })).text, /Give id/);
  assert.equal((await w.call('calendar.meeting', { action: 'cancel', id: 'nope' })).text, 'No calendar entry with this id (calendar.list shows them).');
  for (const action of ['change', 'cancel']) {
    assert.match((await w.call('calendar.meeting', { action, id: 'cev_local' })).text, /^This entry is in Autark's own calendar: a to-do with a time moves with tasks\.update/, action);
    assert.equal((await w.call('calendar.meeting', { action, id: 'cev_link' })).text, 'This calendar is read only (added by link).', action);
    assert.equal((await w.call('calendar.meeting', { action, id: 'cev_other' })).text, "This is someone else's meeting: answer it (action answer).", action);
  }
  assert.equal((await w.call('calendar.meeting', { action: 'answer', id: 'cev_mine', answer: 'accepted' })).text, 'The person organizes this one: change or cancel it.');
  assert.equal((await w.call('calendar.meeting', { action: 'answer', id: 'cev_other' })).error, true, 'answer is required');
  assert.deepEqual([w.log.put.length, w.log.removed.length, w.log.replied.length], [0, 0, 0]);
});

test('calendar.meeting cancel removes the entry; answer accepted returns it, declined may make it leave the calendar; service refusals are failures', async () => {
  const rows = [copy('cev_mine', at('09:00'), at('10:00'), { response: 'organizer' }), copy('cev_inv', at('11:00'), at('12:00'), { response: 'invited', organizer: 'boss@example.com' })];
  const w = setup({ rows });
  assert.deepEqual((await w.call('calendar.meeting', { action: 'cancel', id: 'cev_mine' })).data, { ok: true });
  assert.deepEqual(w.log.removed, ['cev_mine']);
  const accepted = await w.call('calendar.meeting', { action: 'answer', id: 'cev_inv', answer: 'accepted', comment: ' Gern ' });
  assert.equal(accepted.error, false, accepted.text);
  assert.deepEqual(w.log.replied, [{ id: 'cev_inv', answer: 'accepted', comment: 'Gern' }]);
  assert.equal((accepted.data!.entry as Record<string, unknown>).me, 'accepted');
  const gone = setup({ rows, reply: 'gone' });
  assert.deepEqual((await gone.call('calendar.meeting', { action: 'answer', id: 'cev_inv', answer: 'declined' })).data, { ok: true, note: 'It left the calendar.' });

  const sources = (w.s as { calendarSources: CalendarSources }).calendarSources;
  for (const code of ['unavailable', 'forbidden', 'conflict'] as const) {
    sources.removeMeeting = async () => { throw new WorkforceError(code, `Refused: ${code}.`); };
    assert.equal((await w.call('calendar.meeting', { action: 'cancel', id: 'cev_mine' })).text, `Refused: ${code}.`, code);
  }
  sources.removeMeeting = async () => { throw new Error('boom'); };
  await assert.rejects(w.call('calendar.meeting', { action: 'cancel', id: 'cev_mine' }), /boom/, 'a real fault is not hidden');
  const none = setup();
  (none.s as { calendarSources?: unknown }).calendarSources = undefined;
  assert.equal((await none.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T14:00' })).error, true);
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

test('calendar.list who by e-mail address: busy from the person\'s calendar (never titles); unknown is unreachable; gaps use it', async () => {
  const w = setup({ freeBusy: (addresses) => addresses.map((address) => (address.startsWith('bob') ? { address, busy: [{ startAt: at('10:00'), endAt: at('11:00') }] } : { address, unknown: 'Only Outlook / Microsoft 365 calendars tell this.' })) });
  const out = await w.call('calendar.list', { from: DAY, to: DAY, who: ['Bob@Example.com', 'carol@example.org'] });
  assert.equal(out.error, false, out.text);
  const members = out.data!.members as Array<Record<string, unknown>>;
  assert.deepEqual(members[0], { who: 'bob@example.com', name: 'bob@example.com', busy: [{ start: new Date(at('10:00')).toISOString(), end: new Date(at('11:00')).toISOString(), when: 'Tue 27 Oct 2026, 10:00–11:00' }] });
  assert.deepEqual(members[1], { who: 'carol@example.org', name: 'carol@example.org', unreachable: 'Only Outlook / Microsoft 365 calendars tell this.' });
  assert.deepEqual(w.log.freeBusy.map((list) => list.length), [1, 1]);
  const gaps = await w.call('calendar.list', { from: DAY, to: DAY, who: ['human', 'bob@example.com'], minutes: 60 });
  assert.equal(gaps.error, false, gaps.text);
  const free = (gaps.data!.free as Array<{ free: Array<{ when: string }> }>)[0].free.map((gap) => gap.when);
  assert.ok(free.length > 0 && !free.some((when) => when.includes('10:30')), `bob is busy 10-11: ${free.join(' | ')}`);
  const lone = setup();
  (lone.s as { calendarSources?: unknown }).calendarSources = undefined;
  const none = await lone.call('calendar.list', { from: DAY, to: DAY, who: 'bob@example.com' });
  assert.match((none.data!.members as Array<{ unreachable: string }>)[0].unreachable, /No connected calendar here tells other people's free\/busy/);
  assert.match((await w.call('calendar.list', { who: 'bob' })).text, /bob is no person or room/);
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