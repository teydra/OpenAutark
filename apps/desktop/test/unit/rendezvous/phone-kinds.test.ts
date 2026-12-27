// What a phone's bytes were (rendezvous/phone-kinds.ts, 24.12.2026): the day's 'phone traffic' line names each phone's ten
// largest kinds of frames, out and in, and how long its app was in front – names only, never anything a frame says.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { PhoneBridge } from '../../../src/runtime/devices/rendezvous/phone.ts';
import type { KindCount } from '../../../src/runtime/devices/rendezvous/phone-kinds.ts';
import { PhoneTraffic } from '../../../src/runtime/devices/rendezvous/phone-traffic.ts';
import { FOLLOW_MS } from '../../../src/runtime/rpc/follow-runs.ts';
import { redact } from '../../../src/runtime/system/log.ts';
import { BEAT } from '../../../src/shared/link/index.ts';
import { silentLog } from '../devices/fakes.ts';
import { PHONE_ID, link, pairedPhone, pc } from '../phones/rig.ts';

interface PhoneLine { deviceId: string; kinds?: KindCount[]; frontMs?: number }

/** The 'phone traffic' lines as the log file would hold them. */
function logged() {
  const days: PhoneLine[][] = [];
  const log: Logger = { ...silentLog, info: (message, data) => { if (message === 'phone traffic') days.push((redact(data) as { phones: PhoneLine[] }).phones); } };
  return { log, days };
}

/** One phone on a clock of its own, and the last line of the log about it. */
function phone(at = new Date(2026, 11, 24, 9, 0).getTime()) {
  const { log, days } = logged();
  const clock = { now: at };
  const traffic = new PhoneTraffic(log, () => clock.now);
  const close = traffic.opened('dev_a', 'direct');
  const frame = (message: unknown, bytes: number, way: 'out' | 'in') => { traffic.add('dev_a', 'direct', bytes); traffic.frame('dev_a', message, bytes, way); };
  const follow = (on: boolean) => frame({ id: 1, method: 'agents.follow', params: { on } }, 60, 'in');
  const line = () => { traffic.flush(); return days.at(-1)![0]; };
  return { clock, days, traffic, close, frame, follow, line };
}

test('an event counts by its name, a call and its answer by the method, phone control by its operation', () => {
  const { frame, line } = phone();
  frame({ event: 'agent.activity', data: {} }, 25_000, 'out');
  frame({ event: 'agent.activity', data: {} }, 25_000, 'out');
  frame({ id: 7, method: 'secrets.list' }, 40, 'in'); // the phone's call 7 and this PC's call 7 wait at the same time
  frame({ id: 7, method: 'phoneUse.request', params: { op: 'shell', command: 'x' } }, 300, 'out');
  frame({ id: 7, result: 'x' }, 9_000, 'in');
  frame({ id: 7, error: { code: 'conflict', message: 'x' } }, 500, 'out');
  frame(BEAT, 38, 'out');
  frame({ cancel: 7 }, 35, 'in');
  frame({ id: 7, result: 'x' }, 31, 'in'); // nobody waits for it any more
  assert.deepEqual(line().kinds, [
    { kind: 'agent.activity', out: 50_000, in: 0 },
    { kind: 'phoneUse.request:shell', out: 300, in: 9_000 },
    { kind: 'secrets.list', out: 500, in: 40 },
    { kind: 't:beat', out: 38, in: 0 },
    { kind: 'cancel', out: 0, in: 35 },
    { kind: 'answer', out: 0, in: 31 },
  ]);
});

test('the line holds the ten largest kinds of the day, and a new day starts at nothing', () => {
  const { clock, days, frame, line } = phone();
  for (let i = 1; i <= 12; i++) frame({ event: `kind.${i}`, data: 0 }, i, i % 2 ? 'in' : 'out');
  clock.now = new Date(2026, 11, 25, 0, 1).getTime();
  frame({ event: 'news', data: 0 }, 5, 'out');
  assert.deepEqual(days[0][0].kinds?.map((count) => count.kind), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((i) => `kind.${i}`));
  assert.deepEqual(line().kinds, [{ kind: 'news', out: 5, in: 0 }]);
});

test('a frame that puts something else than a name where the name stands is "other"', () => {
  const { frame, line } = phone();
  frame({ event: 'Call me at eight, please', data: 0 }, 10, 'in');
  frame({ id: 1, method: 'x'.repeat(65) }, 10, 'in');
  frame({ t: { deep: 'text' } }, 10, 'in');
  frame('text', 10, 'in');
  assert.deepEqual(line().kinds, [{ kind: 'other', out: 0, in: 40 }]);
});

test('calls that never get their answer do not pile up: only the newest 500 are remembered', () => {
  const { frame, line } = phone();
  for (let id = 1; id <= 501; id++) frame({ id, method: 'test.who' }, 1, 'in');
  frame({ id: 1, result: 0 }, 7, 'out');
  frame({ id: 2, result: 0 }, 9, 'out');
  assert.deepEqual(line().kinds, [{ kind: 'test.who', out: 9, in: 501 }, { kind: 'answer', out: 7, in: 0 }]);
});

test('the app is in front from {on: true} to {on: false}; without a word from it for as long as it is followed, and not past its channel', () => {
  const { clock, traffic, close, frame, follow, line } = phone();
  frame(BEAT, 38, 'out');
  assert.equal(line().frontMs, undefined, 'an older app never says it');
  follow(true);
  clock.now += 20_000;
  follow(true);
  clock.now += 10_000;
  follow(false);
  clock.now += 3_600_000;
  assert.equal(line().frontMs, 30_000, 'then an hour behind');
  follow(true);
  clock.now += 3_600_000; // frozen without a word
  assert.equal(line().frontMs, 30_000 + FOLLOW_MS);
  follow(true);
  clock.now += 5_000;
  close();
  clock.now += 60_000;
  traffic.opened('dev_a', 'relay');
  assert.equal(line().frontMs, 35_000 + FOLLOW_MS, 'the channel ended: nobody knows of the page');
});

test('an app in front across midnight belongs to both days', () => {
  const { clock, days, follow, line } = phone(new Date(2026, 11, 24, 23, 59, 50).getTime());
  follow(true);
  clock.now += 25_000;
  follow(false);
  assert.equal(days[0][0].frontMs, 10_000);
  assert.equal(line().frontMs, 15_000);
});

test('over a real channel every byte after the handshake has its kind, and nothing a frame says is in the line', async (t) => {
  const desk = await pc();
  t.after(desk.stop);
  const { log, days } = logged();
  const bridge = new PhoneBridge({ identity: desk.identity, log, links: desk.links, phone: (fp) => desk.repo.byFingerprint(fp) });
  const handset = await pairedPhone(desk);
  const end = await link({ ...desk, bridge }, handset, { 'phoneUse.request': () => ({ out: 'private words' }) });
  const handshake = bridge.counts()[0].relay;
  await end.call('test.who');
  await desk.links.call(PHONE_ID, 'phoneUse.request', { op: 'shell', command: 'private words' });
  const all = bridge.counts()[0].relay;
  bridge.closeAll();
  const { kinds = [] } = days[0][0];
  assert.deepEqual(kinds.map((count) => count.kind).sort(), ['link.way', 'phoneUse.request:shell', 'test.who']);
  for (const count of kinds) {
    if (count.kind === 'link.way') assert.ok(count.out > 24 && count.in === 0, 'the PC says it, the phone answers nothing');
    else assert.ok(count.out > 24 && count.in > 24, `${count.kind} went both ways`);
  }
  assert.equal(kinds.reduce((sum, count) => sum + count.out + count.in, 0), all - handshake);
  assert.doesNotMatch(JSON.stringify(days), /private/);
});
