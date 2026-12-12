// B-041 track G: Google Calendar against a fake Google – without a client ID nothing pretends to work; the consent
// (PKCE S256 on a 127.0.0.1 loopback, opened in the system browser) ends in a source whose refresh token lives in the
// vault only (no agent, bound to oauth2.googleapis.com) and whose access token is never stored; the first read pages
// through the main calendar and keeps the sync token; later reads are incremental (moved, cancelled, new, a deleted
// series with its instances); 410 reads everything again; invalid_grant shows 'reconnect' until the person connects
// again (same source); removing it revokes the sign-in.
// Owns: checks of runtime/calendar/sources/{google,google-auth,google-api,google-events}.ts and index.ts for Google.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { world } from './fixture.ts';
import { CLIENT, person, setup, timed, until } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

const BUILT_IN_GOOGLE_CLIENT_ID = 'fake-autark-desktop.apps.googleusercontent.com';
const BUILT_IN_GOOGLE_CLIENT_SECRET = 'fake-autark-desktop-value';
/** The sync token kept for one calendar of the source. */
const cursorOf = (w: ReturnType<typeof world>, sourceId: string, calendarId = 'primary') =>
  w.db.get<{ cursor: string | null }>('SELECT cursor FROM calendar_streams WHERE source_id = ? AND calendar_id = ?', [sourceId, calendarId])?.cursor ?? undefined;
function fakeBundledGoogle(t: import('node:test').TestContext) {
  const globals = globalThis as typeof globalThis & { __AUTARK_GOOGLE_OAUTH__?: { clientId: string; clientSecret: string } };
  globals.__AUTARK_GOOGLE_OAUTH__ = { clientId: BUILT_IN_GOOGLE_CLIENT_ID, clientSecret: BUILT_IN_GOOGLE_CLIENT_SECRET };
  t.after(() => { delete globals.__AUTARK_GOOGLE_OAUTH__; });
}

test('without bundled Google values or a custom client, Connect is not configured', () => {
  assert.deepEqual(world().sources.google(), { configured: false, connected: false });
});

test('without a client ID (built-in apps off) Google is not configured and connecting is refused; the environment can provide one', async (t) => {
  fakeBundledGoogle(t);
  const w = world({ env: { WORKFORCE_OAUTH_BUILT_IN: 'off' } });
  assert.deepEqual(w.sources.google(), { configured: false, connected: false });
  await assert.rejects(w.sources.connectGoogle(), /secret address in iCal format/, '16.11.: the refusal names the way that works');
  assert.equal(w.loopback.isOpen(), false);
  const fromEnv = world({ env: { WORKFORCE_OAUTH_BUILT_IN: 'off', WORKFORCE_GOOGLE_CLIENT_ID: CLIENT } });
  assert.equal(fromEnv.sources.google().configured, true);
});

test('built in: with no app of the own Google is configured and signs in with the Autark app; an own app wins and keeps its own secret', async (t) => {
  fakeBundledGoogle(t);
  assert.deepEqual(world().sources.google(), { configured: true, connected: false }, 'Connect is enabled for everyone');
  const built = await setup({ own: false, env: { WORKFORCE_GOOGLE_CLIENT_SECRET: 'GOCSPX-unpaired-env-secret' } });
  const secret = await built.w.vault.save({ label: 'Left over', kind: 'api_key', value: 'GOCSPX-left-over', source: 'oauth2.googleapis.com' });
  built.w.settings.calendar.googleSecretId = secret.id; // a secret without an own client ID is not Autark's
  const { authUrl } = await built.connect();
  assert.equal(new URL(authUrl).searchParams.get('client_id'), BUILT_IN_GOOGLE_CLIENT_ID);
  assert.equal(built.google.tokenForms[0].get('client_id'), BUILT_IN_GOOGLE_CLIENT_ID);
  assert.equal(built.google.tokenForms[0].get('client_secret'), BUILT_IN_GOOGLE_CLIENT_SECRET);
  const mine = await setup();
  const { authUrl: ownUrl } = await mine.connect();
  assert.equal(new URL(ownUrl).searchParams.get('client_id'), CLIENT, 'the stored override wins');
  assert.equal(mine.google.tokenForms[0].get('client_secret'), 'GOCSPX-secret-1');
  assert.notEqual(CLIENT, BUILT_IN_GOOGLE_CLIENT_ID);
});

test('a refused sign-in with the built-in Autark app points at the own-app field; with an own app it does not', async (t) => {
  fakeBundledGoogle(t);
  const refuse = async (own: boolean) => {
    const { w } = await setup({ own });
    const { authUrl } = await w.sources.connectGoogle();
    w.loopback.hit(`/?state=${encodeURIComponent(new URL(authUrl).searchParams.get('state')!)}&error=access_denied`);
    await until(() => !w.sources.google().waiting);
    return w.sources.google().error ?? '';
  };
  assert.match(await refuse(false), /^The sign-in was cancelled\. .*not verified or has too many test users.*Settings › Calendar › Advanced\.$/);
  assert.equal(await refuse(true), 'The sign-in was cancelled.');
});

for (const startWithOwn of [false, true]) {
  const change = startWithOwn ? 'own app → built-in' : 'built-in → own app';
  test(`Google refresh uses the client of the consent after switching ${change}`, async (t) => {
    fakeBundledGoogle(t);
    const { w, google, connect } = await setup({ own: startWithOwn });
    const first = await connect();
    const settings = w.settings.calendar;
    if (startWithOwn) {
      // Clearing the override keeps the vault entry, as the Settings dialog does.
      delete settings.googleClientId;
    } else {
      settings.googleClientId = CLIENT;
      settings.googleSecretId = (await w.vault.save({
        label: 'My Google Calendar app', kind: 'api_key', value: 'GOCSPX-secret-1', source: 'oauth2.googleapis.com',
      })).id;
    }
    const refresh = async (id: string) => {
      const firstCall = google.tokenForms.length;
      w.clock.advance(2 * 3_600_000);
      const [source] = await person(w).sync(id);
      assert.equal(source.status, 'ok');
      const calls = google.tokenForms.slice(firstCall).filter((form) => form.get('grant_type') === 'refresh_token');
      assert.equal(calls.length, 1);
      return [calls[0].get('client_id'), calls[0].get('client_secret')];
    };
    const own = [CLIENT, 'GOCSPX-secret-1'];
    const builtIn = [BUILT_IN_GOOGLE_CLIENT_ID, BUILT_IN_GOOGLE_CLIENT_SECRET];
    assert.deepEqual(await refresh(first.source.id), startWithOwn ? own : builtIn, 'settings must not change the existing grant');
    const next = await connect();
    assert.equal(next.source.id, first.source.id);
    assert.deepEqual(await refresh(next.source.id), startWithOwn ? builtIn : own, 'fresh consent replaces the client and vault grant');
  });
}

test('connect: PKCE S256 consent on the loopback, opened in the browser; the tokens never reach the database', async () => {
  const { google, w, connect } = await setup();
  google.put(timed('meet-1', '2026-10-26', '10:00', '11:00'));
  google.put({ id: 'holiday', summary: 'Nationalfeiertag', start: { date: '2026-10-26' }, end: { date: '2026-10-27' } });
  google.put(timed('declined', '2026-10-27', '10:00', '11:00', { attendees: [{ self: true, responseStatus: 'declined' }] }));
  google.put(timed('meet-2', '2026-10-28', '14:00', '15:30', { description: '<b>Agenda</b><br>1. Budget', location: 'Room 4' }));
  const { authUrl, page, source } = await connect();
  const url = new URL(authUrl);
  assert.equal(`${url.origin}${url.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
  const params = Object.fromEntries(url.searchParams);
  assert.deepEqual([params.client_id, params.redirect_uri, params.response_type, params.code_challenge_method, params.access_type, params.prompt],
    [CLIENT, 'http://127.0.0.1:50123', 'code', 'S256', 'offline', 'consent']);
  assert.deepEqual(params.scope.split(' ').sort(), ['https://www.googleapis.com/auth/calendar.app.created', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.owned', 'https://www.googleapis.com/auth/calendar.events.readonly', 'openid']);
  assert.deepEqual(w.opened, [authUrl], 'opened in the system browser');
  assert.equal(page.status, 200);
  assert.match(page.body, /signed in/);
  assert.equal(w.loopback.isOpen(), false, 'the listener closed after the one answer');
  const exchange = google.tokenForms[0];
  assert.deepEqual([exchange.get('grant_type'), exchange.get('code'), exchange.get('client_secret'), exchange.get('redirect_uri')], ['authorization_code', 'code-1', 'GOCSPX-secret-1', 'http://127.0.0.1:50123']);
  assert.equal(createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url'), params.code_challenge, 'the verifier matches the challenge');
  assert.deepEqual([source.label, source.writable, source.status], ['robin@example.com', true, 'ok']);
  const dump = w.dump();
  for (const secret of ['rt-1', 'at-1', 'GOCSPX-secret-1', 'code-1', exchange.get('code_verifier')!]) assert.equal(dump.includes(secret), false, `${secret} is not stored in plain text`);
  const vaulted = w.secretRows().find((row) => row.label === 'Google Calendar sign-in')!;
  assert.deepEqual([vaulted.kind, JSON.parse(vaulted.domains), vaulted.source], ['token', [], 'oauth2.googleapis.com'], 'owner 29.10.2026: the host is where it came from, not a binding');
  assert.equal(w.sourceRows()[0].secret_id, vaulted.id);
  assert.deepEqual(w.sources.google(), { configured: true, connected: true, sourceId: source.id });
  // the first read: two pages of the main calendar, then the sync token
  const reads = google.calls.filter((call) => call.url.includes('/calendars/primary/events'));
  assert.equal(reads.length, 2);
  assert.ok(reads.every((call) => !call.url.includes('syncToken')) && reads[0].url.includes('singleEvents=true') && reads[0].url.includes('timeMin='));
  assert.equal(cursorOf(w, source.id), 'st-4');
  const rows = new Map(w.eventRows(source.id).map((row) => [row.external_id, row]));
  assert.deepEqual([...rows.keys()].sort(), ['holiday', 'meet-1', 'meet-2'], 'declined events are no busy time');
  assert.deepEqual([rows.get('holiday')!.all_day, rows.get('holiday')!.start_at, rows.get('holiday')!.end_at], [1, vienna('2026-10-26'), vienna('2026-10-27')]);
  assert.deepEqual([rows.get('meet-2')!.notes, rows.get('meet-2')!.tz, rows.get('meet-2')!.read_only], ['Room 4\n\nAgenda\n1. Budget', 'Europe/Vienna', 1]);
});

test('incremental reads apply changes since the token; a deleted series takes its instances along; 410 reads everything again', async () => {
  const { google, w, connect } = await setup();
  google.put(timed('meet-1', '2026-10-26', '10:00', '11:00'));
  google.put(timed('weekly_20261026T080000Z', '2026-10-26', '09:00', '09:30', { recurringEventId: 'weekly' }));
  google.put(timed('weekly_20261102T080000Z', '2026-11-02', '09:00', '09:30', { recurringEventId: 'weekly' }));
  const { source } = await connect();
  assert.equal(w.eventRows(source.id).length, 3);
  google.put(timed('meet-1', '2026-10-26', '12:00', '13:00'));
  google.put(timed('meet-3', '2026-10-29', '08:00', '09:00'));
  google.cancel('weekly');
  google.put(timed('far', '2028-06-01', '08:00', '09:00'));
  w.clock.advance(60_000);
  w.events.length = 0;
  const [after] = await person(w).sync(source.id);
  assert.equal(after.status, 'ok');
  const incremental = google.calls.filter((call) => call.url.includes('/calendars/primary/events')).at(-1)!;
  assert.match(incremental.url, /syncToken=st-3/);
  assert.equal(incremental.url.includes('timeMin'), false, 'no filters next to a sync token');
  const rows = new Map(w.eventRows(source.id).map((row) => [row.external_id, row]));
  assert.deepEqual([...rows.keys()].sort(), ['meet-1', 'meet-3'], 'the series and its instances went; events past the window are not kept');
  assert.deepEqual([rows.get('meet-1')!.start_at, rows.get('meet-1')!.rev], [vienna('2026-10-26', '12:00'), 1]);
  assert.equal(w.of('calendar.removed').length, 2);
  assert.equal(cursorOf(w, source.id), 'st-7');
  google.expireTokens = true;
  google.put(timed('meet-4', '2026-10-30', '08:00', '09:00'));
  w.clock.advance(60_000);
  await person(w).sync(source.id);
  const reads = google.calls.filter((call) => call.url.includes('/calendars/primary/events')).map((call) => call.url);
  const refused = reads.findLastIndex((url) => url.includes('syncToken='));
  assert.ok(refused > 0 && reads.length > refused + 1);
  assert.ok(reads.slice(refused + 1).every((url) => !url.includes('syncToken') && url.includes('timeMin=')), '410: a full read follows');
  assert.deepEqual(w.eventRows(source.id).map((row) => row.external_id).sort(), ['meet-1', 'meet-3', 'meet-4']);
  assert.equal(w.sources.list('human')[0].status, 'ok');
});

test('an expired sign-in (invalid_grant) shows "reconnect"; connecting again renews the same source', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  google.refreshError = 'invalid_grant';
  w.clock.advance(2 * 3_600_000); // the access token expired
  const [expired] = await person(w).sync(source.id);
  assert.deepEqual([expired.status, expired.error], ['reconnect', 'Google sign-in expired. Connect again.']);
  assert.equal(w.sources.google().connected, true, 'still connected – it needs a new consent');
  google.refreshError = undefined;
  const again = await connect();
  assert.equal(again.source.id, source.id);
  assert.equal(again.source.status, 'ok');
  assert.equal(w.sourceRows().length, 1);
  assert.equal(w.secretRows().filter((row) => row.label === 'Google Calendar sign-in').length, 1, 'the renewed token replaced the old one');
});

test('consent failures are reported without creating a source; a wrong client secret says so', async () => {
  const { google, w } = await setup();
  const first = await w.sources.connectGoogle();
  assert.equal(w.sources.google().waiting, true);
  const state = new URL(first.authUrl).searchParams.get('state')!;
  w.loopback.hit(`/?state=${state}&error=access_denied`);
  await until(() => !w.sources.google().waiting);
  assert.deepEqual(w.sources.google(), { configured: true, connected: false, error: 'The sign-in was cancelled.' });
  google.tokenForms.length = 0;
  const second = await w.sources.connectGoogle();
  assert.equal(w.sources.google().error, undefined, 'a new consent clears the last failure');
  w.loopback.hit(`/?state=${new URL(second.authUrl).searchParams.get('state')}&code=wrong-code`);
  await until(() => !w.sources.google().waiting);
  assert.equal(w.sources.google().connected, false);
  assert.equal(w.sourceRows().length, 0);
  assert.equal(google.tokenForms.length, 1);
});

test('removing the Google source removes its rows and vault entry and asks Google to revoke the sign-in', async () => {
  const { google, w, connect } = await setup();
  google.put(timed('meet-1', '2026-10-26', '10:00', '11:00'));
  const { source } = await connect();
  await w.sources.remove(source.id, 'human');
  await until(() => google.revoked.length === 1);
  assert.deepEqual(google.revoked, ['rt-1']);
  assert.deepEqual([w.sourceRows().length, w.eventRows(source.id).length, w.secretRows().filter((row) => row.label === 'Google Calendar sign-in').length], [0, 0, 0]);
  assert.deepEqual(w.sources.google(), { configured: true, connected: false });
});

test('every calendar of the account is read: a hidden one is not, one that fails keeps its rows, one no longer listed loses them', async () => {
  const { google, w, connect } = await setup();
  google.others = [{ id: 'team@group.calendar.google.com', summary: 'Team', accessRole: 'writer', selected: true }, { id: 'hidden@group.calendar.google.com', summary: 'Hidden', accessRole: 'reader' }];
  for (const one of google.others) google.calendars.set(one.id, new Map([['same', { ...timed('same', '2026-10-28', '09:00', '10:00'), status: 'confirmed' }]]));
  google.put(timed('same', '2026-10-27', '09:00', '10:00'));
  const { source } = await connect();
  const held = () => w.db.all<{ calendar_id: string; external_id: string }>('SELECT calendar_id, external_id FROM calendar_events WHERE source_id = ? ORDER BY calendar_id, external_id', [source.id])
    .map((one) => `${one.calendar_id}:${one.external_id}`);
  assert.deepEqual(held(), ['primary:same', 'team@group.calendar.google.com:same'], 'the same id in two calendars is two entries; the unticked one is not read');
  assert.deepEqual(w.sources.repo.calendars(source.id).map((one) => [one.id, one.access, one.writable]),
    [['primary', 'owner', true], ['hidden@group.calendar.google.com', 'reader', false], ['team@group.calendar.google.com', 'writer', false]]);
  google.broken.add('team@group.calendar.google.com');
  google.put(timed('new', '2026-10-29', '09:00', '10:00'));
  w.clock.advance(60_000);
  await person(w).sync(source.id);
  assert.deepEqual(held(), ['primary:new', 'primary:same', 'team@group.calendar.google.com:same'], 'what did not answer stays as it was');
  google.broken.clear();
  google.others = [];
  google.calendars.clear();
  w.clock.advance(60_000);
  await person(w).sync(source.id);
  assert.deepEqual(held(), ['primary:new', 'primary:same'], 'a calendar no longer listed takes its rows along');
});

test('a read that stops at the page cap removes nothing and keeps no cursor; the next one reads whole again', async () => {
  const { google, w, connect } = await setup();
  google.put(timed('a', '2026-10-26', '10:00', '11:00'));
  google.put(timed('b', '2026-10-27', '10:00', '11:00'));
  const { source } = await connect();
  assert.ok(cursorOf(w, source.id));
  // the token expires, b is gone at Google, and more events follow than the pages read reach
  google.expireTokens = true;
  google.primary.delete('b');
  google.pageSize = 1;
  for (let i = 0; i < 45; i++) google.put(timed(`more-${String(i).padStart(2, '0')}`, '2026-10-28', '10:00', '11:00'));
  w.clock.advance(60_000);
  await person(w).sync(source.id);
  const ids = () => w.eventRows(source.id).map((row) => row.external_id as string);
  assert.ok(ids().includes('b'), 'a partial answer removes nothing');
  assert.equal(cursorOf(w, source.id), undefined);
  google.pageSize = 100;
  w.clock.advance(60_000);
  await person(w).sync(source.id);
  assert.equal(ids().includes('b'), false);
  assert.equal(ids().length, 46);
  assert.ok(cursorOf(w, source.id));
});
