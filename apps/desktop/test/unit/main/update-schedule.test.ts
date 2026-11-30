// When the updater checks and what it logs (Einfach-Runde 2, point 5, 30.11.2026 – company-2's main.log was 98 %
// "update state: checking/current" from a check every minute): at start, on focus at most once per 15 min, shortly after
// a wake, every 6 h in the background; failed checks back off on the work pace; one log line per failure streak, none
// for a background check without news.
// Owns: these walk-throughs. Never: electron, network or real timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_INTERVAL_MS, FOCUS_GAP_MS, WAKE_DELAY_MS } from '../../../src/main/updates/update-service.ts';
import { harness } from './update-fakes.ts';

const MINUTE = 60_000;

/** A harness that records its log lines. */
function logged(options: Parameters<typeof harness>[0] = {}) {
  const lines: string[] = [];
  const h = harness({ ...options, log: (line) => { lines.push(line); } });
  return { ...h, lines };
}

/** Advances the fake clock minute by minute (timers fire in order). */
async function minutes(h: ReturnType<typeof harness>, count: number): Promise<void> {
  for (let n = 0; n < count; n++) await h.clock.advance(MINUTE);
}

test('60 minutes with the window open and no focus change: only the start check', async () => {
  const h = logged({ script: { version: null } });
  h.service.start();
  await h.clock.advance(3000);
  assert.equal(h.calls.check, 1, 'the start check');
  await minutes(h, 60);
  assert.equal(h.calls.check, 1, 'no check in the hour after it');
  assert.deepEqual(h.clock.pending(), [CHECK_INTERVAL_MS - 60 * MINUTE], 'the background check waits its 6 h');
  assert.deepEqual(h.lines, [], 'a check without news writes nothing');
  h.service.dispose();
});

test('a focus 20 minutes after the last check checks once; a focus within 15 minutes does not', async () => {
  const h = logged({ script: { version: null } });
  await h.service.check();
  await minutes(h, 10);
  await h.service.focused();
  assert.equal(h.calls.check, 1, 'within the 15-minute gap');
  await minutes(h, 10);
  await h.service.focused();
  assert.equal(h.calls.check, 2, '20 minutes after the last check');
  await h.service.focused();
  await minutes(h, 5);
  await h.service.focused();
  assert.equal(h.calls.check, 2, 'the focus check started the gap again');
  assert.deepEqual(h.clock.pending(), [CHECK_INTERVAL_MS - 5 * MINUTE], 'and pushed the background check out');
  h.service.dispose();
});

test('the background check runs every 6 hours, window open or not; a wake checks 30 s after it', async () => {
  const h = harness({ script: { version: null } });
  await h.service.check();
  await h.clock.advance(CHECK_INTERVAL_MS);
  assert.equal(h.calls.check, 2);
  await h.clock.advance(CHECK_INTERVAL_MS);
  assert.equal(h.calls.check, 3);
  h.service.resumed();
  assert.deepEqual(h.clock.pending(), [WAKE_DELAY_MS], 'the wake replaces the background timer');
  await h.clock.advance(WAKE_DELAY_MS);
  assert.equal(h.calls.check, 4);
  assert.deepEqual(h.clock.pending(), [CHECK_INTERVAL_MS]);
  h.service.dispose();
});

test('404 errors back off on the work pace and log once; the recovery says so; then 6 h again', async () => {
  const h = logged({ script: { version: null } });
  let failing = true;
  const plain = h.updater.checkForUpdates;
  h.updater.checkForUpdates = async () => {
    if (!failing) return plain();
    h.calls.check += 1;
    const error = Object.assign(new Error('HttpError: 404'), { code: 'HTTP_ERROR_404' });
    h.emit('error', error); // the updater reports a failure twice: event and rejection
    throw error;
  };
  h.service.start(0);
  await h.clock.advance(0);
  const waits: number[] = [];
  for (let n = 0; n < 7; n++) {
    const [wait] = h.clock.pending();
    waits.push(wait!);
    await h.clock.advance(wait!);
  }
  assert.equal(h.calls.check, 8);
  // max(15 min, againIn(failures, PACE.work)): 1, 2, 4, 8 min stay 15; then 16, 30, 30
  assert.deepEqual(waits.map((ms) => ms / MINUTE), [15, 15, 15, 15, 16, 30, 30]);
  await h.service.focused();
  assert.equal(h.calls.check, 8, 'a focus waits the widened gap too');
  assert.deepEqual(h.lines, ['update check failed (HTTP_ERROR_404)'], 'one line for the whole streak, not two per failure');
  failing = false;
  await h.clock.advance(h.clock.pending()[0]!);
  assert.equal(h.service.state.status, 'current');
  assert.deepEqual(h.lines.slice(1), ['update check works again after 8 failed']);
  assert.deepEqual(h.clock.pending(), [CHECK_INTERVAL_MS]);
  h.service.dispose();
});

test('the log keeps news only: an update found once per version, the install steps, a check a person asked for', async () => {
  const script: { version: string | null } = { version: null };
  const h = logged({ script });
  h.service.start(0);
  await h.clock.advance(0);
  script.version = '0.3.0';
  await h.clock.advance(CHECK_INTERVAL_MS);
  await h.clock.advance(CHECK_INTERVAL_MS);
  assert.equal(h.calls.check, 3);
  assert.deepEqual(h.lines, ['update available: 0.3.0'], 'the same version found again is no news');
  await h.service.apply();
  assert.deepEqual(h.lines.slice(1), ['update state: downloading', 'update state: downloaded', 'update state: installing', 'update installer requested: silent, run after install']);
  const other = logged({ script: { version: null } });
  await other.service.check();
  assert.deepEqual(other.lines, ['update check asked: current'], 'a check a person asked for says its result');
  h.service.dispose();
  other.service.dispose();
});

test('a failed check is handled once although the updater reports it twice', async () => {
  const h = logged({ script: { checkFails: 1, version: null } });
  const before = h.states.length;
  await h.service.check();
  assert.deepEqual(h.lines, ['update check failed'], 'one line for one failure');
  assert.equal(h.states.slice(before).filter((state) => state.status === 'error').length, 1, 'one error state');
  assert.deepEqual(h.clock.pending(), [FOCUS_GAP_MS]);
  h.service.dispose();
});
