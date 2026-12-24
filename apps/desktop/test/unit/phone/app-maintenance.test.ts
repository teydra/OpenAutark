// Quest 3.1.31 step 2, PR 1 (10.12.2026): phone.status and phone.logcat on a phone linked through the Autark app answer over the link
// (read-only, Autark's own log only); phone use off refuses both before anything is sent; every other maintenance tool says that
// it needs ADB and that no command was sent; an explicit ADB serial still goes to ADB; an older app is told to update.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { LOG_CHARS_MAX, LOG_LINES_MAX, type Maintenance } from '../../../src/runtime/phone/maintenance.ts';
import { maintenanceTools } from '../../../src/runtime/phone/maintenance-tools.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { recordingBus } from '../devices/fakes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const S23 = 'dev_s23000000001';
const S9 = 'dev_s9000000001';
const ADB_S9 = '414537364e473098';
const signal = () => new AbortController().signal;
const tick = () => new Promise((resolve) => setImmediate(resolve));

function rig(phones: Array<{ id: string; model?: string; ready: boolean }>) {
  const { bus } = recordingBus();
  const app = new AppPhones({ bus, devices: () => [] });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => requests.push(request));
  for (const phone of phones) bus.emit('phoneUse.attached', { deviceId: phone.id, on: true, model: phone.model, ready: phone.ready });
  const adbCalls: string[] = [];
  const stub = async () => ({} as never);
  const adb = {
    available: async () => true, devices: async () => [], screenshot: stub, state: stub, uiTree: stub, tap: stub, swipe: stub, type: stub, open: stub, key: stub, say: stub,
    pair: stub, connect: stub, disconnect: stub, discover: async () => [], attached: () => [], installed: () => true,
    runMaintenance: async (serial: string | undefined, op: Maintenance) => { adbCalls.push(`${op.kind} ${serial}`); return { via: 'adb', serial, ...(op.kind === 'status' ? { online: true } : {}) }; },
  };
  const merged = mergedPhones(adb as never, app);
  const answer = (index: number, result: unknown) => bus.emit('phoneUse.reply', { deviceId: requests[index].deviceId, id: requests[index].id, result });
  const refuse = (index: number, code: string, message: string) => bus.emit('phoneUse.reply', { deviceId: requests[index].deviceId, id: requests[index].id, error: { code, message } });
  return { merged, app, bus, requests, adbCalls, answer, refuse };
}

const ONE = [{ id: S23, model: 'samsung SM-S918B', ready: true }];

test('phone.status on an app phone is asked over the link and answers in the ADB route’s shape, without ADB', async () => {
  const { merged, requests, adbCalls, answer } = rig(ONE);
  const status = merged.maintenance!(undefined, { kind: 'status' }, signal()) as Promise<Record<string, unknown>>;
  await tick();
  assert.deepEqual([requests.length, requests[0].deviceId, requests[0].op, requests[0].args], [1, S23, 'status', {}]);
  answer(0, { model: 'SM-S918B', androidVersion: '15', appVersion: '0.3.44', batteryPercent: 72, charging: true, display: 'off', interactive: false, locked: true, network: 'mobile', freeStorageMb: 51234 });
  assert.deepEqual(await status, {
    serial: S23, online: true, state: 'device', via: 'autark-app', phoneUse: 'on', display: 'off', interactive: false, locked: true, batteryPercent: 72, charging: true,
    androidVersion: '15', model: 'SM-S918B', appVersion: '0.3.44', network: 'mobile', freeStorageMb: 51234, adb: 'off',
  });
  assert.deepEqual(adbCalls, []);
});

test('phone.status says that the black cover is up, and nothing about it when it is not', async () => {
  for (const [covered, told] of [[true, true], [false, undefined], ['yes', undefined]]) {
    const { merged, answer } = rig(ONE);
    const status = merged.maintenance!(undefined, { kind: 'status' }, signal()) as Promise<Record<string, unknown>>;
    await tick();
    answer(0, { display: 'on', interactive: true, locked: false, covered });
    assert.equal((await status).covered, told);
  }
});

test('a status field the app cannot read or sends wrongly is left out, not faked', async () => {
  const { merged, answer } = rig(ONE);
  const status = merged.maintenance!(S23, { kind: 'status' }, signal()) as Promise<Record<string, unknown>>;
  await tick();
  answer(0, { model: 'SM-S918B', display: 'weird', batteryPercent: 500, charging: 'yes', network: 'wifi7', freeStorageMb: -4 });
  assert.deepEqual(await status, { serial: S23, online: true, state: 'device', via: 'autark-app', phoneUse: 'on', model: 'SM-S918B', adb: 'off' });
});

test('let_through goes with the agent’s name, so its name stays on the bubble; a status goes without', async () => {
  const { app, requests } = rig(ONE);
  void app.maintainStep(S23, 'let_through', { ms: 900 }, { by: 'Builder', signal: signal() } as never).catch(() => undefined);
  void app.maintainStep(S23, 'status', {}, { by: 'Builder', signal: signal() } as never).catch(() => undefined);
  await tick();
  assert.deepEqual(requests.map(({ op, by }) => [op, by]), [['let_through', 'Builder'], ['status', undefined]]);
});

test('phone.logcat on an app phone asks for Autark’s own log, bounds it again, and says plainly that it is that log only', async () => {
  const { merged, requests, answer } = rig(ONE);
  const since = '2026-12-09T12:00:00Z';
  const log = merged.maintenance!(S23, { kind: 'logcat', count: 50, tag: 'Autark', priority: 'W', since }, signal()) as Promise<{ lines: string[]; truncated: boolean; scope: string; via: string; serial: string }>;
  await tick();
  assert.deepEqual([requests[0].op, requests[0].args], ['logcat', { count: 50, priority: 'W', tag: 'Autark', sinceMs: Date.parse(since) }]);
  answer(0, { lines: Array.from({ length: 80 }, (_, index) => `1771761600.000000  1  1 W Autark: line ${index}`), truncated: false });
  const result = await log;
  assert.equal(result.lines.length, 50);
  assert.equal(result.lines.at(-1), '1771761600.000000  1  1 W Autark: line 79');
  assert.equal(result.truncated, true);
  assert.equal(result.via, 'autark-app');
  assert.match(result.scope, /Autark’s own log on this phone only.*not the whole phone’s log/);
  assert.match(result.scope, new RegExp(`${LOG_LINES_MAX} lines within ${LOG_CHARS_MAX} characters`));
});

test('the byte cap holds on the PC too, whatever the phone sends', async () => {
  const { merged, answer } = rig(ONE);
  const log = merged.maintenance!(S23, { kind: 'logcat', count: 500 }, signal()) as Promise<{ lines: string[]; truncated: boolean }>;
  await tick();
  answer(0, { lines: Array.from({ length: 500 }, (_, index) => 'x '.repeat(500) + index), truncated: false });
  const result = await log;
  assert.ok(result.lines.reduce((sum, line) => sum + JSON.stringify(line).length + 1, 0) <= LOG_CHARS_MAX);
  assert.equal(result.truncated, true);
});

test('phone.logcat over the link takes no package (other apps need ADB) and a bad ask is refused before anything is sent', async () => {
  const { merged, requests } = rig(ONE);
  await assert.rejects(merged.maintenance!(S23, { kind: 'logcat', package: 'com.example' }, signal()), /Autark’s own log only.*Other apps’ logs need ADB\. No command was sent/);
  await assert.rejects(merged.maintenance!(S23, { kind: 'logcat', priority: 'X' as never }, signal()), /priority V, D, I, W, E or F/);
  await assert.rejects(merged.maintenance!(S23, { kind: 'logcat', count: 9999 }, signal()), /count must be/);
  assert.equal(requests.length, 0);
});

test('phone use off refuses both status and logcat with the known line, and sends nothing', async () => {
  const { merged, requests, adbCalls } = rig([{ id: S23, model: 'samsung SM-S918B', ready: false }]);
  const line = { message: 'Phone use is off. Turn on Phone use in the Autark app on that phone. No command was sent.' };
  await assert.rejects(merged.maintenance!(S23, { kind: 'status' }, signal()), line);
  await assert.rejects(merged.maintenance!(undefined, { kind: 'status' }, signal()), line);
  await assert.rejects(merged.maintenance!(S23, { kind: 'logcat' }, signal()), line);
  assert.deepEqual([requests.length, adbCalls.length], [0, 0]);
});

test('every maintenance tool without a link route says that it needs ADB, how the person gives it, and that no command was sent', async () => {
  for (const ready of [true, false]) {
    const { merged, requests, adbCalls } = rig([{ id: S23, model: 'samsung SM-S918B', ready }]);
    const ops: Maintenance[] = [
      { kind: 'install', apk: '/w/a.apk' }, { kind: 'setting', action: 'get', namespace: 'system', key: 'screen_off_timeout' },
      { kind: 'apps', action: 'list' }, { kind: 'apps', action: 'force-stop', package: 'com.example' },
    ];
    for (const op of ops) {
      for (const serial of [S23, undefined]) {
        await assert.rejects(merged.maintenance!(serial, op, signal()), (error: Error) => {
          assert.match(error.message, ready ? new RegExp(`^phone\\.${op.kind} needs ADB\\. The person switches on Full access in the settings of the Autark app`) : /^Phone use is off/);
          assert.match(error.message, /No command was sent\.$/);
          return true;
        });
      }
    }
    assert.deepEqual([requests.length, adbCalls.length], [0, 0]);
  }
});

test('an explicit ADB serial still goes to ADB, with an app phone of another model attached', async () => {
  const { merged, requests, adbCalls } = rig(ONE);
  assert.deepEqual(await merged.maintenance!(ADB_S9, { kind: 'status' }, signal()), { via: 'adb', serial: ADB_S9, online: true, adb: 'up' });
  assert.deepEqual(await merged.maintenance!(ADB_S9, { kind: 'install', apk: '/w/a.apk' }, signal()), { via: 'adb', serial: ADB_S9 });
  assert.deepEqual(adbCalls, [`status ${ADB_S9}`, `install ${ADB_S9}`]);
  assert.equal(requests.length, 0);
});

test('with no app phone attached, maintenance goes to ADB as before', async () => {
  const { merged, requests, adbCalls } = rig([]);
  await merged.maintenance!(undefined, { kind: 'logcat' }, signal());
  assert.deepEqual([adbCalls, requests.length], [['logcat undefined'], 0]);
});

test('an older Autark app that does not know the request is told to update, not left to a raw error', async () => {
  const { merged, refuse } = rig(ONE);
  const status = merged.maintenance!(S23, { kind: 'status' }, signal());
  await tick();
  refuse(0, 'bad_request', 'Unknown step status.');
  await assert.rejects(status, { message: 'This Autark app version cannot report its status yet – update the Autark app on that phone (it updates itself); no read ran.' });
  const log = merged.maintenance!(S23, { kind: 'logcat' }, signal());
  await tick();
  refuse(1, 'bad_request', 'Unknown step logcat.');
  await assert.rejects(log, /cannot read its log yet – update the Autark app/);
});

test('several app phones and none named: the call names the problem and sends nothing', async () => {
  const { merged, requests } = rig([...ONE, { id: S9, model: 'samsung SM-G960U', ready: true }]);
  await assert.rejects(merged.maintenance!(undefined, { kind: 'status' }, signal()), /Several phones are connected.*pass one of those as device/);
  assert.equal(requests.length, 0);
});

test('the tool texts say which route each tool has', () => {
  const tools = new Map(maintenanceTools({ maintenance: async () => ({}) }).map((tool) => [tool.name, tool.description]));
  assert.match(tools.get('phone.status')!, /the person's phone with the Autark app, phones over ADB/);
  assert.match(tools.get('phone.logcat')!, /Over the Autark app \(Phone use on\) it reads Autark's own log only/);
  for (const name of ['phone.install', 'phone.setting', 'phone.apps']) assert.match(tools.get(name)!, /over ADB, also through the Autark app with Full access on/);
});

test('the tool passes its run as job: the read carries it, the person’s ✕ for that job refuses it, and the run’s end reaches the phone', async () => {
  const { merged, bus, requests, answer } = rig(ONE);
  const tool = maintenanceTools(merged).find((one) => one.name === 'phone.status')!;
  const read = tool.run({}, { runId: 'run_abc', signal: signal() } as never);
  await tick();
  assert.deepEqual([requests[0].op, requests[0].job], ['status', 'run_abc']);
  bus.emit('phoneUse.reply', { deviceId: S23, id: requests[0].id, error: { code: 'ended', message: 'The person ended phone use for this task with ✕.' } });
  await assert.rejects(read, (error: unknown) => error instanceof WorkforceError && error.message.includes('✕'));
  const next = tool.run({}, { runId: 'run_abc', signal: signal() } as never);
  await tick();
  answer(1, { model: 'SM-S918B' });
  await next;
  bus.emit('run.upserted', { id: 'run_abc', status: 'done' } as never);
  assert.deepEqual([requests.at(-1)!.op, requests.at(-1)!.job], ['done', 'run_abc']);
});

test('the phone that is asked is the phone that is named in the answer, even when a second phone attaches after the pick', async () => {
  const { merged, app, bus, requests, answer } = rig(ONE);
  const devices = app.devices.bind(app);
  app.devices = async () => { const all = await devices(); bus.emit('phoneUse.attached', { deviceId: S9, on: true, model: 'samsung SM-G960U', ready: true }); return all; }; // S9 attaches while the list is read
  const status = merged.maintenance!(undefined, { kind: 'status' }, signal()) as Promise<Record<string, unknown>>;
  await tick();
  assert.deepEqual([requests[0].deviceId], [S23]);
  answer(0, { model: 'SM-S918B' });
  assert.equal((await status).serial, S23);
});

test('one app phone is picked once: the read goes to it, and several phones or an unknown serial are refused, sending nothing', async () => {
  const { merged, app, requests } = rig([...ONE, { id: S9, model: 'samsung SM-G960U', ready: true }]);
  await assert.rejects(merged.maintenance!(undefined, { kind: 'status' }, signal()), (error: Error) => /Several phones are connected through the Autark app/.test(error.message) && error.message.includes(S23) && error.message.includes(S9) && /pass one of those as device\. No command was sent\.$/.test(error.message));
  const devices = app.devices.bind(app);
  app.devices = async () => (await devices()).filter((phone) => phone.serial !== S9); // S9 detaches after the route was chosen
  await assert.rejects(merged.maintenance!(S9, { kind: 'logcat' }, signal()), (error: Error) => error.message.includes(S9) && error.message.includes(S23) && /pass one of those as device\. No command was sent\.$/.test(error.message));
  assert.equal(requests.length, 0);
});

test('the old-app and no-route lines say what is true: no read ran; the phone is linked through the app and the tool needs its ADB serial', async () => {
  const { merged } = rig(ONE);
  await assert.rejects(merged.maintenance!(S23, { kind: 'install', apk: '/w/a.apk' }, signal()), (error: Error) => /pass the ADB serial from phone\.status as device: no ADB phone here is surely this one/.test(error.message) && !/only/.test(error.message));
});
