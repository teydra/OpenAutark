// 8-1.2 (owner: "kaputtes Display … Muss alles komplett aus sein"): a phone set to keep its screen dark gets no wake or
// power key and no screenshot from an agent; phone.ui_tree still reads it, and phone.status names the flag.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { darkOf, lightsScreen, screenDark, DARK_FILE } from '../../../src/runtime/phone/dark.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const S9 = '414537364e473098';

function rig(t: { after(fn: () => void): void }) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-dark-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const sent: string[] = [];
  const driver = {
    available: async () => true,
    devices: async () => [{ serial: S9, state: 'device', model: 'SM G960U', transport: '3' }],
    discover: async () => [],
    key: async (_serial: string | undefined, key: string) => { sent.push(`key ${key}`); return key.toUpperCase(); },
    screenshot: async () => { sent.push('screenshot'); throw new Error('no picture in this test'); },
    state: async () => ({ serial: S9, interactive: false, locked: false }),
    uiTree: async () => { sent.push('ui_tree'); return { serial: S9, count: 1, text: '- TextView "Hallo" @10,10' }; },
  };
  const tools = phoneTools(driver as never);
  const ctx = { status: () => undefined, runId: 'run_1', services: { paths: { data }, devices: { list: () => [] } } } as unknown as ToolContext;
  const tool = (name: string) => tools.find((item) => item.name === name)!;
  return { data, sent, ctx, tool };
}

test('the keys that light a screen are known by name, KEYCODE_ name and number', () => {
  for (const key of ['wakeup', 'KEYCODE_WAKEUP', 'power', 'KEYCODE_POWER', '26', '224', 'camera']) assert.equal(lightsScreen(key), true, key);
  for (const key of ['back', 'home', 'notifications', 'enter', 'KEYCODE_BACK']) assert.equal(lightsScreen(key), false, key);
});

test('phone.screen_dark sets the flag in the data folder; a fresh store reads it back', async (t) => {
  const { data, ctx, tool } = rig(t);
  const set = await tool('phone.screen_dark').run({ on: true }, ctx);
  assert.match(JSON.stringify(set), /keeps its screen dark/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, DARK_FILE), 'utf8')), { dark: [S9] });
  assert.equal(screenDark(data).has(S9), true);
  await tool('phone.screen_dark').run({ on: false }, ctx);
  assert.equal(screenDark(data).has(S9), false);
});

test('a dark phone gets no wake key and no screenshot, but other keys and ui_tree go through', async (t) => {
  const { data, sent, ctx, tool } = rig(t);
  darkOf(data).set(S9, true);
  const woken = await tool('phone.key').run({ key: 'wakeup' }, ctx);
  assert.match(JSON.stringify(woken), /screenDark/);
  const shot = await tool('phone.screenshot').run({ serial: S9 }, ctx);
  assert.match(JSON.stringify(shot), /screenDark/);
  await tool('phone.key').run({ key: 'back' }, ctx);
  const read = await tool('phone.ui_tree').run({}, ctx); // its screen off is no reason to refuse the read
  assert.match(JSON.stringify(read), /Hallo/);
  assert.deepEqual(sent, ['key back', 'ui_tree']);
});

test('a phone not set dark with its screen off is still not read', async (t) => {
  const { sent, ctx, tool } = rig(t);
  const read = await tool('phone.ui_tree').run({}, ctx);
  assert.match(JSON.stringify(read), /screen is off/);
  assert.deepEqual(sent, []);
});

test('phone.status lists the flag beside the phone', async (t) => {
  const { data, ctx, tool } = rig(t);
  darkOf(data).set(S9, true);
  const status = await tool('phone.status').run({}, ctx);
  assert.match(JSON.stringify(status), /screenDark/);
  assert.equal((status.structured as { devices: Array<{ screenDark?: boolean }> }).devices[0].screenDark, true);
});

test('a broken flag file is no dark phone, and nothing breaks', (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-dark-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  fs.writeFileSync(path.join(data, DARK_FILE), '{not json');
  assert.equal(screenDark(data).has(S9), false);
});
