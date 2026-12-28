// phone.status about a linked phone that is only offline (3.1.40): it says which one, since when and what brings it back, and
// names adb only where no phone was ever linked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMES_BACK, phoneList } from '../../../src/runtime/phone/list.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const MINUTE = 60_000;
const phone = (id: string, name: string, status: string, n: number, minutes = 5) => ({ id, name, kind: 'phone', status, n, lastSeenAt: Date.now() - minutes * MINUTE - 1_000 });
const pc = (name: string, appPhones: string[]) => ({ id: `dev_${name}`, name, kind: 'pc', status: 'online', self: false, caps: { appPhones } });
const context = (devices: unknown[], fromPc?: string) => ({ status: () => undefined, runId: 'run_1', fromPc, services: { paths: { data: '' }, devices: { list: () => devices } } }) as unknown as ToolContext;
const lister = (devices: unknown[] = [], available = true) => ({ available: async () => available, devices: async () => devices, discover: async () => [] }) as never;
const said = async (adb: never, ctx: ToolContext) => (await phoneList(adb, ctx)).content.map((part) => ('text' in part ? part.text : '')).join('');

test('a linked phone that is offline is named with since when and what brings it back, and nobody hears of adb', async () => {
  const s23 = phone('dev_s23', 'Galaxy S23', 'offline', 7);
  for (const available of [false, true]) {
    const body = await said(lister([], available), context([s23]));
    assert.match(body, /Galaxy S23 · dev_s23 · offline, last seen 5 min ago · number 7/);
    assert.ok(body.includes(COMES_BACK));
    assert.doesNotMatch(body, /adb|platform-?tools/i);
  }
  assert.doesNotMatch(await said(lister([], false), context([s23], 'dev_other')), /number/, 'a linked PC that asks has numbers of its own');
});

test('beside a phone that is connected, the offline one is still named, and none twice', async () => {
  const body = await said(lister([{ serial: 'dev_a', state: 'device', transport: 'autark-app' }]), context([phone('dev_a', 'One', 'offline', 3), phone('dev_b', 'Two', 'offline', 4)]));
  assert.match(body, /^- dev_a · device · Autark app · number 3\nLinked, but offline:\n- Two · dev_b · offline/);
  assert.doesNotMatch(body, /- One/);
});

test('a phone another PC holds, a connected one and a removed one are not called offline', async () => {
  const devices = [phone('dev_a', 'One', 'offline', 3), pc('laptop', ['dev_a']), phone('dev_b', 'Two', 'online', 4), phone('dev_c', 'Three', 'revoked', 5)];
  assert.doesNotMatch(await said(lister(), context(devices)), /offline/);
});

test('the app on another PC has a route even without local adb, but its numbers stay here', async () => {
  const linux = { ...pc('Phone Linux', ['dev_a']), n: 9 };
  const devices = [phone('dev_a', 'One', 'offline', 5), linux];
  for (const available of [true, false]) {
    const body = await said(lister([], available), context(devices));
    assert.match(body, /One · dev_a · Autark app on Phone Linux .*phone\.connect \{phone: 5, device: 9\}/);
    assert.doesNotMatch(body, /offline|No phone is connected/);
  }
  assert.doesNotMatch(await said(lister(), context(devices, 'dev_other')), /phone\.connect|5|9/);
  assert.doesNotMatch(await said(lister(), context([{ ...devices[0], status: 'revoked' }, linux])), /Phone Linux/);
  assert.doesNotMatch(await said(lister(), context([devices[0], { ...linux, status: 'offline' }])), /Phone Linux/);
  assert.doesNotMatch(await said(lister([{ serial: 'dev_a', state: 'device', transport: 'autark-app' }]), context(devices)), /Phone Linux/);
});

test('every phone says whether adb reaches it, and a repair that did not help is told', async () => {
  const devices = [
    { serial: 'dev_a', state: 'device', transport: 'autark-app', model: 'One', adb: 'up' }, { serial: 'dev_b', state: 'device', transport: 'autark-app', adb: 'off' },
    { serial: 'R58N000TEST', state: 'device', adb: 'repairing' },
  ];
  assert.equal(await said(lister(devices), context([])), '- dev_a · device · Autark app · adb link up · One\n- dev_b · device · Autark app · adb link not up\n'
    + '- R58N000TEST · device · ADB · adb link being repaired (ready again in a few seconds)');
  const trouble = { ...lister([]) as object, adbTrouble: () => 'adb hangs here and could not be ended (process 7).' } as never;
  assert.equal(await said(trouble, context([])), 'No phone is connected.\nadb hangs here and could not be ended (process 7).');
});

test('where no phone was ever linked the app comes first, then adb', async () => {
  const body = await said(lister([], false), context([]));
  assert.match(body, /joins with the Autark app .*devices\/phone-app.*adb, which is not installed here/);
  assert.doesNotMatch(body, /offline/);
});
