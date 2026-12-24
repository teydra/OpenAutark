// Bug of 06.12.2026 (S23): an agent's phone steps over ADB showed no bubble, and the bubble flickered. Rule: every agent
// step on a person's phone goes through the Autark app when the app on that same phone has phone use on – the app has the
// bubble and the person's Pause and ✕, and no ADB `uiautomator dump` runs (Android unbinds the app's accessibility service
// while one runs: the overlay goes and the app reports 'phone use off'). Without any app of that phone's model, ADB drives.
// Bug of 12.12.2026 (S9): status was refused on an ADB serial while ui_tree, open and screenshot ran – two rules. The switch
// holds for every step or for none: any app phone that could be this ADB phone has phone use off → refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import { encodePng } from '../../../src/runtime/computer/png.ts';
import { MemoryLogger } from '../fakes.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { waitForPhone } from '../../../src/runtime/phone/wait.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { recordingBus } from '../devices/fakes.ts';
import { utf8 } from './fakes.ts';

const S23 = 'dev_s23000000001';
const S9 = 'dev_s9000000001';
const ADB_S23 = 'adb-R5CW60H2F9W-lrgrFV._adb-tls-connect._tcp';
const ADB_S9 = '414537364e473098';
const tick = () => new Promise((resolve) => setImmediate(resolve));

interface Phone { id: string; model: string; ready: boolean }

function rig(phones: Phone[], adbDevices: Array<{ serial: string; model?: string; state?: string; transport?: string }>, inventory: Device[] = []) {
  const { bus } = recordingBus();
  const app = new AppPhones({ bus, devices: () => inventory });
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
    // As AdbPhone.runMaintenance: the phone-use check sees the listed device before a command goes out.
    runMaintenance: async (serial: string, op: { kind: string }, _signal: AbortSignal, check: (serial: string, device?: unknown) => Promise<void>) => {
      await check(serial, (await adb.devices()).find((device) => device.serial === serial));
      adbCalls.push(`${op.kind} ${serial}`);
      return {};
    },
    pair: async () => ({ address: '' }), connect: async () => ({ address: '', already: false }), disconnect: async () => ({ serial: '', was: false }), discover: async () => [], attached: () => [], installed: () => false,
  };
  return { merged: mergedPhones(adb as never, app), app, requests, reply, adbCalls, bus };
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

type Merged = ReturnType<typeof rig>['merged'];
const status = (merged: Merged, serial: string) => merged.maintenance!(serial, { kind: 'status' }, new AbortController().signal);

/** Every phone.* step that reaches a phone by its serial, maintenance included. */
const STEPS: Array<[string, (merged: Merged, serial: string) => Promise<unknown>]> = [
  ['status', status],
  ['apps', (merged, serial) => merged.maintenance!(serial, { kind: 'apps', action: 'list' }, new AbortController().signal)],
  ['screenshot', (merged, serial) => merged.screenshot(serial)],
  ['ui_tree', (merged, serial) => merged.uiTree(serial)],
  ['state (wait)', (merged, serial) => merged.state(serial)],
  ['appFor', async (merged, serial) => merged.appFor!(serial)],
  ['open', (merged, serial) => merged.open(serial, { url: 'https://example.com' })],
  ['tap', (merged, serial) => merged.tap(serial, 1, 2)],
  ['swipe', (merged, serial) => merged.swipe(serial, { x: 1, y: 2 }, { x: 3, y: 4 })],
  ['type', (merged, serial) => merged.type(serial, 'hi')],
  ['key', (merged, serial) => merged.key(serial, 'back')],
  ['key only ADB presses', (merged, serial) => merged.key(serial, 'delete')],
  ['say', (merged, serial) => merged.say(serial, 'hi', undefined)],
  ['record', (merged, serial) => merged.record!(serial)],
  ['gesture', (merged, serial) => merged.gesture!(serial, [], { width: 1, height: 1 })],
  ['notifications', (merged, serial) => merged.notices(serial, 0)],
];

async function allRefused(rigged: ReturnType<typeof rig>, serial: string, why: RegExp) {
  for (const [name, step] of STEPS) await assert.rejects(step(rigged.merged, serial), why, `${name} must be refused`);
  assert.deepEqual(rigged.adbCalls, [], 'no ADB command ran');
  assert.deepEqual(rigged.requests, [], 'nothing was sent to an app');
}

const OFF = /Phone use is off for a matching Autark app phone\. Turn on Phone use in the Autark app on that phone\. No command was sent\.$/;
const S9_APP = { id: S9, model: 'samsung SM-G960U', ready: true };
const S9_OFF = { ...S9_APP, ready: false };
const S9_SECOND = 'dev_s9000000002';
const ONE_S9 = [{ serial: ADB_S9, model: 'SM G960U', transport: '7' }];

test('phone use off: every step on that ADB serial is refused with the same words, nothing is sent', async () => {
  await allRefused(rig([S9_OFF], ONE_S9), ADB_S9, OFF);
});

test('two connected app entries of one model that disagree: every ADB step is refused and names the one that is on', async () => {
  // Two apps on one phone (release and preview build), or two phones of one model: ADB cannot say which.
  const rigged = rig([S9_OFF, { ...S9_APP, id: S9_SECOND }], ONE_S9);
  await allRefused(rigged, ADB_S9, new RegExp(`Phone use is off for a matching Autark app phone\\..*${S9_SECOND} has it on.*No command was sent\\.$`));
  // The app serial stays a way of its own: the one named goes to that app, the other one says it is off itself.
  const tap = rigged.merged.tap(S9_SECOND, 1, 2);
  await tick();
  assert.deepEqual([rigged.requests[0]?.deviceId, rigged.requests[0]?.op], [S9_SECOND, 'tap']);
  rigged.reply(S9_SECOND, rigged.requests[0].id);
  await tap;
  assert.deepEqual(rigged.adbCalls, []);
});

test('an ADB phone without a model while an app phone is attached: refused, not guessed', async () => {
  await allRefused(rig([S9_OFF], [{ serial: 'R5CT0000' }]), 'R5CT0000', /Could not match this ADB serial .* No command was sent\./);
});

test('an app phone without a model may be this phone: with phone use off every step is refused', async () => {
  await allRefused(rig([{ ...S9_OFF, model: '' }], ONE_S9), ADB_S9, OFF);
});

test('a ready app with unknown hardware still blocks maintenance, even beside a known match', async () => {
  // Alone it is not certainly this phone, beside the matching one it makes two: ADB both times.
  for (const phones of [[{ id: S23, model: '', ready: true }], [S9_APP, { id: S23, model: '', ready: true }]]) {
    const { merged, requests, adbCalls } = rig(phones, ONE_S9);
    await merged.tap(ADB_S9, 1, 1);
    await assert.rejects(status(merged, ADB_S9), /Could not match/);
    assert.deepEqual(adbCalls, [`tap ${ADB_S9}`]);
    assert.deepEqual(requests, []);
  }
});

test('two ADB phones of one model and its app off: neither is driven', async () => {
  const rigged = rig([S9_OFF], [{ serial: 'a:1', model: 'SM G960U' }, { serial: 'b:2', model: 'SM G960U' }]);
  await allRefused(rigged, 'a:1', OFF);
  await allRefused(rigged, 'b:2', OFF);
});

test('the older entry of a re-paired phone is no longer connected: it decides nothing, every step goes to the connected one', async () => {
  const rigged = rig([S9_OFF, { ...S9_APP, id: S9_SECOND }], ONE_S9);
  rigged.bus.emit('phoneUse.attached', { deviceId: S9, on: false });
  const tap = rigged.merged.tap(ADB_S9, 1, 2);
  await tick();
  assert.deepEqual([rigged.requests[0]?.deviceId, rigged.requests[0]?.op], [S9_SECOND, 'tap']);
  rigged.reply(S9_SECOND, rigged.requests[0].id);
  await tap;
  assert.deepEqual(rigged.adbCalls, []);
  await status(rigged.merged, ADB_S9);
  assert.deepEqual(rigged.adbCalls, [`status ${ADB_S9}`]);
});

// A reply from the previous Android patch is still a failed screenshot.
const unsupported = { unsupported: 'screenshot_before_android_11' };

test('Pause and End refuse screenshots even while desktop readiness stays on', async () => {
  const { merged, bus, requests, adbCalls } = rig([S9_APP], ONE_S9);
  for (const code of ['paused', 'ended']) {
    const shot = merged.screenshot(ADB_S9);
    await tick();
    bus.emit('phoneUse.reply', { deviceId: S9, id: requests.at(-1)!.id, error: { code, message: code } });
    await assert.rejects(shot, new RegExp(code));
  }
  assert.deepEqual(adbCalls, []);
});

test('a lost reply and a socket drop during selection never grant ADB access', async () => {
  for (const pending of [true, false]) {
    const { merged, bus, adbCalls, requests } = rig([S9_APP], ONE_S9);
    const shot = merged.screenshot(ADB_S9);
    if (pending) await tick();
    bus.emit('phoneUse.attached', { deviceId: S9, on: false });
    await assert.rejects(shot, pending ? /went offline/ : /Could not match/);
    assert.equal(requests.length, pending ? 1 : 0);
    await assert.rejects(merged.screenshot(), /Could not match/);
    assert.deepEqual(adbCalls, []);
  }
});

test('reconnecting the same ready app during selection invalidates the pending screenshot', async () => {
  const { merged, bus, requests, adbCalls } = rig([S9_APP], ONE_S9);
  const shot = merged.screenshot(ADB_S9);
  bus.emit('phoneUse.attached', { deviceId: S9, on: false });
  bus.emit('phoneUse.attached', { deviceId: S9, on: true, model: S9_APP.model, ready: true });
  await assert.rejects(shot, /Could not match/);
  assert.deepEqual([requests, adbCalls], [[], []]);
});

test('a second ADB device with unknown hardware prevents screenshot routing to a matching app', async () => {
  for (const other of [{ serial: 'second' }, { serial: 'second', model: '---', state: 'offline' }]) {
    const { merged, bus, reply, requests, adbCalls } = rig([S9_APP], [...ONE_S9, { ...other, transport: '8' }]);
    bus.on('phoneUse.request', ({ deviceId, id }) => reply(deviceId, id, { data: 'AAAA', width: 1, height: 1 }));
    await assert.rejects(merged.screenshot(ADB_S9), /Could not match/);
    assert.deepEqual([requests, adbCalls], [[], []]);
    assert.equal((await merged.screenshot(S9)).serial, S9);
    assert.deepEqual(requests.map(({ deviceId, op }) => [deviceId, op]), [[S9, 'screenshot']]);
    assert.deepEqual(adbCalls, []);
  }
});

test('an unknown app attaching while the matching app list resolves cancels screenshot dispatch', async () => {
  const { merged, app, bus, requests, adbCalls } = rig([S9_APP], ONE_S9);
  const devices = app.devices.bind(app);
  app.devices = async () => {
    const listed = await devices();
    bus.emit('phoneUse.attached', { deviceId: S9_SECOND, on: true, ready: true });
    return listed;
  };
  await assert.rejects(merged.screenshot(ADB_S9), /Could not match/);
  assert.deepEqual([requests, adbCalls], [[], []]);
});

test('ambiguous models, duplicate serials and missing targets cannot select ADB screenshots', async () => {
  for (const { merged, adbCalls, requests } of [
    rig([S9_APP, { ...S9_APP, id: S9_SECOND }], ONE_S9),
    rig([{ ...S9_APP, model: '' }], ONE_S9),
    rig([S9_APP], [...ONE_S9, { ...ONE_S9[0], serial: 'second', transport: '8' }]),
    rig([], [...ONE_S9, { ...ONE_S9[0], transport: '8' }]),
    rig([], [{ serial: ADB_S9, model: 'SM G960U' }]),
    rig([], [...ONE_S9, { ...ONE_S9[0], serial: 'duplicate-transport' }]),
    rig([S9_APP], []),
    rig([S9_APP], [{ ...ONE_S9[0], state: 'offline' }]),
  ]) {
    await assert.rejects(merged.screenshot(ADB_S9), /Could not match|not connected|offline/);
    assert.deepEqual([requests, adbCalls], [[], []]);
  }
});

const paired: Device = {
  id: S9, name: 'Renamed phone', kind: 'phone', role: 'client', fingerprint: 'test',
  addresses: [], caps: {}, status: 'offline', self: false, pairedAt: 1,
};

test('a fresh driver refuses ADB screenshots before a paired phone reconnects', async () => {
  const { merged, bus, requests, adbCalls } = rig([], ONE_S9, [paired]);
  await assert.rejects(merged.screenshot(ADB_S9), /Could not match/);
  await assert.rejects(merged.screenshot(), /Could not match/);
  bus.emit('phoneUse.attached', { deviceId: S9, on: true, model: S9_APP.model, ready: false });
  await assert.rejects(merged.screenshot(ADB_S9), /Phone use is off/);
  assert.deepEqual(requests, []);
  assert.deepEqual(adbCalls, []);
});

test('one matching live app cannot identify an ADB serial while another paired phone has unknown hardware', async () => {
  const inventory = [{ ...paired, status: 'online' as const }, { ...paired, id: S9_SECOND }];
  const { merged, bus, reply, requests, adbCalls } = rig([S9_APP], ONE_S9, inventory);
  // Settle an erroneous dispatch immediately so a regression never waits for the app timeout.
  bus.on('phoneUse.request', ({ deviceId, id }) => reply(deviceId, id, { data: 'AAAA', mime: 'image/png', width: 1, height: 1 }));
  await assert.rejects(merged.screenshot(ADB_S9), /Could not match/);
  assert.deepEqual(requests, []);
  assert.deepEqual(adbCalls, []);
});

test('an unrelated live app cannot account for another paired phone', async () => {
  const { merged, adbCalls } = rig([BOTH[0]], ONE_S9, [paired]);
  await assert.rejects(merged.screenshot(ADB_S9), /Could not match/);
  assert.deepEqual(adbCalls, []);
});

test('unmanaged capture pins the sole selected transport and never reselects after reconnect', async () => {
  const { bus } = recordingBus();
  const inventory: Device[] = [];
  const app = new AppPhones({ bus, devices: () => inventory });
  const calls: string[][] = [];
  let listing = 'emulator-5554 device model:sdk transport_id:7';
  const adb = new AdbPhone({
    log: new MemoryLogger(), env: {}, home: '/test', platform: 'linux', exists: (file) => file === '/usr/bin/adb',
    exec: async (_command, args) => {
      calls.push(args);
      const stdout = args[0] === 'devices' ? utf8(`List of devices attached\n${listing}\n`)
        : encodePng({ width: 1, height: 1, channels: 3, pixels: new Uint8Array(3) });
      return { code: 0, stdout, stderr: '' };
    },
  });
  const merged = mergedPhones(adb, app);
  const screenshot = adb.screenshot.bind(adb);
  adb.screenshot = (...args) => {
    listing = 'replacement device model:SM_G960U transport_id:8';
    return screenshot(...args);
  };
  assert.equal((await merged.screenshot()).serial, 'emulator-5554');
  assert.deepEqual(calls, [['devices', '-l'], ['-t', '7', 'exec-out', 'screencap', '-p']]);
  calls.length = 0;
  adb.screenshot = (...args) => {
    inventory.push(paired);
    return screenshot(...args);
  };
  await assert.rejects(merged.screenshot('replacement'), /Could not match/);
  assert.deepEqual(calls, [['devices', '-l']]);
  inventory.pop();
  calls.length = 0;
  await assert.rejects(merged.screenshot('emulator-5554'), /not connected/);
  adb.screenshot = (...args) => {
    bus.emit('phoneUse.attached', { deviceId: S9, on: true, model: S9_APP.model, ready: true });
    return screenshot(...args);
  };
  await assert.rejects(merged.screenshot('replacement'), /Could not match/);
  assert.deepEqual(calls, [['devices', '-l'], ['devices', '-l']]);
});

test('a distinct unmanaged model remains available beside an app with Phone use off', async () => {
  const { merged, adbCalls, requests } = rig([BOTH[1]], [
    { serial: ADB_S23, model: 'SM S918B', transport: '9' },
    { serial: 'unknown', transport: '10' },
  ], [paired]);
  await merged.screenshot(ADB_S23);
  assert.deepEqual(adbCalls, [`screenshot ${ADB_S23}`]);
  assert.deepEqual(requests, []);
});

test('missing or mixed results, text errors and direct app requests never fall back', async () => {
  const { merged, requests, reply, adbCalls, bus } = rig([S9_APP], ONE_S9);
  for (const result of [unsupported, {}, null, { ...unsupported, error: 'off' }, { unsupported: true }]) {
    const shot = merged.screenshot(ADB_S9);
    await tick();
    reply(S9, requests.at(-1)!.id, result);
    await assert.rejects(shot, /no screenshot/);
  }
  for (const code of ['off', 'conflict', 'unavailable', 'timeout']) {
    const shot = merged.screenshot(ADB_S9);
    await tick();
    bus.emit('phoneUse.reply', { deviceId: S9, id: requests.at(-1)!.id, error: { code, message: 'Screenshots need Android 11 or newer.' } });
    await assert.rejects(shot, /Android 11/);
  }
  const direct = merged.screenshot(S9);
  await tick();
  reply(S9, requests.at(-1)!.id, unsupported);
  await assert.rejects(direct, /no screenshot/);
  assert.deepEqual(adbCalls, []);
});

test('no app phone at all (an emulator, a phone without the app): ADB as before', async () => {
  const { merged, requests, adbCalls } = rig([], [{ serial: 'emulator-5554', model: 'sdk_gphone64_x86_64', transport: '3' }]);
  await merged.tap('emulator-5554', 1, 1);
  await merged.screenshot('emulator-5554');
  await status(merged, 'emulator-5554');
  assert.deepEqual(adbCalls, ['tap emulator-5554', 'screenshot emulator-5554', 'status emulator-5554']);
  assert.deepEqual(requests, []);
});

test('an ADB serial that no phone carries, or one that is not ready, is left to ADB to say so', async () => {
  const { merged, adbCalls } = rig([S9_OFF], []);
  await merged.tap('gone:1', 1, 1);
  assert.deepEqual(adbCalls, ['tap gone:1']);
});

test('no unambiguous match, no rerouting: two ADB phones of one model, two app phones of one model, all of them on', async () => {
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
