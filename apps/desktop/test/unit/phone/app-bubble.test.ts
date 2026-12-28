// Autark's own overlays on the app phone: hidden from the AI unless a step asks (`bubble`), and an app that does not know
// the question never answers as if it did – above all, a bubble tap never becomes a tap into the app below.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { WorkforceError } from '../../../src/shared/errors.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { recordingBus } from '../devices/fakes.ts';

const PHONE = 'dev_phone0000001';

function rig() {
  const { bus } = recordingBus();
  const phones = new AppPhones({ bus, devices: () => [], timers: { set: () => 0, clear: () => undefined } });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => requests.push(request));
  bus.emit('phoneUse.attached', { deviceId: PHONE, on: true, model: 'Pixel 8', ready: true });
  const reply = (body: { result?: unknown; error?: { code: string; message: string } }) => bus.emit('phoneUse.reply', { deviceId: PHONE, id: requests.at(-1)!.id, ...body });
  return { phones, requests, reply };
}

const sent = (requests: PhoneUseRequest[]) => [requests.at(-1)!.op, requests.at(-1)!.args];
const SHOT = { data: Buffer.from('jpg').toString('base64'), width: 540, height: 1200, screen: { width: 1080, height: 2400 } };

test('without bubble the steps are what they were; with it the screenshot asks for the overlays', async () => {
  const { phones, requests, reply } = rig();
  const plain = phones.screenshot(PHONE);
  assert.deepEqual(sent(requests), ['screenshot', {}]);
  reply({ result: SHOT });
  await plain;
  const seen = phones.screenshot(PHONE, { bubble: true });
  assert.deepEqual(sent(requests), ['screenshot', { bubble: true }]);
  reply({ result: { ...SHOT, bubble: true } });
  assert.equal((await seen).width, 540);
  const old = phones.screenshot(PHONE, { bubble: true });
  reply({ result: SHOT }); // an older app ignores the argument: its picture without the bubble must not pass for "no bubble there"
  await assert.rejects(old, /newer Autark app/);
});

test('ui_tree with bubble lists the overlays under their own row, with points to tap', async () => {
  const { phones, requests, reply } = rig();
  const tree = phones.uiTree(PHONE, { bubble: true });
  assert.deepEqual(sent(requests), ['ui_tree', { bubble: true }]);
  reply({ result: { bubble: true, screen: { width: 1080, height: 2400 }, nodes: [
    { depth: 0, parent: -1, cls: 'AutarkOverlay', desc: "Autark's to-do button over the app" },
    { depth: 1, parent: 0, cls: 'EditText', text: 'buy milk', focused: true, bounds: [100, 800, 700, 880] },
    { depth: 0, parent: -1, cls: 'Button', text: 'Under it', clickable: true, bounds: [0, 0, 200, 100] },
  ] } });
  assert.equal((await tree).text, [
    "- AutarkOverlay (Autark's to-do button over the app)",
    '  - EditText "buy milk" @400,840 [focused]',
    '- Button "Under it" (tap) @100,50',
  ].join('\n'));
  const old = phones.uiTree(PHONE, { bubble: true });
  reply({ result: { nodes: [] } });
  await assert.rejects(old, /newer Autark app/);
});

test('a bubble tap is a step of its own, so an older app touches nothing', async () => {
  const { phones, requests, reply } = rig();
  const tap = phones.tap(PHONE, 10, 20, { bubble: true });
  assert.deepEqual(sent(requests), ['bubble_tap', { x: 10, y: 20 }]);
  reply({ result: {} });
  await tap;
  const old = phones.tap(PHONE, 10, 20, { bubble: true });
  reply({ error: { code: 'bad_request', message: 'Unknown step bubble_tap.' } });
  await assert.rejects(old, /newer Autark app.*Nothing was touched/);
});

test('the tools hand bubble to the phone only when it is asked', async () => {
  const asked: unknown[] = [];
  const driver = { tap: async (...args: unknown[]) => { asked.push((args[3] as { bubble?: boolean }).bubble); } };
  const tap = phoneTools(driver as never).find((tool) => tool.name === 'phone.tap')!;
  const ctx = { status: () => undefined, runId: 'run_1' } as unknown as ToolContext;
  await tap.run({ x: 1, y: 2 }, ctx);
  await tap.run({ x: 1, y: 2, bubble: true }, ctx);
  assert.deepEqual(asked, [undefined, true]);
});

test('✕ in the bubble says of itself that the person ended it; another refusal does not', async () => {
  const { phones, requests, reply } = rig();
  const refused = async (code: string, message: string) => {
    const step = phones.tap(PHONE, 10, 20);
    assert.equal(requests.at(-1)!.op, 'tap');
    reply({ error: { code, message } });
    return step.then(() => assert.fail('the step went through'), (error: WorkforceError) => error);
  };
  const ended = await refused('ended', 'The person ended this task on the phone.');
  assert.deepEqual([ended.code, ended.message, ended.details], ['conflict', 'The person ended this task on the phone.', { ended: true }]);
  const paused = await refused('paused', 'The person paused this.');
  assert.deepEqual([paused.code, paused.details], ['conflict', { paused: true }], 'their Pause, not their end');
  const gone = await refused('unavailable', 'No window.');
  assert.equal(gone.details, undefined);
});
