// 4A13 (owner batch-4 #159/#162 "Phone use muss ich selbst einschalten"): phone.ask_use sends the ask to the phone from
// the PC – the phone posts its "Let the AI use this phone" notification – and never switches phone use on itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askUse, ASKED_USE, type AskUsePhone } from '../../../src/runtime/phone/ask-use.ts';
import { phoneList, USE_OFF_HINT } from '../../../src/runtime/phone/list.ts';
import { PHONE_USE_OFF } from '../../../src/runtime/phone/app-driver.ts';
import type { PhoneDevice } from '../../../src/runtime/phone/uiautomator.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

function phoneWith(devices: PhoneDevice[], state: () => Promise<never> | Promise<unknown>): AskUsePhone & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    devices: async () => devices,
    state: (async (serial?: string) => { asked.push(serial ?? ''); return state(); }) as AskUsePhone['state'],
  };
}
const app = (serial: string, state: string): PhoneDevice => ({ serial, state, transport: 'autark-app' } as PhoneDevice);

test('a phone with phone use off gets the ask: the phone shows its notification, the answer says the switch is the person\'s', async () => {
  const adb = phoneWith([app('s23', 'phone use off')], () => Promise.reject(new Error(PHONE_USE_OFF)));
  const { ok, line } = await askUse(adb, undefined, {});
  assert.equal(ok, true);
  assert.deepEqual(adb.asked, ['s23']);
  assert.ok(line.includes(ASKED_USE));
});

test('phone use on, agents off, an ADB phone or several phones: no ask goes out', async () => {
  const never = () => Promise.reject(new Error('must not ask'));
  const on = phoneWith([app('s23', 'device')], never);
  assert.match((await askUse(on, undefined, {})).line, /on already/);
  const off = phoneWith([app('s23', 'agents off')], never);
  const offAnswer = await askUse(off, 's23', {});
  assert.equal(offAnswer.ok, false);
  assert.match(offAnswer.line, /agents off/);
  const cable = phoneWith([{ serial: '414537364e473098', state: 'device', transport: 'adb' } as PhoneDevice], never);
  assert.match((await askUse(cable, '414537364e473098', {})).line, /needs no phone use switch/);
  const two = phoneWith([app('a', 'phone use off'), app('b', 'phone use off')], never);
  const twoAnswer = await askUse(two, undefined, {});
  assert.equal(twoAnswer.ok, false);
  assert.match(twoAnswer.line, /Several phones/);
  for (const adb of [on, off, cable, two]) assert.deepEqual(adb.asked, []);
});

test('phone.status names phone.ask_use beside a phone with phone use off only', async () => {
  const ctx = { status: () => undefined, runId: 'run_1', services: { paths: { data: '' }, devices: { list: () => [] } } } as unknown as ToolContext;
  const lister = { available: async () => true, devices: async () => [app('s23', 'phone use off'), app('s9', 'device')], discover: async () => [] };
  const out = await phoneList(lister as never, ctx);
  const body = out.content.map((part) => ('text' in part ? part.text : '')).join('');
  const [s23, s9] = body.split('\n');
  assert.ok(s23.endsWith(USE_OFF_HINT));
  assert.ok(!s9.includes('phone.ask_use'));
});
