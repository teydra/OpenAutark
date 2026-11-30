// Einfach-Runde 2, point 15 (30.11.2026): "keep a list live" is one block (src/ui/lib/use-load.ts liveList) – declared once,
// one signal every view reads. The walk-through of VORSCHLAEGE.md: a phone is renamed – Settings › Devices and the security
// page read the one device list (lib/devices.ts), so both show the new name at once, not the security page only after the next
// reconnect. And the block's rules: one read for many holders, items by id, the whole list from an event, a burst of
// "read again" events asks once more after the answer in flight, a list held before the session is known reads once it is,
// and nobody holding it reads or follows nothing.
// Owns: these assertions. Never: a real PC or socket (rpc.call, rpc.on and rpc.onOpen are fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { liveList } from '../../../src/ui/lib/use-load.ts';
import { devices, holdDevices } from '../../../src/ui/lib/devices.ts';

const heard = new Map<string, Set<(data: unknown) => void>>();
const opened = new Set<() => void>();
const calls: string[] = [];
let answers: Record<string, () => unknown> = {};
let pending: Array<() => void> = [];
Object.assign(rpc, {
  call: (method: string) => {
    calls.push(method);
    return new Promise((resolve) => { pending.push(() => resolve(answers[method]())); });
  },
  on: (event: string, fn: (data: unknown) => void) => {
    const set = heard.get(event) ?? new Set();
    set.add(fn);
    heard.set(event, set);
    return () => { set.delete(fn); };
  },
  onOpen: (fn: () => void) => { opened.add(fn); return () => { opened.delete(fn); }; },
});
const emit = (event: string, data: unknown) => { for (const fn of heard.get(event) ?? []) fn(data); };
/** Answers every call waiting, then lets their follow-ups run. */
async function answer(): Promise<void> {
  const now = pending;
  pending = [];
  for (const go of now) go();
  await new Promise((resolve) => setTimeout(resolve, 0));
}
const OWNER = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] } as unknown as SessionInfo;
const phone = (name: string): Device => ({ id: 'dev_phone', name, kind: 'phone', role: 'home', fingerprint: 'fp', addresses: [], caps: {}, status: 'online', self: false } as Device);
const thisPc: Device = { ...phone('Office'), id: 'dev_pc', kind: 'pc', self: true };

test('a phone is renamed: the devices page and the security page show the new name at once – one list, one read', async () => {
  session.value = OWNER;
  calls.length = 0;
  answers = { 'devices.list': () => [thisPc, phone('Pixel')] };
  const devicesPage = holdDevices(); // Settings › Devices
  const securityPage = holdDevices(); // the security page's "this PC" (SecurityPage.tsx useThisPc)
  await answer();
  assert.deepEqual(calls, ['devices.list'], 'two views, one read');
  emit('device.upserted', phone('Anna\'s phone'));
  assert.equal(devices.value.find((device) => device.id === 'dev_phone')?.name, 'Anna\'s phone', 'the devices page');
  assert.equal(devices.value.find((device) => device.self)?.name, 'Office', 'the security page reads the same signal');
  devicesPage();
  securityPage();
  assert.equal(heard.get('device.upserted')?.size, 0, 'nobody holds it: no event followed');
});

test('the block: items by id, a burst of reread events asks once more, the whole list from an event, held before the session', async () => {
  session.value = OWNER;
  calls.length = 0;
  let round = 0;
  answers = { 'schedules.list': () => [{ id: 's1', round: ++round }] };
  const list = liveList<'schedules.list', { id: string; round?: number; title?: string }>({
    method: 'schedules.list', upsert: ['schedule.upserted'], remove: ['schedule.removed'], replace: ['calls.live'], reread: ['settings.updated'],
  });
  const release = list.hold();
  await answer();
  assert.deepEqual(list.items.value, [{ id: 's1', round: 1 }]);
  assert.equal(list.loaded.value, true);
  emit('schedule.upserted', { id: 's2', title: 'Monday' });
  emit('schedule.upserted', { id: 's1', title: 'renamed' });
  assert.deepEqual(list.items.value.map((item: { title?: string; round?: number }) => item.title ?? item.round), ['renamed', 'Monday'], 'replaced in place, added at the end');
  emit('schedule.removed', { id: 's2' });
  assert.deepEqual(list.items.value.map((item) => item.id), ['s1']);
  emit('settings.updated', {});
  emit('settings.updated', {});
  emit('settings.updated', {});
  assert.equal(calls.length, 2, 'one read in flight');
  await answer();
  assert.equal(calls.length, 3, 'and one more after it for the burst – not one per event');
  await answer();
  emit('calls.live', [{ id: 'x' }]);
  assert.deepEqual(list.items.value, [{ id: 'x' }], 'an event that carries the whole list');
  for (const fn of [...opened]) fn();
  assert.equal(calls.length, 4, 'a reconnect reads it again');
  await answer();
  release();
  for (const fn of [...opened]) fn();
  assert.equal(calls.length, 4, 'let go: a reconnect reads nothing');

  // a phone: held at start, before session.info answered – it reads once the session says it may
  session.value = null;
  calls.length = 0;
  const early = liveList<'pane.targets', { id: string }>({ method: 'pane.targets' });
  answers = { 'pane.targets': () => [{ id: 'human' }] };
  const releaseEarly = early.hold();
  session.value = { kind: 'device', capabilities: [], secure: true, allowedMethods: [] } as unknown as SessionInfo;
  assert.deepEqual(calls, [], 'a device without pane.targets never asks');
  session.value = { kind: 'device', capabilities: [], secure: true, allowedMethods: ['pane.targets'] } as unknown as SessionInfo;
  assert.deepEqual(calls, ['pane.targets'], 'the session allows it now: read');
  await answer();
  assert.deepEqual(early.items.value, [{ id: 'human' }]);
  releaseEarly();
  session.value = null;
});
