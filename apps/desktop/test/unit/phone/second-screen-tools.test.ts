// What the phone.* tools add around the second screen (2.1.98; the layer itself: second-screen.test.ts): each agent's place
// is named with every step, the answers say which screen they are about, a phone kept dark still shows the second one, and
// what belongs to the person's finger stays on the person's screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { secondScreens } from '../../../src/runtime/phone/second-screen.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { personStep, phoneStep } from '../../../src/runtime/phone/step.ts';
import { darkOf } from '../../../src/runtime/phone/dark.ts';
import { SHORTCUTS_SINCE } from '../../../src/runtime/phone/old-app.ts';
import type { PhoneDriver, PhoneOpenTarget, PhoneStepOptions } from '../../../src/runtime/phone/driver.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const S9 = '414537364e473098';
const WHERE = 'the agent\'s second screen, not the one the person holds';

function rig(t: { after(fn: () => void): void }, second: boolean, noLink = false) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-second-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const opens: Array<{ target: PhoneOpenTarget; screen?: string }> = [];
  const screen = { width: 1080, height: 2400 };
  const driver = {
    requireSecond: (_step: PhoneStepOptions) => undefined,
    available: async () => true,
    devices: async () => [{ serial: S9, state: 'device', model: 'SM G960U', transport: '3' }],
    onSecond: async (_serial: string | undefined, step?: PhoneStepOptions) => second && Boolean(step?.screen),
    // the person's phone is dark; the second screen is not
    state: async (_serial?: string, step?: PhoneStepOptions) => ({ serial: S9, interactive: second && Boolean(step?.screen), locked: false }),
    screenshot: async () => ({ serial: S9, data: Buffer.from('jpeg'), mime: 'image/jpeg', width: 540, height: 1200, scale: 2, screen, ...(second ? { where: WHERE } : {}) }),
    uiTree: async () => ({ serial: S9, count: 1, text: '- TextView "Hallo" @10,10', truncated: false, nodes: [], screen, ...(second ? { where: WHERE } : {}) }),
    open: async (_serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions) => {
      opens.push({ target, screen: step?.screen });
      if (target.screen === 'main') return target.package!;
      return second ? { opened: target.package!, screen: 'second' } : { opened: target.package!, screen: 'main', why: 'needs Android 14' };
    },
  };
  const screens = noLink ? secondScreens({
    phones: driver as unknown as PhoneDriver, adb: {} as never, jar: '', log: {} as never, bus: { on: () => () => undefined } as never,
    trust: () => true, sign: () => undefined,
  }) : undefined;
  if (screens) t.after(screens.stop);
  const tools = phoneTools((screens?.phone ?? driver) as never);
  const ctx = { status: () => undefined, runId: 'run_1', agent: { id: 'ag_clara', name: 'Clara' }, conversationId: 'c1', services: { paths: { data }, devices: { list: () => [] } } } as unknown as ToolContext;
  return { data, opens, ctx, tool: (name: string) => tools.find((item) => item.name === name)! };
}

test('phone.open names the agent\'s place, and its answer says where the app opened', async (t) => {
  const h = rig(t, true);
  assert.match(JSON.stringify(await h.tool('phone.open').run({ package: 'com.maps' }, h.ctx)), /\\?"screen\\?":\s?\\?"second\\?"/);
  await h.tool('phone.open').run({ package: 'com.maps', screen: 'main' }, h.ctx);
  assert.deepEqual(h.opens.map(({ target }) => target.screen), [undefined, 'main']);
  assert.equal(h.opens[0].screen, 'ag_clara:c1');
  const old = rig(t, false);
  assert.match(JSON.stringify(await old.tool('phone.open').run({ package: 'com.maps' }, old.ctx)), /needs Android 14/);
});

test('phone.open to phone.act: a refusal holds even when the tool failed before it could ask for a display', async (t) => {
  const h = rig(t, false, true);
  for (const ctx of [h.ctx, { ...h.ctx, runId: 'other', fromCompany: 'Company 2' } as ToolContext]) {
    const open = h.tool('phone.open');
    const read = h.tool('phone.ui_tree');
    const tap = () => h.tool('phone.act').run({ action: 'tap', x: 1, y: 1 }, ctx);
    const refused = await open.run({ screen: 'second', package: 'com.maps', shortcut: 'place:home' }, ctx);
    assert.ok(refused.isError);
    await assert.rejects(read.run({}, ctx), /second screen/i);
    await assert.rejects(tap(), /second screen/i);
    if (!ctx.fromCompany) {
      await assert.rejects(open.run({ screen: 'second', package: 'com.maps' }, ctx), /Full access/);
      await assert.rejects(tap(), /second screen/i);
    }
  }
  assert.deepEqual(h.opens, []);
});

test('phone.open forwards "second" only for an agent with a place of its own', async (t) => {
  const h = rig(t, true);
  const open = h.tool('phone.open');
  const args = { package: 'com.maps', screen: 'second' };
  await open.run(args, h.ctx);
  assert.equal(h.opens[0].target.screen, 'second');
  const guest = { ...h.ctx, fromCompany: 'Company 2' } as ToolContext;
  const result = await open.run(args, guest);
  assert.ok(result.isError);
  assert.match(JSON.stringify(result), /second screen/);
  assert.equal(h.opens.length, 1);
});

test('phone.open asks for a PC that knows the requested screen, even for a shortcut', (t) => {
  const open = rig(t, true).tool('phone.open');
  for (const target of [{ package: 'com.maps' }, { shortcut: 'place:home' }]) {
    const args = { ...target, screen: 'second' };
    assert.deepEqual(open.wire!(args), { name: 'phone.open', args, since: '0.3.77-beta.6' });
  }
  assert.deepEqual(open.wire!({ package: 'com.maps' }), { name: 'phone.open', args: { package: 'com.maps' } });
  assert.equal(open.wire!({ package: 'com.maps', screen: 'main' })!.since, '0.3.76-beta.1');
  assert.equal(open.wire!({ shortcut: 'place:home', screen: 'main' })!.since, SHORTCUTS_SINCE);
});

test('a phone that is kept dark still shows the second screen, and no picture of its own', async (t) => {
  const second = rig(t, true); darkOf(second.data).set(S9, true);
  assert.match(JSON.stringify(await second.tool('phone.screenshot').run({}, second.ctx)), /second screen, not the one the person holds/);
  const own = rig(t, false); darkOf(own.data).set(S9, true);
  assert.match(JSON.stringify(await own.tool('phone.screenshot').run({}, own.ctx)), /screenDark/);
});

test('phone.ui_tree reads the second screen while the phone itself is dark, and says so', async (t) => {
  const second = rig(t, true);
  const read = JSON.stringify(await second.tool('phone.ui_tree').run({}, second.ctx));
  assert.match(read, /second screen, not the one the person holds/);
  assert.match(read, /Hallo/);
  const own = rig(t, false);
  assert.match(JSON.stringify(await own.tool('phone.ui_tree').run({}, own.ctx)), / · display off · .*Hallo/);
});

test('a chat, and a part of an agent, has a screen of its own; a step for the person\'s finger has none', (t) => {
  const { ctx } = rig(t, true);
  const part = { ...ctx, split: { splitId: 'sp_1', title: 'Maps' } } as unknown as ToolContext;
  const names = [ctx, { ...ctx, conversationId: 'c2' } as ToolContext, part].map((each) => phoneStep(each).screen);
  assert.equal(new Set(names).size, 3);
  assert.equal(personStep(ctx).screen, undefined);
  assert.equal(personStep(ctx).job, 'run_1');
});

test('an agent of another company on this PC has no second screen here, and the answer says so', async (t) => {
  const h = rig(t, true);
  const guest = { ...h.ctx, fromCompany: 'Company 2' } as ToolContext;
  assert.equal(phoneStep(guest).screen, undefined);
  const said = JSON.stringify(await h.tool('phone.open').run({ package: 'com.maps' }, guest));
  assert.match(said, /\\?"screen\\?":\s?\\?"main\\?"/);
  assert.match(said, /Only this company's own agents have a second screen here/);
});
