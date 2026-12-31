// iPhone control from the PC: what iph answers, which phone a step reaches, and what may be said about it afterwards.
// The answers here follow iph 0.1.21's source; none was recorded on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Device } from '../../../src/shared/model/devices.ts';
import { candidates, finished, handStep, IphoneCli, LOCKED, type Answer, type NativeCommands } from '../../../src/runtime/iphone-native/cli.ts';
import { reading, typingSteps } from '../../../src/runtime/iphone-native/backend.ts';
import { NativeHelper } from '../../../src/runtime/iphone-native/install.ts';
import { IphoneNativeService } from '../../../src/runtime/iphone-native/service.ts';
import { withNativeIphone } from '../../../src/runtime/iphone-native/wire.ts';
import { secondScreens } from '../../../src/runtime/phone/second-screen.ts';

const A = '00008140-000A11112222001C'; const B = '00008140-000B33334444001C';
const screen = { ok: true, outcome: 'done', screen: { width: 402, height: 874 }, apps: [{ pid: 7, name: 'Mail', bundle_id: 'com.apple.mobilemail' }],
  elements: [
    { id: 11, role: 'application', label: 'Mail', depth: 0, pid: 7, enabled: true },
    { id: 12, role: 'button', label: 'Senden', frame: { x: 330.4, y: 60, w: 50, h: 30 }, parent: 11, depth: 1, pid: 7, enabled: true },
    { id: 13, role: 'secure_text_field', label: 'Code', value: '1234', frame: { x: 20, y: 200, w: 300, h: 40 }, parent: 11, depth: 1, pid: 7, enabled: true },
    { id: 14, role: 'text', label: 'Ohne Ort', frame: { x: 5, y: 5 }, parent: 11, depth: 1, pid: 7, enabled: true },
  ] };

test('a read becomes elements in points, with the app in front, no secret and no invented place', () => {
  const { size, nodes, front } = reading(screen);
  assert.deepEqual(size, { width: 402, height: 874 });
  assert.deepEqual(front, { pkg: 'com.apple.mobilemail', title: 'Mail' });
  assert.equal(nodes[0].parent, -1); assert.equal(nodes[0].pkg, front?.pkg); // wait.ts looks for this root
  assert.deepEqual(nodes[1].bounds, [330, 60, 380, 90]); assert.equal(nodes[1].clickable, true); assert.equal(nodes[1].parent, 0);
  assert.equal(nodes[2].password, true); assert.ok(!JSON.stringify(nodes).includes('1234'));
  assert.equal(nodes[3].bounds, undefined);
});

test('an answer that is no result says what to do, and never repeats typed text', () => {
  assert.throws(() => finished({ ok: true, state: 'pending', outcome: 'pending' }), /not sent the list/);
  assert.throws(() => finished({ ok: false, outcome: 'not_sent', phone_locked: true, error: { code: 'ax_timeout' } }), { message: LOCKED });
  assert.throws(() => finished({ ok: false, outcome: 'not_sent', error: { code: 'usbmuxd_unreachable' } }), /Apple Devices/);
  assert.throws(() => finished({ ok: false, outcome: 'unknown', error: { code: 'type_not_verified', message: 'geheim' } }), { code: 'unknown_effect' });
  assert.throws(() => finished({ ok: false, outcome: 'not_sent', error: { code: 'step_failed', message: 'geheim' }, reason: { code: 'no_focused_field' }, failed_step: { step: { type: { text: 'geheim' } } } }),
    (e: Error) => /Tap the field first/.test(e.message) && !e.message.includes('geheim'));
  assert.throws(() => finished({}), /did not work/);
});

test('the setup check names the first needed hand step, and only a needed one', () => {
  const check = (name: string, status: string, required = true) => ({ check: name, status, required });
  assert.equal(handStep({ ok: true, ready: true, checks: [check('pairing', 'ok'), check('wifi', 'warn', false)] }), undefined);
  assert.match(handStep({ ok: false, checks: [check('pairing', 'ok'), check('developer_mode', 'fail'), check('touch_input', 'skipped')] }) ?? '', /Developer Mode/);
  assert.match(handStep({ ok: false, checks: [{ ...check('new_check', 'fail'), user_action: 'Run `iph something`.' }] }) ?? '', /not ready yet/);
  assert.ok(handStep({ ok: true, checks: [] }));
  assert.throws(() => handStep({ ok: false, outcome: 'unknown', error: { code: 'timeout' } }), /not ready in time/);
});

test('only iPhones are offered, and one that does not trust the PC has no version', () => {
  const rows = candidates({ ok: true, devices: [
    { udid: A, model: 'iPhone17,1', ios_version: '27.2.1', paired: true }, { udid: A, model: 'iPhone17,1', ios_version: '27.2.1', paired: true },
    { udid: B, paired: false }, { udid: '00008140-000C55556666001C', model: 'iPad16,3', ios_version: '27.2', paired: true }, { udid: '--help' }] });
  assert.deepEqual(rows, [{ udid: A, name: 'iPhone17,1', version: '27.2.1' }, { udid: B, name: 'iPhone', version: '' }]);
});

test('typing keeps every letter, sends no {{template}} and presses Return only for the last newline', () => {
  assert.deepEqual(typingSteps('Grüße, Öl & ß'), [{ type: { text: 'Grüße, Öl & ß' } }]);
  assert.deepEqual(typingSteps('a{{today.day}}'), [{ type: { text: 'a{' } }, { type: { text: '{today.day}}' } }]);
  assert.deepEqual(typingSteps('ja\n'), [{ type: { text: 'ja' } }, { key: 'return' }]);
  for (const text of ['{{{', 'x{{\n', '\n']) for (const step of typingSteps(text)) assert.ok(!JSON.stringify(step).includes('{{'));
});

function setUp(answers: (args: string[]) => Answer = () => screen, hand?: string) {
  const data = mkdtempSync(path.join(tmpdir(), 'iphone-native-'));
  const calls: string[][] = []; let removed = 0;
  const phone = (id: string, more = {}) => ({ id, kind: 'phone', name: 'iPhone', status: 'linked', ...more }) as unknown as Device;
  const devices = [phone('9'), phone('10')];
  const cli: NativeCommands = {
    list: async () => [{ udid: A, name: 'iPhone17,1', version: '27.2' }, { udid: B, name: 'iPhone12,1', version: '26.4' }],
    call: async (udid, args) => { calls.push([udid, ...args]); return finished(answers(args)); },
    shot: async () => { throw new Error('no picture here'); },
    doctor: async () => hand, wifi: async () => 'on', stop: async (udid) => { calls.push([udid, 'stop']); },
  };
  const service = new IphoneNativeService(data, () => devices, { installed: () => true, remove: async () => { removed++; } }, cli);
  return { service, devices, calls, removed: () => removed, end: () => rmSync(data, { recursive: true, force: true }) };
}
const turnOn = async (service: IphoneNativeService, id = '9') => { await service.setup(id, 'check'); await service.setup(id, 'select', A); return service.setup(id, 'enable'); };

test('a device row reaches exactly the iPhone chosen for it, and only while it is allowed', async () => {
  const { service, devices, calls, removed, end } = setUp();
  try {
    await service.setup('9', 'check');
    assert.match((await service.setup('9', 'select', B)).message ?? '', /iOS 26\.4/);
    assert.equal((await turnOn(service)).enabled, true);
    await service.setup('10', 'check');
    assert.match((await service.setup('10', 'select', A)).message ?? '', /already belongs/);
    await service.driver.tap('9', 355, 75);
    assert.deepEqual(calls.at(-1), [A, 'tap', '355,75']);
    const sent = calls.length;
    await assert.rejects(service.driver.tap('9', 402, 10), /outside/);
    await assert.rejects(service.driver.tap('10', 5, 5), /off/);
    (devices[0] as { commOnly?: boolean }).commOnly = true;
    await assert.rejects(service.driver.tap('9', 5, 5), /Agents are off/);
    assert.equal(calls.length, sent);
    (devices[0] as { commOnly?: boolean }).commOnly = false;
    assert.equal((await service.setup('9', 'remove')).step, 'connect');
    assert.deepEqual(calls.at(-1), [A, 'stop']); assert.equal(removed(), 1);
  } finally { end(); }
});

test('an agent opens an app on the iPhone while its Autark app is not in front', async () => {
  const { service, calls, end } = setUp((args) => (args[0] === 'launch' ? { ok: true, bundle_id: 'com.apple.mobilemail', verified: true } : screen));
  const asked: unknown[] = [];
  const base = { available: async () => true, devices: async () => [], open: async () => { throw new Error('went to Android'); },
    adbLink: async (serial?: string, open?: boolean) => { if (serial === '9') throw new Error('Phone 9 is not connected through the Autark app right now'); asked.push([serial, open]); return { adb: 'R5CT' }; } };
  try {
    await turnOn(service);
    const phones = withNativeIphone(base as never, service) as unknown as Required<typeof base>;
    const screens = secondScreens({ phones, trust: () => true, now: () => 0, jar: '', log: {}, adb: {}, bus: { on: () => () => undefined } } as never);
    await screens.phone.open('9', { app: 'Mail' }, { screen: 'ag:c1', job: 'run_1', by: 'Clara' });
    assert.deepEqual(calls.at(-1), [A, 'launch', 'Mail']);
    assert.deepEqual(await phones.adbLink('R5CT', true), { adb: 'R5CT' }); assert.deepEqual(asked, [['R5CT', true]]);
    screens.stop();
  } finally { end(); }
});

test('control stays off while a hand step is open', async () => {
  const { service, end } = setUp(undefined, 'Turn on Developer Mode.');
  try { const view = await turnOn(service); assert.equal(view.enabled, false); assert.equal(view.message, 'Turn on Developer Mode.'); } finally { end(); }
});

test('a touch is "sent" unless the screen changed', async () => {
  let changed: boolean | null = true;
  const { service, end } = setUp((args) => (args[0] === 'read' ? screen : { ok: true, outcome: 'done', sent: true, verified: true, screen_changed: changed }));
  try {
    await turnOn(service);
    assert.equal(await service.driver.tap('9', 5, 5), undefined);
    for (changed of [false, null]) assert.deepEqual(await service.driver.tap('9', 5, 5), { sent: true });
  } finally { end(); }
});

test('a sideways screen is not touched', async () => {
  const { service, calls, end } = setUp(() => ({ ...screen, screen: { width: 874, height: 402 } }));
  try { await turnOn(service); await assert.rejects(service.driver.tap('9', 5, 5), /upright/); assert.ok(!calls.some((c) => c[1] === 'tap')); } finally { end(); }
});

// The real program: in .github/workflows/iphone-helper.yml, right after it was built. Nowhere else is it there before packaging.
const helper = new NativeHelper(path.join(tmpdir(), `iphone-native-real-${process.pid}`), path.resolve(import.meta.dirname, '../../../resources'));
test('the built program starts and answers without an iPhone', { skip: !helper.installed() && 'iph.exe is not built here' }, async () => {
  const said = await new IphoneCli(helper).list().then((rows) => `${rows.length} iPhones`, (e: Error) => e.message);
  console.log(`iph answered: ${said}`);
  await helper.remove();
  assert.match(said, /^0 iPhones$|Apple Devices/);
});
