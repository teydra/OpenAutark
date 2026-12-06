// Bug of 06.12.2026 (S23): an agent's phone steps over ADB showed no bubble, and the bubble flickered. Rule: every agent
// step on a person's phone goes through the Autark app when the app on that same phone has phone use on – the app has the
// bubble and the person's Pause and ✕, and no ADB `uiautomator dump` runs (Android unbinds the app's accessibility service
// while one runs: the overlay goes and the app reports 'phone use off'). Without a ready app, ADB drives as before.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { waitForPhone } from '../../../src/runtime/phone/wait.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { recordingBus } from '../devices/fakes.ts';

const S23 = 'dev_s23000000001';
const S9 = 'dev_s9000000001';
const ADB_S23 = 'adb-R5CW60H2F9W-lrgrFV._adb-tls-connect._tcp';
const ADB_S9 = '414537364e473098';
const tick = () => new Promise((resolve) => setImmediate(resolve));

interface Phone { id: string; model: string; ready: boolean }

function rig(phones: Phone[], adbDevices: Array<{ serial: string; model?: string }>) {
  const { bus } = recordingBus();
  const app = new AppPhones({ bus, devices: () => [] });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => requests.push(request));
  const reply = (deviceId: string, id: string, result: unknown = {}) => bus.emit('phoneUse.reply', { deviceId, id, result });
  for (const phone of phones) bus.emit('phoneUse.attached', { deviceId: phone.id, on: true, model: phone.model, ready: phone.ready });
  const adbCalls: string[] = [];
  const mark = (name: string) => async (serial?: string) => { adbCalls.push(`${name} ${serial}`); return {} as never; };
  const adb = {
    available: async () => true,
    devices: async () => adbDevices.map((device) => ({ state: 'device', ...device })),
    screenshot: mark('screenshot'), state: mark('state'), uiTree: mark('uiTree'), tap: mark('tap'), swipe: mark('swipe'), type: mark('type'), open: mark('open'),
    key: async (serial?: string, name?: string) => { adbCalls.push(`key ${serial} ${name}`); return 'KEYCODE_DEL'; },
    say: mark('say'),
    pair: async () => ({ address: '' }), connect: async () => ({ address: '', already: false }), disconnect: async () => ({ serial: '', was: false }), discover: async () => [], attached: () => [], installed: () => false,
  };
  return { merged: mergedPhones(adb as never, app), requests, reply, adbCalls, bus };
}

const BOTH = [{ id: S23, model: 'samsung SM-S918B', ready: true }, { id: S9, model: 'samsung SM-G960U', ready: false }];
const ADB_BOTH = [{ serial: ADB_S9, model: 'SM G960U' }, { serial: ADB_S23, model: 'SM S918B' }];

test('an ADB serial of a phone whose app has phone use on goes to the app: tap, swipe, ui_tree, screenshot carry its bubble', async () => {
  const { merged, requests, reply, adbCalls } = rig(BOTH, ADB_BOTH);
  const swipe = merged.swipe(ADB_S23, { x: 720, y: 5 }, { x: 720, y: 1800 }, 400, { job: 'run1', by: 'Konrad' });
  await tick();
  assert.deepEqual([requests[0]?.deviceId, requests[0]?.op, requests[0]?.job, requests[0]?.by], [S23, 'swipe', 'run1', 'Konrad']);
  reply(S23, requests[0].id);
  await swipe;
  const tree = merged.uiTree(ADB_S23, { job: 'run1' });
  await tick();
  assert.equal(requests[1]?.op, 'ui_tree');
  reply(S23, requests[1].id, { nodes: [] });
  assert.equal((await tree).serial, S23);
  const shot = merged.screenshot(ADB_S23, { job: 'run1' });
  await tick();
  assert.equal(requests[2]?.op, 'screenshot');
  reply(S23, requests[2].id, { data: 'AAAA', mime: 'image/png', width: 1, height: 1 });
  await shot;
  const tap = merged.tap(ADB_S23, 1, 2, { job: 'run1' });
  await tick();
  assert.equal(requests[3]?.op, 'tap');
  reply(S23, requests[3].id);
  await tap;
  assert.deepEqual(adbCalls, [], 'ADB ran nothing: no uiautomator session unbinds the accessibility service');
});

test('phone.wait text with an ADB serial polls through the app, never with an ADB ui_tree', async () => {
  const { merged, requests, reply, adbCalls } = rig(BOTH, ADB_BOTH);
  const waiting = waitForPhone(merged, ADB_S23, { for: 'text', value: 'Allow', timeoutS: 5 }, { job: 'run1' });
  await tick();
  assert.equal(requests[0]?.op, 'state');
  reply(S23, requests[0].id, { interactive: true, locked: false, biometric: false, pkg: 'com.example', title: 'Example' });
  await tick();
  assert.equal(requests[1]?.op, 'ui_tree');
  assert.deepEqual(requests[1]?.args, { passive: true });
  reply(S23, requests[1].id, { nodes: [{ pkg: 'com.example', text: 'Allow' }] });
  const result = await waiting;
  assert.equal(result.met, true);
  assert.deepEqual(adbCalls, []);
});

test('the app of the phone has phone use off: ADB drives it as before (nothing could show a bubble)', async () => {
  const { merged, requests, adbCalls } = rig(BOTH, ADB_BOTH);
  await merged.tap(ADB_S9, 3, 4);
  await merged.uiTree(ADB_S9);
  assert.deepEqual(adbCalls, [`tap ${ADB_S9}`, `uiTree ${ADB_S9}`]);
  assert.deepEqual(requests, []);
});

test('no unambiguous match, no rerouting: unknown model, two ADB phones of one model, two app phones of one model', async () => {
  const unknown = rig(BOTH, [{ serial: 'R5CT0000' }]);
  await unknown.merged.tap('R5CT0000', 1, 1);
  assert.deepEqual(unknown.adbCalls, ['tap R5CT0000']);

  const twoAdb = rig(BOTH, [{ serial: 'a:1', model: 'SM S918B' }, { serial: 'b:2', model: 'SM S918B' }]);
  await twoAdb.merged.tap('a:1', 1, 1);
  assert.deepEqual(twoAdb.adbCalls, ['tap a:1'], 'two ADB phones of this model: which one is the app phone is a guess');

  const twoApp = rig([...BOTH, { id: 'dev_s23000000002', model: 'samsung SM-S918B', ready: true }], ADB_BOTH);
  await twoApp.merged.tap(ADB_S23, 1, 1);
  assert.deepEqual(twoApp.adbCalls, [`tap ${ADB_S23}`]);
  assert.deepEqual(twoApp.requests, []);

  const other = rig([{ id: S23, model: 'samsung SM-S918B', ready: true }], [{ serial: ADB_S9, model: 'SM G960U' }]);
  await other.merged.tap(ADB_S9, 1, 1);
  assert.deepEqual(other.adbCalls, [`tap ${ADB_S9}`], 'another model is another phone');
});

test('a key only ADB presses stays with ADB; the keys of the app go through it', async () => {
  const { merged, requests, reply, adbCalls } = rig(BOTH, ADB_BOTH);
  assert.equal(await merged.key(ADB_S23, 'delete'), 'KEYCODE_DEL');
  assert.deepEqual(adbCalls, [`key ${ADB_S23} delete`]);
  const back = merged.key(ADB_S23, 'back', { job: 'run1' });
  await tick();
  assert.deepEqual([requests[0]?.deviceId, requests[0]?.op], [S23, 'key']);
  reply(S23, requests[0].id, { key: 'back' });
  assert.equal(await back, 'back');
  assert.equal(adbCalls.length, 1);
});

test('a phone that goes offline from the app (socket ended) is driven over ADB again', async () => {
  const { merged, adbCalls, bus } = rig(BOTH, ADB_BOTH);
  bus.emit('phoneUse.attached', { deviceId: S23, on: false });
  await merged.tap(ADB_S23, 1, 1);
  assert.deepEqual(adbCalls, [`tap ${ADB_S23}`]);
});
