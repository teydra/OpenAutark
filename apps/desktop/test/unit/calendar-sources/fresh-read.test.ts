// Connected calendars an agent is about to read (task 24.4.73): old sources are synced first with a short cap, Google's
// refusals and a lost network say their cause, and sign-in failures say their cause.
// Owns: checks of freshen, googleFailureText, the sign-in sentences. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { googleFailureText } from '../../../src/runtime/calendar/sources/google-api.ts';
import { HttpFailure, type FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import { answer, tick } from './fixture.ts';
import { setup, timed, until, CLIENT } from './google-world.ts';

const MIN = 60_000;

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
