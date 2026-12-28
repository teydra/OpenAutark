// ADB through the Autark app in the phone tools' one driver (drivers.ts with app-shell.ts): where a step goes once a phone has that
// link, that the phone never shows twice, what falls back to this PC's own ADB, and phone.connect, which gives an agent the serial.
// The phone answers the contract and adb really dials (shell-fakes.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { APP_TOO_OLD, appShell } from '../../../src/runtime/phone/app-shell.ts';
import { connectTools } from '../../../src/runtime/phone/connect-tools.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import type { Maintenance } from '../../../src/runtime/phone/maintenance.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { recordingBus } from '../devices/fakes.ts';
import { MemoryLogger } from '../fakes.ts';
import { dialingAdb, phoneShell } from './shell-fakes.ts';

const PIXEL = 'dev_pixel0000001';
const CABLE = { serial: '1A2B3C', state: 'device', model: 'Pixel_6' };
const INSTALL: Maintenance = { kind: 'install', apk: '/w/a.apk' };
const signal = () => new AbortController().signal;
const says = (state: string, why?: string) => (args: Record<string, unknown>) => (args.do === 'state' ? { result: { state, ...(why ? { why } : {}) } } : undefined);

function rig(t: TestContext, { direct = true } = {}) {
  const { bus } = recordingBus();
  const listed: Array<Record<string, unknown>> = [{ id: PIXEL, n: 4, name: 'Mia\'s Pixel', kind: 'phone' }];
  const app = new AppPhones({ bus, devices: () => listed as unknown as Device[] });
  const phone = phoneShell(bus, PIXEL);
  const steps: string[] = [];
  bus.on('phoneUse.request', (request) => {
    if (request.op === 'shell') return;
    steps.push(`app ${request.op} ${request.deviceId}`);
    queueMicrotask(() => bus.emit('phoneUse.reply', { deviceId: request.deviceId, id: request.id, result: {} }));
  });
  const use = (ready: boolean) => bus.emit('phoneUse.attached', { deviceId: PIXEL, on: true, model: 'Google Pixel 6', ready });
  use(true);
  const dial = dialingAdb();
  const at = { direct };
  let during = async (_serial: string): Promise<void> => {};
  const adb = Object.assign(dial, {
    attached: () => [...dial.others.map((item) => item.serial), ...dial.dialed.filter((serial) => !dial.gone.includes(serial))],
    installed: () => dial.here,
    // As AdbPhone.runMaintenance: the check sees the listed device before a command goes out.
    runMaintenance: async (serial: string, op: Maintenance, _signal: AbortSignal, check: (serial: string, device?: unknown) => Promise<void>) => {
      await check(serial, (await dial.devices()).find((item) => item.serial === serial));
      steps.push(`adb ${op.kind} ${serial}`);
      await during(serial);
      return {};
    },
  });
  const shell = appShell({
    bus, adb, log: new MemoryLogger(), useOf: (id) => app.useOf(id), direct: () => at.direct,
    agentsOff: (id) => listed.some((device) => device.id === id && Boolean(device.commOnly)),
  });
  t.after(() => shell.stop());
  const merged = mergedPhones(adb as never, app, shell);
  const connect = connectTools(merged).find((tool) => tool.name === 'phone.connect')!;
  const ctx = { services: { devices: { list: () => listed } }, status: () => {} } as unknown as ToolContext;
  const say = async (args: Record<string, unknown>) => (await connect.run(args as never, ctx)).content.map((part) => (part.type === 'text' ? part.text : '')).join('');
  return { merged, phone, dial, steps, use, listed, at, bus, connect, ctx, say, during: (fn: typeof during) => { during = fn; } };
}

test('a phone with ADB through its app is one phone still: in no list a second time, and a step on that serial goes to its app', async (t) => {
  const h = rig(t);
  assert.deepEqual(await h.merged.adbLink!(PIXEL), { shown: PIXEL }, 'asking alone opens nothing');
  assert.deepEqual(h.phone.asked, []);
  const link = await h.merged.adbLink!(undefined, true);
  assert.deepEqual(link, { shown: PIXEL, adb: h.dial.dialed[0] });
  assert.deepEqual((await h.merged.devices()).map((device) => device.serial), [PIXEL]);
  assert.deepEqual(h.merged.here(), { app: [PIXEL], adb: [] });
  assert.equal(await h.merged.adbOf!(PIXEL), link.adb);
  await h.merged.tap(link.adb, 1, 2);
  await h.merged.key(link.adb, 'back');
  assert.deepEqual(h.steps, [`app tap ${PIXEL}`, `app key ${PIXEL}`]);

  h.at.direct = false;
  assert.deepEqual(await h.merged.adbLink!(link.adb), { shown: PIXEL, adb: link.adb, relay: true }, 'through the meeting server: pictures stay small');
  h.use(false);
  await assert.rejects(h.merged.adbLink!(link.adb), /Phone use is off/);
  assert.deepEqual(h.dial.gone, [link.adb]);
  await h.merged.tap(link.adb, 1, 2);
  assert.equal(h.steps.at(-1), `app tap ${PIXEL}`, 'its name still means that phone, whose app answers for its switch');
});

test('a phone whose adb link runs through its app says that the link is up, and while adb is repaired it says that (23.12.2026)', async (t) => {
  const h = rig(t);
  const reach = async () => (await h.merged.devices()).map((device) => [device.serial, device.adb]);
  assert.deepEqual(await reach(), [[PIXEL, 'off']], 'nothing is open yet, and asking opens nothing');
  assert.deepEqual(h.phone.asked, []);
  await h.merged.adbLink!(PIXEL, true);
  assert.deepEqual(await reach(), [[PIXEL, 'up']]);
  h.dial.others.push({ ...CABLE, model: 'Galaxy_S9' });
  assert.deepEqual(await reach(), [[PIXEL, 'up'], [CABLE.serial, 'up']]);

  const known = await h.dial.devices();
  let asked = 0;
  const devices = h.dial.devices;
  Object.assign(h.dial, { known: () => known, repairing: () => true, devices: async () => { asked++; return devices(); } });
  assert.deepEqual(await reach(), [[PIXEL, 'repairing'], [CABLE.serial, 'repairing']]);
  assert.deepEqual(await h.merged.maintenance!(CABLE.serial, { kind: 'status' }, signal()), { serial: CABLE.serial, online: false, state: 'the adb link is being repaired, ask again in a few seconds', adb: 'repairing' });
  assert.equal(asked, 0, 'the status does not wait for adb meanwhile');
});

test('the app\'s way comes first; this PC\'s own ADB is taken where the app has none, and the reason goes along', async (t) => {
  const h = rig(t);
  h.dial.others.push(CABLE);
  h.phone.answer = says('off');
  assert.deepEqual(await h.merged.adbLink!(PIXEL, true), { shown: PIXEL, adb: CABLE.serial });
  h.phone.answer = () => ({ error: { code: 'bad_request', message: 'Unknown step shell.' } });
  assert.deepEqual(await h.merged.adbLink!(PIXEL, true), { shown: PIXEL, adb: CABLE.serial, why: APP_TOO_OLD }, 'an app from before it');
  h.dial.others.length = 0;
  await assert.rejects(h.merged.maintenance!(PIXEL, INSTALL, signal()), { code: 'unavailable', message: `phone.install needs ADB. ${APP_TOO_OLD}` });
  const why = 'The phone restarted; it waits for a Wi-Fi it knows.';
  h.phone.answer = says('waiting', why);
  assert.deepEqual(await h.merged.adbLink!(PIXEL, true), { shown: PIXEL, why });
  await assert.rejects(h.merged.maintenance!(PIXEL, INSTALL, signal()), { code: 'unavailable', message: `phone.install needs ADB. ${why}` });

  h.dial.others.push(CABLE);
  h.phone.answer = () => undefined;
  const link = await h.merged.adbLink!(PIXEL, true);
  assert.deepEqual(link, { shown: PIXEL, adb: h.dial.dialed[0] });
  assert.equal(await h.merged.adbOf!(PIXEL), link.adb);
});

test('maintenance opens it by itself; a phone with agents off gets nothing, and the day\'s limit is said plainly', async (t) => {
  const h = rig(t, { direct: false });
  await h.merged.maintenance!(PIXEL, INSTALL, signal());
  await h.merged.maintenance!(undefined, { kind: 'apps', action: 'list' }, signal());
  const [serial] = h.dial.dialed;
  assert.deepEqual([h.steps, h.dial.dialed.length], [[`adb install ${serial}`, `adb apps ${serial}`], 1]);

  h.listed[0].commOnly = true;
  h.bus.emit('numbers.changed', { list: 'devices' } as never);
  await assert.rejects(h.merged.maintenance!(PIXEL, INSTALL, signal()), /agents off/);
  await assert.rejects(h.merged.openShell!(PIXEL), /agents off/);
  assert.equal(h.steps.length, 2);
  delete h.listed[0].commOnly;

  h.phone.answer = (args) => (args.do === 'write' ? { error: { code: 'rate_limited', message: 'Over the daily transfer limit.' } } : undefined);
  h.during(async (open) => {
    const socket = h.dial.socket(open);
    const gone = new Promise((resolve) => { socket.once('close', resolve); });
    socket.write(Buffer.alloc(100));
    await gone;
    throw new Error('device not found');
  });
  await assert.rejects(h.merged.maintenance!(PIXEL, INSTALL, signal()), { code: 'rate_limited', message: /^phone\.install did not finish\. ADB through the Autark app has used up .* today/ });
  h.phone.answer = () => undefined;
  await assert.rejects(h.merged.maintenance!(PIXEL, INSTALL, signal()), { code: 'unavailable', message: /used up .* today/ });
});

test('phone.connect points to the PC with the app link, but a local link wins over stale reports', async (t) => {
  const h = rig(t);
  h.listed.push({ kind: 'pc', name: 'Phone Linux', n: 9, status: 'online', caps: { appPhones: [PIXEL] } });
  h.ctx.services.phones = { here: () => ({ app: [], adb: [] }) } as never;
  assert.match(await h.say({ phone: 4 }), /Phone Linux .*phone\.connect \{phone: 4, device: 9\}/);
  assert.deepEqual(h.phone.asked, []);
  h.ctx.services.phones = { here: () => h.merged.here() } as never;
  assert.match(await h.say({ phone: 4 }), /is open for my shell/);
});

test('phone.connect with phone gives an agent the serial for its own adb, off ends it', async (t) => {
  const h = rig(t);
  const told = await h.say({ phone: 4 });
  const [serial] = h.dial.dialed;
  assert.ok(told.startsWith(`ADB to Mia's Pixel is open for my shell on this PC: adb -s ${serial} shell …`), told);
  assert.equal(await h.say({ phone: PIXEL }), told, 'the same one again');
  assert.equal(await h.say({ off: 4 }), `ADB to the phone ${serial} is closed.`);
  assert.deepEqual(h.dial.gone, [serial]);
  assert.match(await h.say({ off: serial }), /was not connected/);
  assert.deepEqual(h.dial.gone, [serial], 'the PC\'s other phones are not touched');

  h.phone.answer = says('off');
  assert.match(await h.say({ phone: 4 }), /switches on Full access in the settings of the Autark app/);
  const no = 'The person does not let agents work on this phone: only they change that, there.';
  h.phone.answer = () => ({ error: { code: 'off', message: no } });
  assert.equal(await h.say({ phone: 4 }), no, 'the phone\'s own switch for agents, in its words');
  h.dial.here = false;
  assert.match(await h.say({ phone: 4 }), /not installed on this PC/);
  await assert.rejects(h.say({ phone: 9 }), /no phone in my device list/);
  for (const args of [{}, { phone: 4, off: 4 }, { phone: 4, address: '10.0.0.1:5555' }]) assert.throws(() => h.connect.describe!(args as never, h.ctx), /takes one of/);
});
