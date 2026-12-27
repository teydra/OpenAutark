// The file lane's clock (not how long a file has been visible), with a real queue and no network or helper.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { Device } from '../../../src/shared/model/devices.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { allowanceOf } from '../../../src/runtime/devices/folders/allowance.ts';
import { filePulse } from '../../../src/runtime/devices/sync/lane-activity.ts';
import { Lane, type Want } from '../../../src/runtime/devices/sync/lane-files.ts';
import type { DeviceSync } from '../../../src/runtime/devices/sync/pull.ts';
import { harness } from '../chat/harness.ts';

const MB = 1024 * 1024;
const DAY = 86_400_000;
const pc = (id: string, fields: Partial<Device> = {}): Device => ({
  id, kind: 'pc', role: 'home', status: 'offline', self: false, name: id, fingerprint: id,
  addresses: [], caps: { wakeKey: 'key' }, ...fields,
});

function rig(t: TestContext, peers = [pc('A')]) {
  const { services: s, clock, powerListeners, bus } = harness();
  const data = mkdtempSync(path.join(tmpdir(), 'lane-'));
  const starts: string[] = [];
  const pulls: string[] = [];
  const pending = new Set<string>();
  const relay = { ready: true };
  const look = { began: () => {} };
  const serve = { piece: (_peer: string, _offset: number): { data: string; size: number } => { throw new Error('file gone'); } };
  const devices = {
    list: () => { look.began(); return peers; },
    online: (id: string) => peers.some((p) => p.id === id && p.status === 'online'),
    restWakeReady: () => relay.ready,
    startResting: async (id: string) => { starts.push(id); throw new Error('answer lost'); },
    call: async (id: string, _method: string, { offset }: { offset: number }) => {
      pulls.push(id);
      return serve.piece(id, offset);
    },
  };
  Object.assign(s, { devices, paths: { data } });
  const kinds = new Map([['home', {
    waits: (id: string) => pending.has(id) ? id : undefined,
    arrived: async (id: string) => {
      if (await lane.file({ id, kind: 'home', sha: id, peers: [], ask: {} }, path.join(data, 'copy'))) pending.delete(id);
    },
  }]]);
  const sync = { s, kinds } as unknown as DeviceSync;
  let lane = new Lane(sync);
  t.after(() => { lane.stop(); rmSync(data, { recursive: true, force: true }); });
  const idle = async () => {
    const end = Date.now() + 5000;
    while (lane.transferring && Date.now() < end) await setImmediate();
    assert.equal(lane.transferring, false);
  };
  return {
    s, clock, starts, pulls, pending, relay, idle, serve, look,
    at: () => lane.filesAt(),
    wait: (id: string, fields: Partial<Want> = {}) => {
      pending.add(id);
      lane.wait({ kind: 'home', id, ask: { rel: id }, peers: ['A'], sha: id, size: MB, ...fields });
    },
    restart: async () => { lane.stop(); lane = new Lane(sync); await idle(); },
    resume: async () => { for (const listener of powerListeners) listener('resume'); await idle(); },
    link: async (device: Device, status: Device['status']) => { device.status = status; bus.emit('device.upserted', device); await idle(); },
    connected: async () => { relay.ready = true; bus.emit('relay.updated', { status: 'connected', relayed: [], peersOnline: 0 }); await idle(); },
  };
}

test('the first connection spends one visit per PC, even with many files, a lost answer, a restart and a resume', async (t) => {
  const r = rig(t, [pc('A'), pc('B')]);
  r.relay.ready = false;
  r.wait('one');
  r.wait('two');
  r.wait('three', { peers: ['B'] });
  await r.idle();
  assert.deepEqual(r.starts, []);
  assert.equal(filePulse(r.s), 0);
  assert.equal(r.at(), r.clock.now() + DAY / 12, 'nobody was asked yet: the next look comes in two hours, not in a day');
  await r.connected();
  assert.deepEqual(r.starts, ['A', 'B']);
  assert.equal(filePulse(r.s), 2);
  assert.equal(r.at(), r.clock.now() + DAY);
  r.wait('another');
  await r.idle();
  await r.restart();
  r.clock.advance(DAY - 1);
  await r.resume();
  assert.deepEqual(r.starts, ['A', 'B']);
  assert.equal(r.at(), r.clock.now() + 1);
  r.pending.delete('three'); // settled another way since the sweep
  r.clock.advance(1);
  assert.equal(r.at(), r.clock.now(), 'overdue, but a read spends nothing');
  await r.resume();
  assert.deepEqual(r.starts, ['A', 'B', 'A']);
  r.pending.clear();
  assert.equal(r.at(), undefined);
  await r.restart();
  assert.equal(r.at(), undefined);
});

test('repeated misses on the only online PC never erase the visit to the other possible holder', async (t) => {
  const b = pc('B', { status: 'online', via: 'direct' });
  const r = rig(t, [pc('A'), b]);
  r.wait('film', { peers: ['A', 'B'], size: 6 * MB });
  await r.idle();
  assert.ok(r.pulls.length && r.pulls.every((id) => id === 'B'));
  assert.equal(r.at(), r.clock.now() + DAY);
  b.status = 'offline';
  r.clock.advance(DAY);
  await r.restart();
  assert.deepEqual(r.starts, ['A'], 'a saved miss belongs to B only');
  assert.equal(r.at(), r.clock.now() + DAY);
});

test('stale bytes from B back off instead of looping while A rests', async (t) => {
  const r = rig(t, [pc('A'), pc('B', { status: 'online', via: 'direct' })]);
  const data = Buffer.alloc(4096);
  r.serve.piece = () => {
    if (r.pulls.length > 4) throw new Error('stop a loop');
    return { data: data.toString('base64'), size: data.length };
  };
  r.wait('stale', { peers: ['B', 'A'], size: data.length });
  await r.idle();
  await r.resume();
  assert.deepEqual(r.pulls, ['B']);
  assert.deepEqual(r.starts, ['A']);
});

test('a stale prefix from B is not a miss for A: visit after midnight, then retry from zero', async (t) => {
  const a = pc('A', { status: 'online', via: 'tunnel' });
  const b = pc('B', { status: 'online', via: 'direct' });
  const r = rig(t, [a, b]);
  const good = Buffer.alloc(8192, 1);
  const id = createHash('sha256').update(good).digest('hex');
  const offsets: number[] = [];
  r.serve.piece = (peer, offset) => {
    if (peer === 'B') {
      if (offset) throw new Error('file gone');
      return { data: Buffer.alloc(4096).toString('base64'), size: good.length };
    }
    offsets.push(offset);
    if (offset) allowanceOf(r.s).carried('A', 64 * MB);
    return { data: good.subarray(offset).toString('base64'), size: good.length };
  };
  r.wait(id, { peers: ['B', 'A'], size: good.length });
  await r.idle();
  assert.deepEqual(r.pulls, ['B', 'B', 'A']);
  a.status = b.status = 'offline';
  await r.restart();
  const midnight = (Math.floor(r.clock.now() / DAY) + 1) * DAY;
  assert.equal(r.at(), midnight);
  r.clock.advance(midnight - r.clock.now());
  await r.resume();
  assert.deepEqual(r.starts, ['A']);
  a.status = 'online';
  await r.resume();
  assert.deepEqual(offsets, [4096, 0]);
  assert.equal(r.pending.has(id), false);
});

for (const priorMiss of [false, true]) test(`stale prefix and timeout: retry the other PC from zero (prior miss: ${priorMiss})`, async (t) => {
  const b = pc('B', { status: priorMiss ? 'offline' : 'online', via: 'direct' });
  const r = rig(t, [pc('A', { status: 'online', via: 'tunnel' }), b]);
  const good = Buffer.alloc(8192, 1);
  const id = createHash('sha256').update(good).digest('hex');
  const offsets: number[] = [];
  const wait = () => r.wait(id, { peers: ['B', 'A'], size: good.length });
  if (priorMiss) {
    wait();
    await r.idle();
    assert.deepEqual(r.pulls, ['A']);
    r.pulls.length = 0;
    b.status = 'online';
  }
  r.serve.piece = (peer, offset) => {
    if (peer === 'B' && offset) throw new WorkforceError('timeout', 'dropped');
    if (peer === 'A') offsets.push(offset);
    const bytes = peer === 'B' ? Buffer.alloc(4096) : good.subarray(offset, offset + 4096);
    return { data: bytes.toString('base64'), size: good.length };
  };
  if (priorMiss) await r.restart();
  else { wait(); await r.idle(); }
  assert.deepEqual(r.pulls, ['B', 'B', 'A']);
  await r.restart(); // clears the pause and the backoff, leaves both PCs online
  assert.deepEqual(offsets, [4096, 0, 4096]);
  assert.equal(r.pending.has(id), false);
});

test('a direct PC without the file yields to the real source as soon as the tunnel is eligible', async (t) => {
  const a = pc('A', { status: 'online', via: 'tunnel' });
  const b = pc('B', { status: 'online', via: 'direct' });
  const r = rig(t, [a, b]);
  r.wait('film', { peers: ['A', 'B'], size: 6 * MB });
  await r.idle();
  assert.ok(r.pulls.length && r.pulls.every((id) => id === 'B'));
  r.pulls.length = 0;
  r.clock.advance(DAY);
  await r.resume();
  assert.deepEqual(r.pulls, ['A'], 'the backoff on B does not delay A');
  assert.equal(r.at(), undefined, 'both copies were actually missing');
  a.status = b.status = 'offline';
  await r.restart();
  assert.deepEqual(r.starts, []);
  r.wait('film', { peers: ['A', 'B'], sha: 'film' }); // no new version or peer
  await r.idle();
  assert.equal(r.at(), undefined);
});

test('a new holder of the same version revives a failed file', async (t) => {
  const r = rig(t, [pc('A', { status: 'online' }), pc('B')]);
  r.wait('note');
  await r.idle();
  assert.equal(r.at(), undefined);
  r.wait('note', { peers: ['B'] });
  await r.idle();
  assert.deepEqual(r.starts, ['B']);
});

test('only unsealed bytes still to come above 5 MiB wait a day; the timer catches the boundary', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig(t, [pc('A'), pc('B'), pc('C')]);
  r.wait('film', { size: 5 * MB + 1 });
  r.wait('grew', { size: 6 * MB, old: MB, peers: ['B'] });
  r.wait('sealed', { size: 6 * MB, sealed: true, peers: ['C'] });
  await r.idle();
  assert.deepEqual(r.starts, ['B', 'C']);
  assert.equal(r.at(), r.clock.now() + DAY);
  r.pending.delete('grew');
  r.pending.delete('sealed');
  r.clock.advance(DAY - 1500);
  await r.resume();
  r.clock.advance(1500);
  t.mock.timers.tick(1500);
  await r.idle();
  assert.deepEqual(r.starts, ['B', 'C', 'A']);
});

for (const [what, error] of [['a file', new Error('file gone')], ['a PC whose link dropped', new WorkforceError('timeout', 'dropped')]] as const) {
  test(`${what} that becomes due while the lane looks is asked again after a second, not at the next round`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    const r = rig(t, [pc('A', { status: 'online', via: 'direct' })]);
    r.serve.piece = () => { throw error; };
    r.wait('log');
    await r.idle();
    assert.deepEqual(r.pulls, ['A']);
    const due = now + 30_000;
    now = due - 0.1; // the timer comes a little early
    r.look.began = () => { now = Math.max(now, due + 0.2); }; // and the time passes `due` after the look has read the clock
    t.mock.timers.tick(30_000);
    await r.idle();
    assert.equal(now, due + 0.2, 'the lane looked');
    assert.deepEqual(r.pulls, ['A'], 'it was not due yet');
    now += 1000;
    t.mock.timers.tick(1000);
    await r.idle();
    assert.deepEqual(r.pulls, ['A', 'A']);
    let looks = 0;
    r.look.began = () => { looks++; };
    for (let second = 0; second < 29; second++) { now += 1000; t.mock.timers.tick(1000); await r.idle(); }
    assert.equal(looks, 0, 'then it rests until the next try');
  });
}

test('a large file whose day is over while the lane looks takes the tunnel a second later, not at the next round', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig(t, [pc('A', { status: 'online', via: 'tunnel' })]);
  r.wait('film', { size: 6 * MB });
  await r.idle();
  r.clock.advance(DAY - 1500);
  await r.resume();
  r.clock.advance(1499); // the timer comes a little early
  r.look.began = () => { r.look.began = () => {}; r.clock.advance(1); }; // and the day is over after the look has read the clock
  t.mock.timers.tick(1500);
  await r.idle();
  assert.deepEqual(r.pulls, [], 'its day was not over yet');
  assert.equal(r.at(), r.clock.now(), 'a company that rests in this very second names the file as due, not as tried');
  r.clock.advance(1000);
  t.mock.timers.tick(1000);
  await r.idle();
  assert.deepEqual(r.pulls, ['A']);
});

test('a file that is due but has no way yet does not make the lane look every second', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const r = rig(t, [pc('A', { status: 'online', via: 'tunnel' })]);
  r.wait('film', { size: 6 * MB }); // it waits a day for a direct way: due all along, and left out of every look
  await r.idle();
  let looks = 0;
  r.look.began = () => { looks++; };
  for (let second = 0; second < 59; second++) { now += 1000; t.mock.timers.tick(1000); await r.idle(); }
  assert.equal(looks, 0, 'nothing calls for a look before the minute is over');
  assert.deepEqual(r.pulls, []);
});

test('a holder that goes offline is asked a minute later, not at the next round; a short break spends no visit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = pc('A', { status: 'online', via: 'tunnel' });
  const other = pc('B', { status: 'online', via: 'direct' });
  const r = rig(t, [a, other]);
  r.serve.piece = () => { throw new WorkforceError('rate_limited', 'its day is used up'); };
  r.wait('log');
  await r.idle();
  r.clock.advance(60_000);
  t.mock.timers.tick(60_000); // no new file any more: the next look is ten minutes away
  await r.idle();
  await r.link(a, 'offline');
  assert.equal(r.at(), r.clock.now() - 60_000, 'overdue since it began to wait: a company that rests now is started for it at once');
  t.mock.timers.tick(59_000);
  await r.idle();
  await r.link(a, 'online');
  await r.link(a, 'offline');
  t.mock.timers.tick(30_000); // past the minute of the first break
  await r.idle();
  assert.deepEqual(r.starts, [], 'it only restarted: its minute begins anew');
  await r.link(other, 'offline');
  t.mock.timers.tick(30_000);
  await r.idle();
  assert.deepEqual(r.starts, ['A'], 'a minute after it left, whatever else goes offline meanwhile');
  assert.equal(r.at(), r.clock.now() + DAY);
});

test('a link that comes and goes does not fetch a failing file again and again; its pause still ends', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const a = pc('A', { status: 'online', via: 'direct' });
  const r = rig(t, [a]);
  r.wait('film');
  await r.idle();
  assert.equal(r.pulls.length, 1);
  await r.link(a, 'offline');
  await r.link(a, 'online');
  assert.equal(r.pulls.length, 2, 'one failure: tried as soon as the holder is back');
  for (let i = 0; i < 6; i++) { await r.link(a, 'offline'); await r.link(a, 'online'); }
  assert.equal(r.pulls.length, 3, 'the third failure in a row keeps its pause');
  now += 120_000;
  await r.resume();
  assert.equal(r.pulls.length, 4);
});

test('spent tunnel share: the earliest look is midnight UTC, not a day from now or a busy wait', async (t) => {
  const a = pc('A', { via: 'tunnel', status: 'online' });
  const r = rig(t, [a]);
  allowanceOf(r.s).carried('A', 64 * MB);
  r.wait('today');
  await r.idle();
  const reset = (Math.floor(r.clock.now() / DAY) + 1) * DAY;
  assert.equal(r.at(), reset);
  a.status = 'offline';
  await r.restart();
  assert.equal(r.at(), reset);
  assert.deepEqual(r.starts, []);
  r.clock.advance(reset - r.clock.now());
  await r.resume();
  assert.deepEqual(r.starts, ['A']);
});

test('no visit for a removed, unlinked or foreign holder, a missing helper, or a failed file even after restart', async (t) => {
  const a = pc('A', { status: 'online' });
  const others = [pc('B', { status: 'revoked' }), pc('C', { personId: 'other' }), pc('D', { caps: {} }), pc('E', { kind: 'phone' })];
  const r = rig(t, [a, ...others]);
  r.wait('fails');
  r.wait('not mine', { peers: ['missing', ...others.map(({ id }) => id)] });
  await r.idle();
  a.status = 'offline';
  assert.equal(r.at(), undefined);
  await r.restart();
  assert.equal(r.at(), undefined);
  assert.deepEqual(r.starts, []);
  assert.equal(filePulse(r.s), 0);
});
