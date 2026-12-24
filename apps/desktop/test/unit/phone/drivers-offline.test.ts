// Emulator proof of 23.12.2026 (3.1.40, Android 14 after a Force stop): the person's linked phone was only offline, and an
// agent's phone.ui_tree answered "adb (Android platform tools) is not installed on this PC", as if the person had to set up
// something. Rule: a step for a linked phone that is away says that and where to read since when and what brings it back. ADB
// answers for its own phones: for its serials, while one hangs on it, and where no phone is linked.
// Owns: that rule. Never: the choice between app and ADB while the app is attached (drivers-bubble.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { recordingBus } from '../devices/fakes.ts';

const S23 = 'dev_s23000000001';
const S9 = 'dev_s9000000001';
const phone = (id: string, more: Partial<Device> = {}): Device => ({ id, name: id, kind: 'phone', role: 'client', fingerprint: '', addresses: [], caps: {}, status: 'offline', self: false, ...more });

/** `adb`: what `adb devices` lists; null: adb is not installed here. */
function rig(inventory: Device[], adb: string[] | null, attached: string[] = []) {
  const { bus } = recordingBus();
  const app = new AppPhones({ bus, devices: () => inventory });
  const sent: string[] = [], ran: string[] = [];
  bus.on('phoneUse.request', (request) => sent.push(`${request.op} ${request.deviceId}`));
  const attach = (id: string, on = true) => bus.emit('phoneUse.attached', { deviceId: id, on, model: `model ${id}`, ready: true });
  for (const id of attached) attach(id);
  const listed = () => {
    if (!adb) throw new Error('adb is not installed on this PC');
    return adb.map((serial, i) => ({ serial, state: 'device', model: `Pixel ${i}`, transport: String(i + 1) }));
  };
  const run = (name: string) => async (serial?: string) => {
    const list = listed();
    if (!list.length) throw new Error('No Android phone is connected over ADB');
    if (serial && !list.some((one) => one.serial === serial)) throw new Error(`ADB knows no phone ${serial}`);
    ran.push(`${name} ${serial}`); return {} as never;
  };
  const fake = {
    available: async () => adb !== null, devices: async () => listed(), attached: () => adb ?? [], installed: () => adb !== null, discover: async () => [],
    ...Object.fromEntries(['screenshot', 'state', 'uiTree', 'tap', 'swipe', 'type', 'key', 'open', 'say', 'runMaintenance'].map((name) => [name, run(name)])),
  };
  return { merged: mergedPhones(fake as never, app), attach, sent, ran };
}

type Merged = ReturnType<typeof rig>['merged'];
const maintain = (kind: 'status' | 'logcat') => (merged: Merged, serial?: string) => merged.maintenance!(serial as string, { kind } as never, new AbortController().signal);
const STEPS: Array<[string, (merged: Merged, serial?: string) => Promise<unknown>]> = [
  ['ui_tree', (merged, serial) => merged.uiTree(serial)],
  ['screenshot', (merged, serial) => merged.screenshot(serial)],
  ['state', (merged, serial) => merged.state(serial)],
  ['open', (merged, serial) => merged.open(serial, { app: 'Maps' })],
  ['tap', (merged, serial) => merged.tap(serial, 1, 2)],
  ['key', (merged, serial) => merged.key(serial, 'back')],
  ['say', (merged, serial) => merged.say(serial, 'hi', undefined)],
  ['record', (merged, serial) => merged.record!(serial)],
  ['notifications', (merged, serial) => merged.notices(serial, 0)],
  ['a second screen', (merged, serial) => merged.adbLink!(serial)],
];
const MAINTENANCE: typeof STEPS = [['status', maintain('status')], ['logcat', maintain('logcat')]];

const AWAY = /^No phone is connected through the Autark app right now; phone\.status without a device says since when and what brings it back\. The step was not sent\.$/;
const S23_AWAY = new RegExp(`^Phone ${S23} is not connected through the Autark app right now; phone\\.status without a device says since when and what brings it back\\. The step was not sent\\.$`);

async function allSay(rigged: ReturnType<typeof rig>, steps: typeof STEPS, serial: string | undefined, why: RegExp, code?: string) {
  for (const [name, step] of steps) {
    await assert.rejects(step(rigged.merged, serial), (error: Error & { code?: string }) => {
      assert.match(error.message, why, name);
      if (code) assert.equal(error.code, code, name);
      return true;
    });
  }
  assert.deepEqual([rigged.sent, rigged.ran], [[], []], 'no step went out');
}

test('the linked phone is offline and adb is not installed: every step says it is away, none asks for adb', async () => {
  const rigged = rig([phone(S23)], null);
  await allSay(rigged, [...STEPS, ...MAINTENANCE], undefined, AWAY, 'unavailable');
  await allSay(rigged, [...STEPS, ...MAINTENANCE], S23, S23_AWAY, 'not_found');
});

test('adb is installed and no phone hangs on it: the same words', async () => {
  const rigged = rig([phone(S23)], []);
  await allSay(rigged, STEPS, undefined, AWAY, 'unavailable');
  await allSay(rigged, [...STEPS, ...MAINTENANCE], S23, S23_AWAY, 'not_found');
});

test('its link just ended and its row still says online: away as well; back again, the step goes to it', async () => {
  const rigged = rig([phone(S23, { status: 'online' })], null, [S23]);
  rigged.attach(S23, false);
  await allSay(rigged, STEPS, undefined, AWAY);
  rigged.attach(S23);
  void rigged.merged.tap(undefined, 1, 2).catch(() => undefined);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(rigged.sent, [`tap ${S23}`]);
});

test('named while another linked phone is there: that one is away, and nothing goes to the other', async () => {
  await allSay(rig([phone(S23), phone(S9, { status: 'online' })], null, [S9]), [...STEPS, ...MAINTENANCE], S23, S23_AWAY, 'not_found');
});

test('ADB answers for its own: a phone on it is driven, its serial is asked there, and without a linked phone its words stand', async () => {
  const beside = rig([phone(S23)], ['emulator-5554']);
  await beside.merged.uiTree(undefined);
  await beside.merged.tap('emulator-5554', 1, 2);
  assert.deepEqual(beside.ran, ['uiTree undefined', 'tap emulator-5554']);
  await allSay(rig([phone(S23)], []), [STEPS[0], ...MAINTENANCE], 'emulator-5554', /^No Android phone is connected over ADB$/);
  // no serial and an empty list: a status that waits for a restarting ADB phone keeps asking ADB
  await allSay(rig([phone(S23)], []), MAINTENANCE, undefined, /^No Android phone is connected over ADB$/);
  for (const inventory of [[], [phone(S23, { status: 'revoked' })], [phone(S23, { status: 'online' })], [phone(S23, { kind: 'pc' })]]) {
    await allSay(rig(inventory, null), [STEPS[0], STEPS[1], ...MAINTENANCE], undefined, /^adb is not installed on this PC$/);
  }
});
