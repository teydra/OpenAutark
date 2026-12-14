// Connected calendars an agent is about to read (task 24.4.73): old sources are synced first with a short cap – never a
// Google one –, Google's refusals and a lost network say their cause, and sign-in failures say their cause.
// Owns: checks of freshen, googleFailureText, the sign-in sentences. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { googleFailureText } from '../../../src/runtime/calendar/sources/google-api.ts';
import { HttpFailure, type FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import { answer, tick, world } from './fixture.ts';
import { person, setup, until, CLIENT } from './google-world.ts';
import { GOOGLE_EXPORT } from './ics-fixtures.ts';

const MIN = 60_000;
const LINK = 'https://example.com/family.ics';

/** A calendar by link – a kind an agent's read may refresh. */
async function linked() {
  const w = world();
  w.feeds.set(LINK, answer(200, GOOGLE_EXPORT));
  const source = await w.sources.addIcs({ url: LINK }, HUMAN_ID);
  const fetches = () => w.calls.filter((call) => call.url === LINK).length;
  return { w, source, fetches };
}

test('freshen: a source older than 2 minutes is read again, a younger one is not', async () => {
  const { w, source, fetches } = await linked();
  w.feeds.set(LINK, answer(200, GOOGLE_EXPORT.replace('SUMMARY:Pills', 'SUMMARY:Vitamins')));
  w.clock.advance(MIN);
  assert.equal(await w.sources.freshen([HUMAN_ID]), undefined);
  assert.equal(fetches(), 1, 'read a minute ago: nothing asked');
  w.clock.advance(2 * MIN);
  assert.equal(await w.sources.freshen([HUMAN_ID]), undefined);
  assert.ok(w.eventRows(source.id).some((row) => row.title === 'Vitamins'), 'the change is there');
});

test('freshen: a provider that does not answer holds the read for 8 s at most, which then says how old the rows are', async () => {
  const { w } = await linked();
  const readAt = w.clock.now();
  w.clock.advance(37 * MIN);
  let release: () => void = () => undefined;
  (w.sources as unknown as { fetchFn: FetchFn }).fetchFn = async () => { await new Promise<void>((done) => { release = done; }); return answer(200, GOOGLE_EXPORT); };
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
  const { w, source, fetches } = await linked();
  const readAt = w.clock.now();
  w.sources.repo.patch(source.id, { status: 'reconnect' });
  w.clock.advance(5 * MIN);
  assert.deepEqual(await w.sources.freshen([HUMAN_ID]), { since: readAt });
  assert.equal(fetches(), 1);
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
  await person(w).sync(source.id);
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

