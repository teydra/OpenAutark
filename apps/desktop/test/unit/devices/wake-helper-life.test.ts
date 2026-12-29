// 0.3.19 (23.11.2026): the wake helper's own life (runtime/devices/sleeper-life.ts) and wake.json kept current while the
// app runs (runtime/devices/wake-keeper.ts) – so a helper the broker starts after a Task Manager end finds a current file,
// takes a dead app for a closed one and never runs twice. When the company is needed is shared/model/company-need.ts (its own test);
// that the real helper starts the app then: test/unit/computer/wake-helper.test.ts. Owns: these assertions. Never: a real helper, network or the broker.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { appRunning, companyGone, dueDelay, DUE_TICK_MS, launchOnce, otherHelper } from '../../../src/runtime/devices/sleeper-life.ts';
import { clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { currentWakeFile, keepWakeFile, wakeHelperOn, WAKE_KEEP_AGAIN_MS, WAKE_KEEP_DELAY_MS } from '../../../src/runtime/devices/wake-keeper.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { b64url, fingerprintOf, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { parseWakeFile, WAKE_FILE, type WakeFile } from '../../../src/runtime/devices/wake-sign.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';

test('appRunning: only a live pid is a running app – a Task Manager kill leaves "running" behind', () => {
  const alive = (pid: number) => pid === 7;
  assert.equal(appRunning({ state: 'running', at: 1, pid: 7 }, alive), true);
  assert.equal(appRunning({ state: 'running', at: 1, pid: 8 }, alive), false, 'killed: the helper waits');
  assert.equal(appRunning({ state: 'running', at: 1 }, alive), true, 'no pid (an older writer): counted as running');
  assert.equal(appRunning({ state: 'quit', at: 1, pid: 7, by: 'person' }, alive), false);
  assert.equal(appRunning(undefined, alive), false);
});

test('otherHelper: a second helper for the same data folder ends at once; its own or a dead mark does not count', () => {
  const alive = (pid: number) => pid === 5 || pid === 6;
  assert.equal(otherHelper({ pid: 5, at: 1 }, 6, alive), true);
  assert.equal(otherHelper({ pid: 6, at: 1 }, 6, alive), false, 'its own mark');
  assert.equal(otherHelper({ pid: 9, at: 1 }, 6, alive), false, 'a killed helper left it');
  assert.equal(otherHelper(undefined, 6, alive), false);
});

test('companyGone (21.12.2026): a missing folder or wake file, or the removal mark, ends the helper – a real company does not', () => {
  assert.equal(companyGone({ folder: true, wake: true, removed: false }), false);
  assert.equal(companyGone({ folder: false, wake: false, removed: false }), true, 'moved to the recycle bin');
  assert.equal(companyGone({ folder: true, wake: false, removed: false }), true, 'wake.json removed: nothing to wait for');
  assert.equal(companyGone({ folder: true, wake: true, removed: true }), true, '"Remove company" marked it');
});

test('dueDelay: one timer runs at most a minute, so a time that came while the PC slept starts the app soon after', () => {
  const now = 1_000_000;
  assert.equal(DUE_TICK_MS, 60_000);
  assert.equal(dueDelay(now + 3_600_000, now), DUE_TICK_MS);
  assert.equal(dueDelay(now + 10_000, now), 10_000);
  assert.equal(dueDelay(now - 10, now), 0);
});
test('launchOnce: neither a running app nor a second simultaneous wake starts another process', () => {
  let running = true;
  const launches: string[][] = [];
  const launch = launchOnce(() => running, (args: string[]) => launches.push(args));
  launch(['--company=company-2']);
  assert.deepEqual(launches, []);
  running = false;
  launch(['--company=company-2', '--background']);
  launch(['--company=company-2']);
  assert.deepEqual(launches, [['--company=company-2', '--background']]);
});

const tower = () => {
  const key = generateEd25519();
  const pub = b64url(rawPublic(key.publicKey));
  return { id: 'dev_tower0000001', name: 'Tower', kind: 'pc' as const, role: 'home' as const, fingerprint: fingerprintOf(rawPublic(key.publicKey)), publicKey: pub, addresses: [], caps: {}, status: 'offline' as const, self: false };
};

test('keepWakeFile: written at start, again after a device change (bundled, only when changed), removed when switched off', (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const s = f.services;
  s.settings.update({ devices: { relay: 'wss://meet.example/autark' } } as never);
  const writes: Array<WakeFile | undefined> = [];
  const timers: Array<() => void> = [];
  const bus = new Bus();
  const stop = keepWakeFile({
    s: { ...s, bus },
    write: (_dir, file) => { writes.push(file); return true; },
    timers: { set: (fn, ms) => { assert.equal(ms, WAKE_KEEP_DELAY_MS); timers.push(fn); return timers.length; }, clear: () => undefined },
  });
  assert.deepEqual(writes.map((file) => file?.pins), [[]], '12.1.21: nobody linked yet: the file is there, and names nobody who could wake this PC');
  const record = tower();
  new DevicesRepo(s.db).upsert(record as never);
  bus.emit('device.upserted', record as never);
  bus.emit('device.upserted', record as never);
  assert.equal(timers.length, 1, 'a burst is one write');
  timers.shift()!();
  assert.equal(writes.length, 2);
  assert.deepEqual((writes as Array<WakeFile | undefined>)[1]?.pins.map((pin) => pin.pub), [record.publicKey]);
  bus.emit('device.upserted', record as never);
  timers.shift()!();
  assert.equal(writes.length, 2, 'nothing changed: nothing written');
  const me = { ...tower(), id: 'dev_self00000001', name: 'This PC', self: true };
  new DevicesRepo(s.db).upsert(me as never);
  setRemovedHere(s.db, { key: me.publicKey, at: 1, by: record.publicKey }, 1);
  bus.emit('numbers.changed', { list: 'devices', n: 1 });
  timers.shift()!();
  assert.deepEqual(writes.slice(2), [undefined], '5.1.19: this PC was removed from the company: nobody of it wakes this PC any more');
  clearRemovedHere(s.db);
  bus.emit('numbers.changed', { list: 'devices', n: 1 });
  timers.shift()!();
  assert.equal(writes.length, 4, 'let in again: the file is back');
  s.settings.update({ devices: { wakeHelper: false } } as never);
  assert.equal(wakeHelperOn(s.settings.get()), false);
  bus.emit('settings.updated', s.settings.get() as never);
  timers.shift()!();
  assert.deepEqual(writes.slice(4), [undefined], 'switched off: the file goes');
  stop();
  bus.emit('device.upserted', record as never);
  assert.equal(timers.length, 0, 'stopped: no more writes');
});

test('keepWakeFile: a file that could not be written is tried again a minute later, once it is there no more', (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const timers: Array<{ fn: () => void; ms: number }> = [];
  let disk = false, writes = 0;
  const stop = keepWakeFile({
    s: f.services,
    write: (_dir, file) => { writes++; return disk && Boolean(file); },
    timers: { set: (fn, ms) => timers.push({ fn, ms }), clear: () => undefined },
  });
  t.after(stop);
  assert.deepEqual([writes, timers.map(({ ms }) => ms)], [1, [WAKE_KEEP_AGAIN_MS]]);
  timers.shift()!.fn();
  assert.deepEqual([writes, timers.length], [2, 1], 'the disk is still full');
  disk = true;
  timers.shift()!.fn();
  assert.deepEqual([writes, timers.length], [3, 0], 'written');
});

test('keepWakeFile: switching off replaces a failed write retry with the usual short delay', (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  const timers = new Map<unknown, { fn: () => void; ms: number }>();
  const writes: boolean[] = [];
  const stop = keepWakeFile({
    s: f.services,
    write: (_dir, file) => { writes.push(Boolean(file)); return !file; },
    timers: { set: (fn, ms) => { const id = Symbol(); timers.set(id, { fn, ms }); return id; }, clear: (handle) => timers.delete(handle) },
  });
  t.after(stop);
  assert.deepEqual([...timers.values()].map(({ ms }) => ms), [WAKE_KEEP_AGAIN_MS]);
  f.services.settings.update({ devices: { wakeHelper: false } } as never);
  assert.deepEqual([...timers.values()].map(({ ms }) => ms), [WAKE_KEEP_DELAY_MS]);
  const [id, timer] = [...timers][0]!;
  timers.delete(id);
  timer.fn();
  assert.deepEqual(writes, [true, false]);
  assert.equal(timers.size, 0);
});

test('keepWakeFile: a failed removal is retried until the old file is gone', (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.services.settings.update({ devices: { wakeHelper: false } } as never);
  const target = path.join(f.paths.data, WAKE_FILE);
  mkdirSync(target); // blocks non-recursive removal on every platform, unlike an open file
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const stop = keepWakeFile({
    s: f.services,
    timers: { set: (fn, ms) => timers.push({ fn, ms }), clear: () => undefined },
  });
  t.after(stop);
  assert.deepEqual(timers.map(({ ms }) => ms), [WAKE_KEEP_AGAIN_MS]);
  rmdirSync(target);
  writeFileSync(target, 'stale');
  timers.shift()!.fn();
  assert.equal(existsSync(target), false);
  assert.equal(timers.length, 0);
});

test('the closed app respects disabled WebRTC and an empty STUN list', (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const s = f.services;
  new DevicesRepo(s.db).upsert(tower() as never);
  s.settings.update({ devices: { relay: 'wss://meet.example/autark', rtc: false } } as never);
  const schedule = currentWakeFile(s);
  assert.ok(schedule?.pins.length);
  assert.equal(schedule.relay, undefined, 'only scheduled work');
  s.settings.update({ devices: { rtc: true, stun: [] } } as never);
  const direct = parseWakeFile(JSON.stringify(currentWakeFile(s)));
  assert.equal(direct?.relay, 'wss://meet.example/autark');
  assert.deepEqual(direct?.stun, []);
});

test('keepWakeFile with the real writer: the file on disk is the helper file', (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const s = f.services;
  s.settings.update({ devices: { relay: 'wss://meet.example/autark' } } as never);
  new DevicesRepo(s.db).upsert(tower() as never);
  const stop = keepWakeFile({ s });
  t.after(stop);
  const file = parseWakeFile(readFileSync(path.join(s.paths.data, WAKE_FILE), 'utf8'));
  assert.equal(file?.relay, 'wss://meet.example/autark');
});
