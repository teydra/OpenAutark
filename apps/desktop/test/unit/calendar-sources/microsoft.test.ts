// 29.11.2026: the Microsoft provider (Outlook.com, Microsoft 365, Teams) against a fake Graph – the preset, the refused
// connect without a client (the ICS way), the browser consent through the shared island ending in a source with the
// account's address and meeting kind, a full read with paging (all-day, declined, cancelled, Teams link, the person's
// answer), writing (create with attendees and a Teams link, change, remove, accept / decline), free/busy with an
// unshared calendar, a stale access token refreshed once and a sign-in that is gone.
// Owns: checks of runtime/calendar/sources/microsoft/*.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { occurrenceOf } from '../../../src/runtime/calendar/sources/microsoft/graph-events.ts';
import { MICROSOFT_ICS_WAY, MICROSOFT_PRESET } from '../../../src/runtime/calendar/sources/microsoft/index.ts';
import { BUILT_IN_MICROSOFT_CLIENT_ID } from '../../../src/runtime/calendar/sources/built-in-clients.ts';
import { ReconnectNeeded } from '../../../src/runtime/calendar/sources/oauth-account.ts';
import { CLIENT, FULL_SCOPE, microsoftWorld, timed, until } from './microsoft-fake.ts';

const WINDOW = (w: ReturnType<typeof microsoftWorld>) => ({ from: w.vienna('2026-10-17'), to: w.vienna('2026-12-23') });
const row = (externalId: string, extra: Partial<CalendarEvent> = {}) => ({ externalId, ...extra }) as CalendarEvent;

async function connected() {
  const w = microsoftWorld();
  const { source } = await w.connect();
  return { w, source };
}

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
      await w.provider.read(source, WINDOW(w), 'Europe/Vienna');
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
  const result = await provider.read(source, WINDOW(w), 'Europe/Vienna');
  assert.ok('full' in result);
  const byId = new Map(result.full.map((one) => [one.externalId, one]));
  assert.deepEqual([...byId.keys()].sort(), ['holiday', 'mine', 'open', 'team'], 'declined, cancelled and out-of-window entries are none');
  assert.equal(fake.apiCalls().filter((call) => call.includes('calendarView')).length, 3, 'six in the window: three pages of two');
  assert.equal(fake.calls.find((call) => call.url.includes('calendarView'))!.headers.prefer, 'outlook.timezone="UTC", outlook.body-content-type="text"');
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
  const entry = await w.provider.put(source, { title: 'Review', startAt: w.vienna('2026-10-30', '14:00'), endAt: w.vienna('2026-10-30', '15:00'), notes: 'Slides', location: 'HQ', attendees: ['kim@example.com'], online: 'any' });
  const [sent] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual([sent.subject, sent.body, sent.isAllDay, sent.start, sent.end, sent.location, sent.attendees, sent.isOnlineMeeting, sent.onlineMeetingProvider], [
    'Review', { contentType: 'text', content: 'Slides' }, false, { dateTime: '2026-10-30T13:00:00', timeZone: 'UTC' }, { dateTime: '2026-10-30T14:00:00', timeZone: 'UTC' },
    { displayName: 'HQ' }, [{ emailAddress: { address: 'kim@example.com' }, type: 'required' }], true, 'teamsForBusiness']);
  assert.deepEqual([entry.title, entry.startAt, entry.endAt, entry.meeting?.response, entry.meeting?.attendees], ['Review', w.vienna('2026-10-30', '14:00'), w.vienna('2026-10-30', '15:00'), 'organizer', ['kim@example.com']]);
  assert.match(entry.meeting!.joinUrl!, /^https:\/\/teams\.microsoft\.com\//);
  assert.ok(entry.etag);
  const plain = await w.provider.put(source, { title: 'Lunch', startAt: w.vienna('2026-10-30', '12:00'), endAt: w.vienna('2026-10-30', '13:00') });
  const [, second] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual([second.attendees, second.isOnlineMeeting, plain.meeting?.joinUrl], [undefined, undefined, undefined], 'no attendees, no link unless asked');
});

test('put all-day writes the local dates; a change patches the entry and keeps its link', async () => {
  const { w, source } = await connected();
  const day = await w.provider.put(source, { title: 'Offsite', startAt: w.vienna('2026-11-02'), endAt: w.vienna('2026-11-03'), allDay: true });
  const [sent] = w.fake.bodies('POST', '/me/events');
  assert.deepEqual([sent.isAllDay, sent.start, sent.end], [true, { dateTime: '2026-11-02T00:00:00', timeZone: 'UTC' }, { dateTime: '2026-11-03T00:00:00', timeZone: 'UTC' }]);
  assert.deepEqual([day.allDay, day.startAt, day.endAt], [true, w.vienna('2026-11-02'), w.vienna('2026-11-03')]);
  const made = await w.provider.put(source, { title: 'Call', startAt: w.vienna('2026-11-04', '09:00'), endAt: w.vienna('2026-11-04', '09:30'), online: 'any' });
  const changed = await w.provider.put(source, { title: 'Call (moved)', startAt: w.vienna('2026-11-04', '10:00'), endAt: w.vienna('2026-11-04', '10:30'), online: 'any' }, row(made.externalId, { meeting: made.meeting }));
  const [patch] = w.fake.bodies('PATCH', `/me/events/${made.externalId}`);
  assert.deepEqual([patch.subject, patch.start.dateTime, patch.isOnlineMeeting], ['Call (moved)', '2026-11-04T09:00:00', undefined], 'its link is not asked for again');
  assert.equal('body' in patch, false, 'no notes given: the body in Outlook stays');
  assert.deepEqual(['location', 'attendees'].filter((key) => key in patch), [], 'no place or guests given: Outlook keeps its own');
  await w.provider.put(source, { title: 'Call (moved)', startAt: w.vienna('2026-11-04', '10:00'), endAt: w.vienna('2026-11-04', '10:30'), notes: '' }, row(made.externalId, { meeting: made.meeting }));
  assert.deepEqual(w.fake.bodies('PATCH', `/me/events/${made.externalId}`)[1].body, { contentType: 'text', content: '' }, 'an empty text clears it');
  await w.provider.put(source, { title: 'Call (moved)', startAt: w.vienna('2026-11-04', '10:00'), endAt: w.vienna('2026-11-04', '10:30'), location: '' }, row(made.externalId, { meeting: made.meeting }));
  assert.deepEqual(w.fake.bodies('PATCH', `/me/events/${made.externalId}`)[2].location, { displayName: '' }, 'an empty place clears it');
  assert.deepEqual([changed.externalId, changed.title, changed.startAt, changed.meeting?.joinUrl], [made.externalId, 'Call (moved)', w.vienna('2026-11-04', '10:00'), made.meeting?.joinUrl]);
});

test('remove deletes the entry and a missing one counts as done; reply accepts or declines and tells the organizer', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  fake.add(timed('a', '2026-11-05', '10:00', '11:00'));
  fake.add(timed('b', '2026-11-05', '12:00', '13:00'));
  fake.add(timed('c', '2026-11-05', '14:00', '15:00'));
  await provider.remove(source, row('a'));
  assert.equal(fake.events.has('a'), false);
  await provider.remove(source, row('a'));
  const accepted = await provider.reply(source, row('b'), 'accepted', 'See you');
  assert.deepEqual(fake.bodies('POST', '/me/events/b/accept'), [{ sendResponse: true, comment: 'See you' }]);
  assert.equal(accepted?.meeting?.response, 'accepted');
  assert.equal((await provider.reply(source, row('b'), 'tentative'))?.meeting?.response, 'tentative');
  assert.deepEqual(fake.bodies('POST', '/me/events/b/tentativelyAccept'), [{ sendResponse: true }]);
  assert.equal(await provider.reply(source, row('c'), 'declined'), undefined);
  assert.deepEqual(fake.bodies('POST', '/me/events/c/decline'), [{ sendResponse: true }]);
  await assert.rejects(provider.reply(source, row('gone'), 'accepted'), /not in the Outlook calendar/);
});

test('a stale access token is refreshed once; a sign-in that is gone needs a new consent', async () => {
  const { w, source } = await connected();
  const { fake, provider } = w;
  fake.add(timed('a', '2026-10-26', '10:00', '11:00'));
  fake.validAccess = new Set(); // the held token went stale
  const result = await provider.read(source, WINDOW(w), 'Europe/Vienna');
  assert.ok('full' in result && result.full.length === 1);
  const refreshes = fake.tokenForms.filter((form) => form.get('grant_type') === 'refresh_token');
  assert.equal(refreshes.length, 1);
  assert.deepEqual([refreshes[0].get('client_id'), refreshes[0].get('client_secret'), refreshes[0].get('scope')], [CLIENT, null, 'offline_access User.Read Calendars.ReadWrite']);
  assert.equal(fake.apiCalls().filter((call) => call.includes('calendarView')).length, 2, 'one 401, one retry');
  fake.rejectAll = true;
  await assert.rejects(provider.read(source, WINDOW(w), 'Europe/Vienna'), (error: Error) => error instanceof ReconnectNeeded && error.message === 'Microsoft sign-in expired. Connect again.');
  fake.rejectAll = false;
  fake.validAccess = new Set();
  fake.refreshError = 'invalid_grant';
  await assert.rejects(provider.put(source, { title: 'x', startAt: 1, endAt: 2 }), ReconnectNeeded);
  assert.equal(w.provider.cannotWrite({ ...source, status: 'reconnect' }), 'Microsoft sign-in expired. Connect again.');
});
