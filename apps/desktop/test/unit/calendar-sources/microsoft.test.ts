// 29.11.2026: the Microsoft provider (Outlook.com, Microsoft 365, Teams) against a fake Graph – the preset, the refused
// connect without a client (the ICS way), the browser consent through the shared island ending in a source with the
// account's address and meeting kind, a read with paging (all-day, declined, cancelled, Teams link, the person's
// answer), every calendar of the account with the main one's delta, a busy Graph (429 / 503 with Retry-After), writing (create with attendees and a Teams link, change, remove, accept / decline), free/busy with an
// unshared calendar, a stale access token refreshed once and a sign-in that is gone.
// Owns: checks of runtime/calendar/sources/microsoft/*.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import type { Landing, ProviderRead, ReadResult } from '../../../src/runtime/calendar/sources/provider.ts';
import { occurrenceOf } from '../../../src/runtime/calendar/sources/microsoft/graph-events.ts';
import { MICROSOFT_ICS_WAY, MICROSOFT_PRESET } from '../../../src/runtime/calendar/sources/microsoft/index.ts';
import { BUILT_IN_MICROSOFT_CLIENT_ID } from '../../../src/runtime/calendar/sources/built-in-clients.ts';
import { ReconnectNeeded } from '../../../src/runtime/calendar/sources/oauth-account.ts';
import { CLIENT, FULL_SCOPE, microsoftWorld, timed, until } from './microsoft-fake.ts';

const HOME = (w: ReturnType<typeof microsoftWorld>): ProviderRead => ({ window: { from: w.vienna('2026-10-17'), to: w.vienna('2026-12-23') }, zone: 'Europe/Vienna', mode: 'home' });
/** Every entry a read brought whole. */
const itemsOf = (read: ReadResult) => read.streams.flatMap((stream) => (stream.kind === 'snapshot' ? stream.items : []));
/** The entry a write left at Outlook. */
const written = async (landing: Promise<Landing>) => (await landing).upserts[0]!;
const row = (externalId: string, extra: Partial<CalendarEvent> = {}) => ({ externalId, ...extra }) as CalendarEvent;

async function connected() {
  const w = microsoftWorld();
  const { source } = await w.connect();
  return { w, source };
}

test('the preset asks for read/write on Graph; enough accepts either calendar scope with or without the prefix', () => {
  assert.deepEqual([MICROSOFT_PRESET.kind, MICROSOFT_PRESET.name, MICROSOFT_PRESET.label, MICROSOFT_PRESET.tokenHost, MICROSOFT_PRESET.revokeUrl, MICROSOFT_PRESET.scopeInTokenCalls],
    ['microsoft', 'Microsoft', 'Outlook', 'login.microsoftonline.com', undefined, true]);
  assert.deepEqual(MICROSOFT_PRESET.scopes, ['offline_access', 'User.Read', 'Calendars.ReadWrite']);
  assert.deepEqual(MICROSOFT_PRESET.params, { prompt: 'select_account' });
  assert.equal(MICROSOFT_PRESET.enough(['User.Read', 'calendars.readwrite']), true);
  assert.equal(MICROSOFT_PRESET.enough(['https://graph.microsoft.com/Calendars.Read']), true);
  assert.equal(MICROSOFT_PRESET.enough(['https://graph.microsoft.com/User.Read', 'openid']), false);
  assert.equal(MICROSOFT_PRESET.enough([]), false);
});

test('built in: with no app of the own Microsoft signs in with the Autark app; an own app wins; a refusal points at the own-app field', async () => {
  const built = microsoftWorld({ clientId: null });
  assert.equal(built.provider.clientId(), BUILT_IN_MICROSOFT_CLIENT_ID);
  assert.notEqual(BUILT_IN_MICROSOFT_CLIENT_ID, '');
  const { authUrl } = await built.connect();
  assert.equal(new URL(authUrl).searchParams.get('client_id'), BUILT_IN_MICROSOFT_CLIENT_ID);
  assert.equal(built.fake.tokenForms[0].get('client_secret'), null, 'a public client: no secret');
  assert.equal(microsoftWorld().provider.clientId(), CLIENT, 'the stored override wins');
  const refused = microsoftWorld({ clientId: null });
  const { authUrl: url } = await refused.provider.connect('human');
  refused.loopback.hit(`/?state=${encodeURIComponent(new URL(url).searchParams.get('state')!)}&error=access_denied`);
  await until(() => !refused.provider.waiting);
  assert.match(refused.provider.lastError ?? '', /^The sign-in was cancelled\. .*use your own Microsoft app: Settings › Calendar › Advanced\.$/);
});

for (const startWithOwn of [false, true]) {
  const change = startWithOwn ? 'own app → built-in' : 'built-in → own app';
  test(`Microsoft refresh uses the client of the consent after switching ${change}`, async () => {
    const w = microsoftWorld({ clientId: startWithOwn ? CLIENT : null });
    const first = await w.connect();
    const calendar = w.deps.s.settings.get().calendar!;
    if (startWithOwn) delete calendar.microsoftClientId;
    else calendar.microsoftClientId = CLIENT;
    const refresh = async (source: typeof first.source) => {
      const firstCall = w.fake.tokenForms.length;
      w.h.clock.advance(2 * 3_600_000);
      await w.provider.read(source, HOME(w));
      const calls = w.fake.tokenForms.slice(firstCall).filter((form) => form.get('grant_type') === 'refresh_token');
      assert.equal(calls.length, 1);
      return [calls[0].get('client_id'), calls[0].get('client_secret')];
    };
    const own = [CLIENT, null];
    const builtIn = [BUILT_IN_MICROSOFT_CLIENT_ID, null];
    assert.deepEqual(await refresh(first.source), startWithOwn ? own : builtIn, 'settings must not change the existing grant');
    const next = await w.connect();
    assert.equal(next.source.id, first.source.id);
    assert.deepEqual(await refresh(next.source), startWithOwn ? builtIn : own, 'fresh consent replaces the client and vault grant');
  });
}

test('without a client id (built-in apps off) connecting is refused with the ICS way; settings, a given id and the environment provide one', async () => {
  const off = { WORKFORCE_OAUTH_BUILT_IN: 'off' };
  const none = microsoftWorld({ clientId: null, env: off });
  assert.equal(none.provider.clientId(), undefined);
  await assert.rejects(none.provider.connect('human'), (error: Error) => error.message === MICROSOFT_ICS_WAY);
  assert.equal(none.loopback.isOpen(), false);
  assert.equal(microsoftWorld({ clientId: null, env: { ...off, WORKFORCE_MICROSOFT_CLIENT_ID: ' env-id ' } }).provider.clientId(), 'env-id');
  assert.equal(microsoftWorld({ env: { ...off, WORKFORCE_MICROSOFT_CLIENT_ID: 'env-id' } }).provider.clientId(), CLIENT, 'settings come first');
  const given = await none.provider.connect('human', 'given-id');
  assert.equal(new URL(given.authUrl).searchParams.get('client_id'), 'given-id');
  none.provider.stop();
});

test('the consent creates the source with the account address and Teams as its meeting kind; no secret is stored in the open', async () => {
  const w = microsoftWorld();
  const { authUrl, page, source } = await w.connect();
  const url = new URL(authUrl);
  assert.equal(`${url.origin}${url.pathname}`, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
  assert.deepEqual([url.searchParams.get('client_id'), url.searchParams.get('prompt'), url.searchParams.get('code_challenge_method')], [CLIENT, 'select_account', 'S256']);
  assert.equal(url.searchParams.get('scope'), 'offline_access User.Read Calendars.ReadWrite');
  assert.deepEqual(w.opened, [authUrl]);
  assert.equal(page.status, 200);
  const exchange = w.fake.tokenForms[0];
  assert.deepEqual([exchange.get('grant_type'), exchange.get('client_secret'), exchange.get('scope')], ['authorization_code', null, 'offline_access User.Read Calendars.ReadWrite']);
  assert.ok(w.verifierMatches(exchange, url.searchParams.get('code_challenge')!));
  assert.deepEqual([source.label, source.status, source.writable], ['Robin@Example.com', 'ok', true]);
  assert.deepEqual(w.repo.state(source.id), { clientId: CLIENT, scopes: FULL_SCOPE.split(' '), address: 'robin@example.com', meetingProvider: 'teamsForBusiness' });
  const rows = w.h.db.all<Record<string, unknown>>('SELECT * FROM calendar_sources');
  assert.equal(JSON.stringify(rows).includes('rt-1'), false);
  assert.equal(w.provider.waiting, false);
  assert.equal(w.provider.cannotWrite(source), undefined);
});

test('the meeting kind: the sign-in name when there is no mail; Teams for consumers; none when only unknown ones are allowed', async () => {
  const a = microsoftWorld();
  a.fake.mail = null; a.fake.allowedProviders = ['skypeForConsumer']; a.fake.defaultProvider = 'unknown';
  const first = await a.connect();
  assert.deepEqual([first.source.label, a.repo.state(first.source.id).address, a.repo.state(first.source.id).meetingProvider], ['robin@contoso.onmicrosoft.com', 'robin@contoso.onmicrosoft.com', 'skypeForConsumer']);
  const b = microsoftWorld();
  b.fake.allowedProviders = []; b.fake.defaultProvider = 'teamsForConsumer';
  assert.equal(b.repo.state((await b.connect()).source.id).meetingProvider, 'teamsForConsumer');
  const c = microsoftWorld();
  c.fake.allowedProviders = ['unknown']; c.fake.defaultProvider = 'unknown';
  assert.equal(c.repo.state((await c.connect()).source.id).meetingProvider, undefined);
});

test('read pages through the window and maps all-day, declined, cancelled, Teams links and the person\'s answers', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  fake.add(timed('team', '2026-10-26', '10:00', '11:00', { subject: 'Team sync', bodyPreview: 'Agenda', location: { displayName: 'Room 4' }, '@odata.etag': 'W/"1"',
    onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/x' }, isOnlineMeeting: true, organizer: { emailAddress: { address: 'boss@example.com' } },
    attendees: [{ emailAddress: { address: 'robin@example.com' } }, { emailAddress: { address: 'kim@example.com' } }], responseStatus: { response: 'tentativelyAccepted' } }));
  fake.add({ id: 'holiday', subject: 'Nationalfeiertag', isAllDay: true, start: { dateTime: '2026-10-26T00:00:00.0000000' }, end: { dateTime: '2026-10-27T00:00:00.0000000' }, isOrganizer: true });
  fake.add(timed('declined', '2026-10-27', '10:00', '11:00', { responseStatus: { response: 'declined' } }));
  fake.add(timed('cancelled', '2026-10-27', '12:00', '13:00', { isCancelled: true }));
  fake.add(timed('mine', '2026-10-28', '08:00', '09:00', { isOrganizer: true, onlineMeetingUrl: 'http://insecure.example/x', responseStatus: { response: 'organizer' } }));
  fake.add(timed('open', '2026-10-29', '08:00', '09:00', { responseStatus: { response: 'none' } }));
  fake.add(timed('far', '2027-06-01', '08:00', '09:00'));
  const byId = new Map(itemsOf(await provider.read(source, HOME(w))).map((one) => [one.externalId, one]));
  assert.deepEqual([...byId.keys()].sort(), ['holiday', 'mine', 'open', 'team'], 'declined, cancelled and out-of-window entries are none');
  assert.equal(fake.apiCalls().filter((call) => call === 'GET /me/calendarView').length, 3, 'six in the window: three pages of two');
  assert.equal(fake.calls.find((call) => call.url.includes('/calendarView?'))!.headers.prefer, 'outlook.timezone="UTC", outlook.body-content-type="text"');
  const team = byId.get('team')!;
  assert.deepEqual([team.title, team.notes, team.etag, team.startAt, team.endAt], ['Team sync', 'Agenda', 'W/"1"', w.vienna('2026-10-26', '10:00'), w.vienna('2026-10-26', '11:00')]);
  assert.deepEqual(team.meeting, { location: 'Room 4', joinUrl: 'https://teams.microsoft.com/l/meetup-join/x', organizer: 'boss@example.com', attendees: ['robin@example.com', 'kim@example.com'], response: 'tentative' });
  const holiday = byId.get('holiday')!;
  assert.deepEqual([holiday.allDay, holiday.startAt, holiday.endAt, holiday.meeting], [true, w.vienna('2026-10-26'), w.vienna('2026-10-27'), { response: 'organizer' }]);
  assert.deepEqual(byId.get('mine')!.meeting, { response: 'organizer' }, 'an http link is no join link');
  assert.deepEqual(byId.get('open')!.meeting, { response: 'invited' });
});

test('put creates an entry with attendees and a Teams link; the answer is the entry as Outlook has it', async () => {
  const { w, source } = await connected();
  const entry = await written(w.provider.put(source, { title: 'Review', startAt: w.vienna('2026-10-30', '14:00'), endAt: w.vienna('2026-10-30', '15:00'), notes: 'Slides', location: 'HQ', attendees: ['kim@example.com'], online: 'any' }));
  const [sent] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual([sent.subject, sent.body, sent.isAllDay, sent.start, sent.end, sent.location, sent.attendees, sent.isOnlineMeeting, sent.onlineMeetingProvider], [
    'Review', { contentType: 'text', content: 'Slides' }, false, { dateTime: '2026-10-30T13:00:00', timeZone: 'UTC' }, { dateTime: '2026-10-30T14:00:00', timeZone: 'UTC' },
    { displayName: 'HQ' }, [{ emailAddress: { address: 'kim@example.com' }, type: 'required' }], true, 'teamsForBusiness']);
  assert.deepEqual([entry.title, entry.startAt, entry.endAt, entry.meeting?.response, entry.meeting?.attendees], ['Review', w.vienna('2026-10-30', '14:00'), w.vienna('2026-10-30', '15:00'), 'organizer', ['kim@example.com']]);
  assert.match(entry.meeting!.joinUrl!, /^https:\/\/teams\.microsoft\.com\//);
  assert.ok(entry.etag);
  const plain = await written(w.provider.put(source, { title: 'Lunch', startAt: w.vienna('2026-10-30', '12:00'), endAt: w.vienna('2026-10-30', '13:00') }));
  const [, second] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual([second.attendees, second.isOnlineMeeting, plain.meeting?.joinUrl], [undefined, undefined, undefined], 'no attendees, no link unless asked');
});

test('put all-day writes the local dates; a change patches the entry and keeps its link', async () => {
  const { w, source } = await connected();
  const day = await written(w.provider.put(source, { title: 'Offsite', startAt: w.vienna('2026-11-02'), endAt: w.vienna('2026-11-03'), allDay: true }));
  const [sent] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual([sent.isAllDay, sent.start, sent.end], [true, { dateTime: '2026-11-02T00:00:00', timeZone: 'UTC' }, { dateTime: '2026-11-03T00:00:00', timeZone: 'UTC' }]);
  assert.deepEqual([day.allDay, day.startAt, day.endAt], [true, w.vienna('2026-11-02'), w.vienna('2026-11-03')]);
  const made = await written(w.provider.put(source, { title: 'Call', startAt: w.vienna('2026-11-04', '09:00'), endAt: w.vienna('2026-11-04', '09:30'), online: 'any' }));
  const changed = await written(w.provider.put(source, { title: 'Call (moved)', startAt: w.vienna('2026-11-04', '10:00'), endAt: w.vienna('2026-11-04', '10:30'), online: 'any' }, row(made.externalId, { meeting: made.meeting })));
  const [patch] = w.fake.bodies('PATCH', `/me/events/${made.externalId}`);
  assert.deepEqual([patch.subject, patch.start.dateTime, patch.isOnlineMeeting], ['Call (moved)', '2026-11-04T09:00:00', undefined], 'its link is not asked for again');
  assert.deepEqual([changed.externalId, changed.title, changed.startAt, changed.meeting?.joinUrl], [made.externalId, 'Call (moved)', w.vienna('2026-11-04', '10:00'), made.meeting?.joinUrl]);
});

test('a personal account (no Teams for work): isOnlineMeeting goes without a provider; a link that comes back is read, none comes back as no link', async () => {
  const personal = microsoftWorld();
  personal.fake.allowedProviders = ['skypeForConsumer']; personal.fake.defaultProvider = 'unknown';
  const source = (await personal.connect()).source;
  const times = { startAt: personal.vienna('2026-11-04', '09:00'), endAt: personal.vienna('2026-11-04', '09:30') };
  const none = await written(personal.provider.put(source, { title: 'Call', ...times, online: 'any' }));
  const [sent] = personal.fake.bodies('POST', '/me/events');
  assert.deepEqual([sent.isOnlineMeeting, 'onlineMeetingProvider' in sent, none.meeting?.joinUrl], [true, false, undefined], 'asked for without a provider; this fake gave no link');
  personal.fake.linkWithoutProvider = true;
  const some = await written(personal.provider.put(source, { title: 'Call 2', ...times, online: 'teams' }));
  assert.match(some.meeting!.joinUrl!, /^https:\/\/teams\.microsoft\.com\//);
  assert.equal('onlineMeetingProvider' in personal.fake.bodies('POST', '/me/events')[1], false);
  const work = await connected();
  await work.w.provider.put(work.source, { title: 'Call', ...times, online: 'any' });
  assert.equal(work.w.fake.bodies('POST', '/me/events')[0].onlineMeetingProvider, 'teamsForBusiness', 'a work account still names Teams');
});

test('a join URL in online goes into the place only; no online meeting is asked for; the read finds it again', async () => {
  const { w, source } = await connected();
  const zoom = 'https://us02web.zoom.us/j/12345?pwd=hidden';
  const times = { startAt: w.vienna('2026-11-04', '09:00'), endAt: w.vienna('2026-11-04', '09:30') };
  const entry = await written(w.provider.put(source, { title: 'Zoom call', ...times, notes: 'Agenda', online: zoom }));
  const [sent] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual([sent.location, sent.body.content, sent.isOnlineMeeting], [{ displayName: zoom }, 'Agenda', undefined]);
  assert.equal(entry.meeting?.joinUrl, zoom, 'read back from the place');
  await w.provider.put(source, { title: 'With place', ...times, location: 'Room 4', online: zoom });
  const [, second] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual(second.location, { displayName: `Room 4 · ${zoom}` }, 'a given place stays; the link is added to it');
  assert.deepEqual(occurrenceOf({ id: 'x', start: { dateTime: '2026-11-04T08:00:00.0000000' }, bodyPreview: `Join: ${zoom}.` }, 'Europe/Vienna')!.meeting, { joinUrl: zoom }, 'or from the start of the notes');
  assert.equal(occurrenceOf({ id: 'y', start: { dateTime: '2026-11-04T08:00:00.0000000' }, onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/n' }, location: { displayName: zoom } }, 'Europe/Vienna')!.meeting?.joinUrl,
    'https://teams.microsoft.com/l/meetup-join/n', 'a native link comes first');
});

test('delete and cancel are disabled, even with a current ETag: Graph ignores the precondition', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  fake.add(timed('a', '2026-11-05', '10:00', '11:00'));
  const current = row('a', { etag: fake.events.get('a')!['@odata.etag'], meeting: { attendees: ['kim@example.com'] } });
  await assert.rejects(provider.remove(source, current), { code: 'forbidden' });
  await assert.rejects(provider.remove(source, current, { reason: 'Sick, sorry' }), { code: 'forbidden' });
  assert.equal(fake.events.has('a'), true);
  assert.equal(fake.apiCalls().some((call) => /^(DELETE |POST .*\/cancel)/.test(call)), false);
});

test('reply accepts or declines and tells the organizer', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  fake.add(timed('b', '2026-11-05', '12:00', '13:00'));
  fake.add(timed('c', '2026-11-05', '14:00', '15:00'));
  const accepted = await provider.reply(source, row('b'), 'accepted', 'See you');
  assert.deepEqual(fake.bodies('POST', '/me/events/b/accept'), [{ sendResponse: true, comment: 'See you' }]);
  assert.equal(accepted.upserts[0]!.meeting?.response, 'accepted');
  assert.equal((await provider.reply(source, row('b'), 'tentative')).upserts[0]!.meeting?.response, 'tentative');
  assert.deepEqual(fake.bodies('POST', '/me/events/b/tentativelyAccept'), [{ sendResponse: true }]);
  assert.deepEqual(await provider.reply(source, row('c'), 'declined'), { calendarId: 'primary', upserts: [], removals: ['c'] });
  assert.deepEqual(fake.bodies('POST', '/me/events/c/decline'), [{ sendResponse: true }]);
  await assert.rejects(provider.reply(source, row('gone'), 'accepted'), /not in the Outlook calendar/);
});

test('free/busy asks in batches of 20; an error schedule is "unknown", free items are no busy time', async () => {
  const { w, source } = await connected();
  const from = w.vienna('2026-11-06', '08:00');
  const to = w.vienna('2026-11-06', '18:00');
  w.fake.schedules.set('kim@example.com', { scheduleId: 'kim@example.com', scheduleItems: [
    { status: 'busy', start: { dateTime: '2026-11-06T09:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-11-06T10:00:00.0000000', timeZone: 'UTC' } },
    { status: 'free', start: { dateTime: '2026-11-06T11:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-11-06T12:00:00.0000000', timeZone: 'UTC' } },
    { status: 'tentative', start: { dateTime: '2026-11-06T13:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-11-06T14:00:00.0000000', timeZone: 'UTC' } }] });
  w.fake.schedules.set('lee@other.com', { scheduleId: 'lee@other.com', error: { responseCode: 'ErrorMailRecipientNotFound' } });
  const result = await w.provider.freeBusy(source, ['Kim@Example.com', 'lee@other.com', 'free@example.com'], from, to);
  assert.deepEqual(result, [
    { address: 'Kim@Example.com', busy: [{ startAt: Date.parse('2026-11-06T09:00:00Z'), endAt: Date.parse('2026-11-06T10:00:00Z') }, { startAt: Date.parse('2026-11-06T13:00:00Z'), endAt: Date.parse('2026-11-06T14:00:00Z') }] },
    { address: 'lee@other.com', unknown: 'Their calendar does not share free/busy with this account.' },
    { address: 'free@example.com', busy: [] }]);
  const many = Array.from({ length: 45 }, (_, i) => `p${i}@example.com`);
  assert.equal((await w.provider.freeBusy(source, many, from, to)).length, 45);
  assert.equal(w.fake.bodies('POST', '/me/calendar/getSchedule').map((body) => body.schedules.length).join(','), '3,20,20,5');
});

test('a stale access token is refreshed once; a sign-in that is gone needs a new consent', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  fake.add(timed('a', '2026-10-26', '10:00', '11:00'));
  fake.validAccess = new Set(); // the held token went stale
  assert.equal(itemsOf(await provider.read(source, HOME(w))).length, 1);
  const refreshes = fake.tokenForms.filter((form) => form.get('grant_type') === 'refresh_token');
  assert.equal(refreshes.length, 1);
  assert.deepEqual([refreshes[0].get('client_id'), refreshes[0].get('client_secret'), refreshes[0].get('scope')], [CLIENT, null, 'offline_access User.Read Calendars.ReadWrite']);
  assert.equal(fake.apiCalls().filter((call) => call === 'GET /me/calendars').length, 2, 'one 401, one retry');
  fake.rejectAll = true;
  await assert.rejects(provider.read(source, HOME(w)), (error: Error) => error instanceof ReconnectNeeded && error.message === 'Microsoft sign-in expired. Connect again.');
  fake.rejectAll = false;
  fake.validAccess = new Set();
  fake.refreshError = 'invalid_grant';
  await assert.rejects(provider.put(source, { title: 'x', startAt: 1, endAt: 2 }), ReconnectNeeded);
  assert.equal(w.provider.cannotWrite({ ...source, status: 'reconnect' }), 'Microsoft sign-in expired. Connect again.');
});

test('cannotWrite names a read-only connection; a failure is a user-safe sentence; disconnect forgets the access token', async () => {
  const w = microsoftWorld();
  w.fake.grantedScope = 'https://graph.microsoft.com/User.Read https://graph.microsoft.com/Calendars.Read';
  const { source } = await w.connect();
  assert.equal(w.provider.cannotWrite(source), 'Outlook was connected read only. Connect it again to allow writing.');
  const fine = await connected();
  assert.equal(fine.w.provider.cannotWrite(fine.source), undefined);
  fine.w.fake.down = true;
  await assert.rejects(fine.w.provider.read(fine.source, HOME(fine.w)), (error: Error) => error.message === 'Outlook is busy. Try again in a moment.');
  fine.w.fake.down = false;
  await fine.w.provider.disconnect(fine.source);
  const before = fine.w.fake.tokenForms.length;
  await fine.w.provider.read(fine.source, HOME(fine.w));
  assert.equal(fine.w.fake.tokenForms.length, before + 1, 'the forgotten access token is fetched again');
});

test('429 and 503 ask the scheduler to slow down, for as long as Retry-After says, on reads and writes', async () => {
  const { w, source } = await connected();
  const busy = (wait: number | undefined) => (error: unknown) => error instanceof WorkforceError && error.code === 'rate_limited' && error.retryAfterMs === wait && !error.message.includes('secret');
  for (const status of [429, 503] as const) {
    for (const retryAfter of [7, undefined]) {
      w.fake.throttle = { status, retryAfter };
      const wait = retryAfter === undefined ? undefined : retryAfter * 1000;
      await assert.rejects(w.provider.read(source, HOME(w)), busy(wait), `read ${status}`);
      await assert.rejects(w.provider.put(source, { title: 'x', startAt: w.vienna('2026-11-04', '09:00'), endAt: w.vienna('2026-11-04', '10:00') }), busy(wait), `write ${status}`);
    }
  }
});

test('a personal account: Outlook names an alias as the owner of the person\'s calendars, they are theirs all the same', async () => {
  const { w, source } = await connected();
  const alias = 'outlook_0001@outlook.com';
  w.fake.mainOwner = alias;
  w.fake.calendars = [{ id: 'AAMk-trips', name: 'Trips', canEdit: true, owner: alias }, { id: 'AAMk-team', name: 'Team', canEdit: true, owner: 'boss@example.com' }];
  const read = await w.provider.read(source, HOME(w));
  assert.deepEqual(read.calendars!.map((one) => [one.id, one.access]), [['primary', 'owner'], ['AAMk-trips', 'owner'], ['AAMk-team', 'writer']]);
});

test('every calendar of the account is read; the delta of the main one says "unchanged", the others are read whole; a write goes to the calendar named', async () => {
  const { w, source } = await connected();
  const { fake, provider, repo } = w;
  fake.calendars = [{ id: 'AAMk-team', name: 'Team', canEdit: true, owner: 'boss@example.com' }, { id: 'AAMk-holidays', name: 'Holidays', canEdit: false, owner: 'holidays@example.com' }];
  fake.add(timed('a', '2026-10-26', '10:00', '11:00'));
  fake.add(timed('t', '2026-10-27', '10:00', '11:00'), 'AAMk-team');
  const held = () => w.h.db.all<{ calendar_id: string; external_id: string }>('SELECT calendar_id, external_id FROM calendar_events WHERE source_id = ? ORDER BY calendar_id, external_id', [source.id])
    .map((one) => `${one.calendar_id}:${one.external_id}`);
  const sync = async () => {
    const read = await provider.read(source, HOME(w));
    w.deps.rows.apply(source, read, HOME(w));
    return read;
  };
  const views = () => fake.apiCalls().filter((call) => call === 'GET /me/calendarView').length;
  const shape = (read: ReadResult) => read.streams.map((stream) => [stream.calendarId, stream.kind]);

  const first = await sync();
  assert.deepEqual(first.calendars!.map((one) => [one.id, one.access, one.writable]), [['primary', 'owner', true], ['AAMk-team', 'writer', true], ['AAMk-holidays', 'reader', false]]);
  assert.deepEqual(shape(first), [['primary', 'snapshot'], ['AAMk-team', 'snapshot'], ['AAMk-holidays', 'snapshot']]);
  assert.deepEqual(held(), ['AAMk-team:t', 'primary:a']);
  assert.ok(repo.stream(source.id, 'primary')?.cursor, 'the main calendar keeps its delta link');
  assert.equal(repo.stream(source.id, 'AAMk-team')?.cursor, undefined);

  const before = views();
  assert.deepEqual(shape(await sync()), [['primary', 'unchanged'], ['AAMk-team', 'snapshot'], ['AAMk-holidays', 'snapshot']]);
  assert.equal(views(), before, 'nothing changed: the main calendar is not read');
  assert.deepEqual(held(), ['AAMk-team:t', 'primary:a']);

  fake.add(timed('b', '2026-10-28', '10:00', '11:00'));
  assert.equal(shape(await sync())[0]![1], 'snapshot');
  assert.deepEqual(held(), ['AAMk-team:t', 'primary:a', 'primary:b']);

  fake.deltaExpired = true;
  fake.events.delete('b');
  assert.equal(shape(await sync())[0]![1], 'snapshot', 'a delta link Outlook no longer takes: read whole');
  assert.deepEqual(held(), ['AAMk-team:t', 'primary:a']);

  const made = await provider.put(source, { title: 'Planning', startAt: w.vienna('2026-10-29', '10:00'), endAt: w.vienna('2026-10-29', '11:00') }, undefined, { calendarId: 'AAMk-team' });
  assert.equal(made.calendarId, 'AAMk-team');
  assert.equal(fake.bodies('POST', '/me/calendars/AAMk-team/events').length, 1);
  w.deps.rows.land(source, made);
  assert.deepEqual(held(), [`AAMk-team:${made.upserts[0]!.externalId}`, 'AAMk-team:t', 'primary:a'].sort());
});

test('a change refuses a version that moved on in Outlook; nothing is overwritten', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  const made = await written(provider.put(source, { title: 'Call', startAt: w.vienna('2026-11-04', '09:00'), endAt: w.vienna('2026-11-04', '09:30') }));
  const stale = row(made.externalId, { etag: 'W/"old"', title: 'Call', startAt: made.startAt, endAt: made.endAt });
  await assert.rejects(provider.put(source, { title: 'Mine', startAt: made.startAt, endAt: made.endAt }, stale), { code: 'conflict' });
  assert.equal(fake.events.get(made.externalId)!.subject, 'Call');
  const patch = fake.calls.find((call) => call.method === 'PATCH')!;
  assert.equal(patch.headers['if-match'], 'W/"old"');
});

test('a create that is tried again with its clientId makes one entry', async () => {
  const { w, source } = await connected();
  const meeting = { title: 'Once', startAt: w.vienna('2026-11-04', '09:00'), endAt: w.vienna('2026-11-04', '09:30') };
  const first = await written(w.provider.put(source, meeting, undefined, { clientId: 'draft-1' }));
  const again = await written(w.provider.put(source, meeting, undefined, { clientId: 'draft-1' }));
  assert.equal(again.externalId, first.externalId);
  assert.equal(w.fake.events.size, 1);
});

test('a series: all dates move in the zone it was made in, across the clock change; one date is changed alone', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  const utc = (date: string, time: string) => ({ dateTime: `${date}T${time}:00.0000000`, timeZone: 'UTC' });
  // 10:00 in Vienna every week: 08:00 UTC in summer time, 09:00 UTC after 25.10.
  fake.add({ id: 'series', subject: 'Standup', originalStartTimeZone: 'W. Europe Standard Time', start: utc('2026-10-20', '08:00'), end: utc('2026-10-20', '09:00'), '@odata.etag': 'W/"m"' });
  fake.add({ id: 'date-2', subject: 'Standup', seriesMasterId: 'series', start: utc('2026-10-27', '09:00'), end: utc('2026-10-27', '10:00'), '@odata.etag': 'W/"d"' });
  const date = row('date-2', { seriesId: 'series', etag: 'W/"d"', title: 'Standup', startAt: w.vienna('2026-10-27', '10:00'), endAt: w.vienna('2026-10-27', '11:00') });
  const landing = await provider.put(source, { title: 'Standup', startAt: w.vienna('2026-10-27', '09:00'), endAt: w.vienna('2026-10-27', '10:00') }, date, { scope: 'all' });
  const [patch] = fake.bodies('PATCH', '/me/events/series');
  assert.deepEqual(patch, {
    start: { dateTime: '2026-10-20T09:00:00', timeZone: 'W. Europe Standard Time' },
    end: { dateTime: '2026-10-20T10:00:00', timeZone: 'W. Europe Standard Time' }, isAllDay: false,
  }, 'the wall time of the first date moves, so every date keeps it across the clock change');
  assert.equal(fake.calls.find((call) => call.method === 'PATCH')!.headers['if-match'], 'W/"m"');
  assert.deepEqual([landing.upserts.map((one) => one.externalId), landing.reread], [['date-2'], true]);
  await assert.rejects(provider.put(source, { title: 'Standup', startAt: w.vienna('2026-10-28', '10:00'), endAt: w.vienna('2026-10-28', '11:00') }, date, { scope: 'all' }), { code: 'bad_request' });

  // one date: only that instance is patched
  await provider.put(source, { title: 'Standup, short', startAt: date.startAt, endAt: date.endAt }, date, { scope: 'this' });
  assert.deepEqual(fake.bodies('PATCH', '/me/events/date-2'), [{ subject: 'Standup, short' }]);
  assert.equal(fake.bodies('PATCH', '/me/events/series').length, 1);

});

test('a Teams meeting keeps its notes: new ones are refused, the rest can change', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  const made = await written(provider.put(source, { title: 'Call', startAt: w.vienna('2026-11-04', '09:00'), endAt: w.vienna('2026-11-04', '09:30'), online: 'any' }));
  const current = row(made.externalId, { title: 'Call', startAt: made.startAt, endAt: made.endAt, etag: made.etag, meeting: made.meeting });
  await assert.rejects(provider.put(source, { title: 'Call', startAt: made.startAt, endAt: made.endAt, notes: 'new' }, current), { code: 'bad_request' });
  assert.equal(fake.bodies('PATCH', `/me/events/${made.externalId}`).length, 0);
});
