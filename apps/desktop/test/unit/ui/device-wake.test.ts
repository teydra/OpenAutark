// W (19.11.2026, owner: "vom Handy … die PCs updaten … und natürlich auch erwachen lassen"): Settings › Devices on a
// phone session – the owner's paired phone on its secure way (meeting server, tunnel → the PC's loopback) may start Autark on a closed PC
// like the desktop, plain LAN http may not; the kept list shows every own PC with a wake key as startable while no PC
// answers; a start goes through the connected PC first and the phone's own link (Android port) otherwise; a phone app that
// starts PCs itself keeps the list whenever a start needs a newer one. What the views show of it: device-start.test.ts.
// Owns: these assertions (pure parts and the port, no window). Never: a real phone or meeting server (hosted/phone-wake.test.ts for the wake text).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { can, session } from '../../../src/ui/lib/session.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { askAndroid, canWake, ownWay, shownDevices, readDevicesCopy, unreachableView, wakePc, wakesFromHere, watchKept, type WakeDeps } from '../../../src/ui/settings/device-wake.ts';

const phone = (secure: boolean): ClientScope => ({ kind: 'device', deviceId: 'dev_phone', secure });

const pc = (id: string, extra: Partial<Device> = {}): Device => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: id.padEnd(64, '0'), addresses: [], caps: { version: '0.3.12', wakeKey: 'k'.repeat(43) },
  status: 'online', self: false, ...extra,
});

test('my phone on its secure way may update, start a closed PC and ask whether it waits, as the desktop does; plain LAN http does not', () => {
  const table = createHandlerTable();
  const secure = sessionInfo(table, phone(true));
  for (const method of ['system.update', 'devices.wake', 'devices.waiting', 'devices.list'] as const) assert.ok(secure.allowedMethods.includes(method), method);
  const lan = sessionInfo(table, phone(false));
  for (const method of ['system.update', 'devices.wake', 'devices.waiting'] as const) assert.ok(!lan.allowedMethods.includes(method), `${method} needs the secure way`);
  session.value = secure;
  try {
    assert.equal(can('system.update'), true);
    assert.equal(can('devices.wake'), true);
  } finally { session.value = null; }
});

test('the kept list while no PC answers: every own PC with a wake key offers Start', () => {
  const list = [pc('desk', { self: true }), pc('tower', { status: 'connecting' }), pc('staff', { personId: 'pe_1', status: 'offline' }),
    pc('old', { caps: { version: '0.3.4' }, status: 'offline' }), { ...pc('phone'), kind: 'phone' as const, role: 'client' as const }];
  const shown = unreachableView(list);
  assert.deepEqual(shown.map((device) => [device.id, device.self, device.status]), [
    ['desk', false, 'offline'], ['tower', false, 'offline'], ['staff', false, 'offline'], ['old', false, 'offline'], ['phone', false, 'online']]);
  assert.deepEqual(shown.map((device) => canWake(device)), [true, true, false, false, false], 'not an employee\'s PC, not one without a wake key, not a phone');
  assert.deepEqual(shownDevices([pc('b'), pc('a'), { ...pc('gone'), status: 'revoked' as const }, pc('me', { self: true })]).map((device) => device.id), ['a', 'b', 'me'], 'by name, the PC that answers too, so the order is the same without it; removed rows left out');
  assert.equal(wakesFromHere(false, undefined), false, 'a browser with no PC: no Start');
  assert.equal(wakesFromHere(false, 'android'), true);
  assert.equal(wakesFromHere(true, undefined), true);
});

test('the kept list reads back only what the page needs', () => {
  assert.equal(readDevicesCopy({ v: 2, list: [] }), undefined);
  assert.equal(readDevicesCopy(null), undefined);
  assert.deepEqual(readDevicesCopy({ v: 1, at: 1, list: [pc('desk'), { id: 'x' }, null, { ...pc('y'), kind: 'tv' }] }), [pc('desk')]);
});

function deps(over: Partial<WakeDeps> & { log?: string[] } = {}): WakeDeps {
  const log = over.log ?? [];
  return {
    open: () => true, call: async (id) => { log.push(`pc:${id}`); }, own: undefined,
    android: async (device, key) => { log.push(`android:${device.id}:${key.length}`); },
    ...over,
  };
}

test('wakePc: through the connected PC; its "unavailable", no answer in time or no PC at all → the phone\'s own link; other errors stay', async () => {
  const log: string[] = [];
  assert.equal(await wakePc(pc('desk'), deps({ log })), 'pc');
  const unavailable = async () => { throw new RpcError({ code: 'unavailable', message: 'Starting goes through the meeting server, and this PC is not connected to one.' }); };
  assert.equal(await wakePc(pc('desk'), deps({ log, call: unavailable, own: 'android' })), 'android');
  assert.deepEqual(log, ['pc:desk', 'android:desk:43']);
  await assert.rejects(wakePc(pc('desk'), deps({ call: unavailable })), /meeting server/, 'no own way: the PC\'s answer');
  const late = async () => { throw new RpcError({ code: 'timeout', message: 'No answer.' }); };
  assert.equal(await wakePc(pc('desk'), deps({ call: late, own: 'android' })), 'android', 'the connection is gone, only nobody noticed yet');
  const forbidden = async () => { throw new RpcError({ code: 'forbidden', message: 'no' }); };
  await assert.rejects(wakePc(pc('desk'), deps({ call: forbidden, own: 'android' })), /no/, 'a refusal is not retried');
  await assert.rejects(wakePc(pc('desk'), deps({ open: () => false })), /only while one of your PCs is reachable/);
  await assert.rejects(wakePc(pc('desk', { caps: {} }), deps({ open: () => false, own: 'android' })), /only while/, 'no wake key: nothing to send');
});

test('wakePc: all my PCs tried and the phone cannot either – the PC\'s sentence stands, for it says what was tried', async () => {
  const none = 'Tower does not answer, and none of your PCs that are on could send it a wake-up signal. Start it there by hand.';
  const tried = async () => { throw new RpcError({ code: 'unavailable', message: none, details: { deviceId: 'tower', tried: true } }); };
  const android = async () => { throw new Error('Tower is not waiting at the meeting server.'); };
  await assert.rejects(wakePc(pc('tower'), deps({ call: tried, own: 'android', android })), (error: Error) => error.message === none);
  assert.equal(await wakePc(pc('tower'), deps({ call: tried, own: 'android' })), 'android', 'the phone is still asked, and its start counts');
  const untold = async () => { throw new RpcError({ code: 'unavailable', message: 'no meeting server' }); };
  await assert.rejects(wakePc(pc('tower'), deps({ call: untold, own: 'android', android })), /not waiting at the meeting server/);
});

test('the Android app is asked over its port and answers woken (or why not)', async () => {
  const channel = new MessageChannel();
  const seen: Array<Record<string, unknown>> = [];
  channel.port2.onmessage = (event: MessageEvent) => {
    const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
    seen.push(msg);
    channel.port2.postMessage(JSON.stringify(msg.id === 'desk' ? { t: 'woken', id: 'desk' } : { t: 'woken', id: msg.id, error: 'Tower does not answer.' }));
  };
  adoptPort(channel.port1);
  try {
    await askAndroid({ id: 'desk', name: 'Desk' }, 'k'.repeat(43));
    await assert.rejects(askAndroid({ id: 'tower', name: 'Tower' }, 'k'.repeat(43)), /does not answer/);
    assert.deepEqual(seen[0], { t: 'wake', id: 'desk', key: 'k'.repeat(43), name: 'Desk' });
  } finally {
    resetNativePort();
    channel.port2.close();
  }
});

test('a browser has no way of its own, and keeps no list by itself', () => {
  assert.equal(ownWay(), undefined);
  const kept: unknown[] = [];
  watchKept((list) => kept.push(list))();
  assert.deepEqual(kept, []);
});
