// Connected calendars an agent is about to read (task 24.4.73): old sources are synced first with a short cap, Google's
// refusals and a lost network say their cause, and of two linked PCs on one Google account only one writes to-do blocks.
// Owns: checks of freshen, googleFailureText, the sign-in sentences and settings.calendar.googleWriters. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { googleFailureText } from '../../../src/runtime/calendar/sources/google-api.ts';
import { HttpFailure, type FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { record } from '../devices/sync-net.ts';
import { answer, tick, world } from './fixture.ts';
import { setup, timed, until, CLIENT } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

const MIN = 60_000;

test('freshen: a source older than 2 minutes is read again, a younger one is not', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  google.put(timed('later', '2026-10-28', '10:00', '11:00'));
  const calls = google.calls.length;
  w.clock.advance(MIN);
  assert.equal(await w.sources.freshen([HUMAN_ID]), undefined);
  assert.equal(google.calls.length, calls, 'read a minute ago: nothing asked');
  w.clock.advance(2 * MIN);
  assert.equal(await w.sources.freshen([HUMAN_ID]), undefined);
  assert.ok(w.sources.rows.calendar.byExternal(source.id, 'later'), 'the new appointment is there');
});

test('freshen: a provider that does not answer holds the read for 8 s at most, which then says how old the rows are', async () => {
  const { google, w, connect } = await setup();
  await connect();
  const readAt = w.clock.now();
  w.clock.advance(37 * MIN);
  const real = google.fetch;
  let release: () => void = () => undefined;
  google.fetch = (async (url, init) => { await new Promise<void>((done) => { release = done; }); return real(url, init); }) as FetchFn;
  (w.sources as unknown as { fetchFn: FetchFn }).fetchFn = google.fetch;
  (w.sources.googleClient.d as { fetch: FetchFn }).fetch = google.fetch;
  let said: { since?: number } | undefined | 'waiting' = 'waiting';
  const reading = w.sources.freshen([HUMAN_ID]).then((value) => { said = value; });
  await tick();
  assert.equal(said, 'waiting');
  const cap = w.timers.pending.find((timer) => timer.ms === 8_000)!;
  cap.fn();
  await reading;
  assert.deepEqual(said, { since: readAt });
  release();
});

test('freshen: a sign-in that expired is not tried again, and the read says since when the rows are', async () => {
  const { google, w, connect } = await setup();
  const { source } = await connect();
  const readAt = w.clock.now();
  w.sources.repo.patch(source.id, { status: 'reconnect' });
  w.clock.advance(5 * MIN);
  const calls = google.calls.length;
  assert.deepEqual(await w.sources.freshen([HUMAN_ID]), { since: readAt });
  assert.equal(google.calls.length, calls);
});

test("Google's refusals say their cause and the way out", async () => {
  const off = googleFailureText(new HttpFailure(403, 'accessNotConfigured', '4711'));
  assert.match(off, /Calendar API is switched off .*calendar-json\.googleapis\.com\?project=4711\)/);
  assert.match(googleFailureText(new HttpFailure(403, 'insufficientPermissions')), /write access.*Connect Google Calendar again/);
  assert.match(googleFailureText(new HttpFailure(403, 'rateLimitExceeded')), /limiting requests/);
  assert.equal(googleFailureText(new HttpFailure(403, 'forbiddenForNonOrganizer')), 'Google Calendar answered with HTTP 403 (forbiddenForNonOrganizer).');
  assert.equal(googleFailureText(new HttpFailure(500, 'backendError')), 'Google Calendar answered with HTTP 500.');
});

test("a sync of a project with the API off puts that sentence on the calendar (Google's own error body)", async () => {
  const body = JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { consumer: 'projects/987' } }] } });
  const { google, w, connect } = await setup();
  const { source } = await connect();
  const real = google.fetch;
  const refusing: FetchFn = async (url, init) => (new URL(url).host === 'www.googleapis.com' ? answer(403, body) : real(url, init));
  (w.sources.googleClient.d as { fetch: FetchFn }).fetch = refusing;
  w.clock.advance(5 * MIN);
  await w.sources.sync(source.id);
  assert.match(w.sources.list(HUMAN_ID)[0].error ?? '', /switched off .*\?project=987/);
});

test('a network drop during the token exchange says so, without the own-app hint', async () => {
  const { google, w } = await setup({ own: false, env: { WORKFORCE_GOOGLE_CLIENT_ID: '' } });
  const real = google.fetch;
  const dropping: FetchFn = async (url, init) => { if (new URL(url).host === 'oauth2.googleapis.com') throw new TypeError('fetch failed'); return real(url, init); };
  (w.sources.googleClient.d as { fetch: FetchFn }).fetch = dropping;
  if (!w.sources.google().configured) (w.sources.googleClient.d as { env: Record<string, string> }).env = { WORKFORCE_GOOGLE_CLIENT_ID: CLIENT };
  const { authUrl } = await w.sources.connectGoogle();
  w.loopback.hit(`/?state=${encodeURIComponent(new URL(authUrl).searchParams.get('state')!)}&code=code-1`);
  await until(() => !w.sources.google().waiting);
  assert.equal(w.sources.google().error, "Google could not be reached to finish the sign-in. Check this PC's internet connection and connect again.");
});

/** A second linked PC of the person, known to this one. */
function linkPc(w: ReturnType<typeof world>, id: string): void {
  new DevicesRepo(w.s.db).upsert(record(id, { name: 'Desk' }));
}

function writableSettings(w: ReturnType<typeof world>): void {
  (w.s.settings as unknown as { update: (patch: { calendar?: object }) => unknown }).update = (patch) => Object.assign(w.settings.calendar, patch.calendar);
}

const writersOf = (w: ReturnType<typeof world>) => (w.settings.calendar as { googleWriters?: string[] }).googleWriters;

test('one Google account on two linked PCs: the first writer keeps it, the other creates no calendar and no blocks', async () => {
  const { google, w, connect } = await setup();
  writableSettings(w);
  linkPc(w, 'dev_pc2');
  (w.settings.calendar as { googleWriters?: string[] }).googleWriters = ['robin@example.com|dev_pc2'];
  w.todo('Tax', { at: vienna('2026-10-27', '09:00') });
  const { source } = await connect();
  w.todo('Rent', { at: vienna('2026-10-28', '09:00') });
  await tick();
  await w.sources.sync(source.id);
  assert.equal(google.calendars.size, 0, 'no second Workforce calendar');
  assert.equal(google.mirrors().length, 0);
  assert.equal(w.sources.mirror.writes(w.sources.repo.get(source.id)!), false);
});

test('the writing PC names itself; when another linked one holds the account, its own blocks leave Google again', async () => {
  const { google, w, connect } = await setup();
  writableSettings(w);
  w.todo('Tax', { at: vienna('2026-10-27', '09:00') });
  const { source } = await connect();
  await until(() => google.mirrors().length === 1);
  assert.deepEqual(writersOf(w), ['robin@example.com|dev_pc1']);
  linkPc(w, 'dev_pc2');
  (w.settings.calendar as { googleWriters?: string[] }).googleWriters = ['robin@example.com|dev_pc2']; // it came with the settings sync
  w.clock.advance(5 * MIN);
  await w.sources.sync(source.id);
  assert.equal(google.mirrors().length, 0);
  assert.deepEqual(writersOf(w), ['robin@example.com|dev_pc2']);
});

test('an unlinked writer no longer counts, and removing the connection gives the account back', async () => {
  const { google, w, connect } = await setup();
  writableSettings(w);
  (w.settings.calendar as { googleWriters?: string[] }).googleWriters = ['robin@example.com|dev_gone'];
  w.todo('Tax', { at: vienna('2026-10-27', '09:00') });
  const { source } = await connect();
  await until(() => google.mirrors().length === 1);
  assert.deepEqual(writersOf(w), ['robin@example.com|dev_pc1']);
  await w.sources.remove(source.id, HUMAN_ID);
  assert.deepEqual(writersOf(w), []);
});
