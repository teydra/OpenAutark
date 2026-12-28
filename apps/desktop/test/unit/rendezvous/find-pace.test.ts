import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RtcStarts } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { FindPace } from '../../../src/runtime/devices/rendezvous/find-pace.ts';
import { MAX_TRIES, TRIES_WINDOW_MS } from '../../../src/runtime/devices/rendezvous/rtc.ts';

test('successful one-shot RTC stays bounded; six failed or pending starts still block the peer', () => {
  const starts = new RtcStarts();
  for (let i = 0; i < 12; i++) starts.take('one', 0)!();
  assert.equal(starts.take('one', 59_999), undefined);
  const first = starts.take('one', 60_000)!;
  for (let i = 1; i < MAX_TRIES; i++) assert.ok(starts.take('one', 60_000));
  assert.equal(starts.take('one', 120_000), undefined);
  first();
  assert.ok(starts.take('one', 120_000));
  assert.ok(starts.take('two', 120_000));
  assert.equal(starts.take('one', 60_000 + TRIES_WINDOW_MS - 1), undefined);
  assert.ok(starts.take('one', 60_000 + TRIES_WINDOW_MS));
});

test('one slot for Cancel even after lost replies; blocked searches honor the supplied wait', async () => {
  let now = 0;
  const pace = new FindPace(() => now, { set: () => assert.fail('unexpected wait'), clear: () => {} });
  const signal = new AbortController().signal;
  const lost = async () => { throw Error('lost'); };
  for (let i = 0; i < 7; i++) await assert.rejects(pace.search(lost, signal), /lost/);
  for (const t of [20_100, 40_200]) {
    now = t;
    await assert.rejects(pace.search(lost, signal), /lost/);
  }
  assert.equal(await pace.search(async () => 1, signal, true), 1);
  await assert.rejects(pace.search(lost, signal, true), /Too many searches/);
  now = 60_300;
  const blocked = Object.assign(Error('server busy'), { details: { code: 'blocked', wait: 12 } });
  await assert.rejects(pace.search(async () => { throw blocked; }, signal), /server busy/);
  await assert.rejects(pace.search(lost, signal), /Too many searches/);
  now += 12_000;
  await assert.rejects(pace.search(lost, signal), /lost/);
});
