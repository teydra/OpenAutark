// 8-1.2 (owner: "kaputtes Display … Muss alles komplett aus sein"): a phone set to keep its screen dark gets no wake or
// power key and no screenshot from an agent; phone.ui_tree still reads it, and phone.status names the flag. 2.1.98: what the Autark app
// does under its black cover shows the person nothing and goes through.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { darkOf, lightsScreen, screenDark, DARK_FILE } from '../../../src/runtime/phone/dark.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const S9 = '414537364e473098';

/** `twin`: the same phone's ADB entry beside its Autark app; `other`: one more phone. */
function rig(t: { after(fn: () => void): void }, transport = '3', { twin, other }: { twin?: string; other?: string } = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-dark-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const sent: string[] = [];
  const driver = {
    available: async () => true,
    devices: async () => [{ serial: S9, state: 'device', model: 'SM G960U', transport }, ...[twin, other].flatMap((serial) => (serial ? [{ serial, state: 'device', model: 'SM G960U', transport: '4' }] : []))],
    ...(twin ? { adbLink: async (serial?: string) => (serial === undefined || serial === S9 || serial === twin ? { shown: S9, adb: twin } : { adb: serial }) } : {}),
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
  for (const key of ['wake', 'wakeup', 'show', ' Show', 'KEYCODE_WAKEUP', 'power', 'KEYCODE_POWER', '26', '224', 'camera']) assert.equal(lightsScreen(key), true, key);
  for (const key of ['lock', 'KEYCODE_SLEEP', '223', 'back', 'home', 'notifications', 'enter', 'KEYCODE_BACK']) assert.equal(lightsScreen(key), false, key);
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

test('under the Autark app\'s cover the wake key and a screenshot go through; what lights the phone for the person does not', async (t) => {
  const { data, sent, ctx, tool } = rig(t, 'autark-app');
  darkOf(data).set(S9, true);
  for (const serial of [undefined, S9]) {
    await tool('phone.key').run({ key: 'wake', serial }, ctx);
    await assert.rejects(async () => tool('phone.screenshot').run({ serial }, ctx), /no picture in this test/);
    for (const key of ['wakeup', 'power']) assert.match(JSON.stringify(await tool('phone.key').run({ key, serial }, ctx)), /screenDark/, key);
  }
  await tool('phone.key').run({ key: 'lock' }, ctx);
  assert.deepEqual(sent, ['key wake', 'screenshot', 'key wake', 'screenshot', 'key lock']);
  const overAdb = rig(t);
  darkOf(overAdb.data).set(S9, true);
  for (const serial of [undefined, S9]) assert.match(JSON.stringify(await overAdb.tool('phone.key').run({ key: 'wake', serial }, overAdb.ctx)), /screenDark/, 'ADB has no cover');
  assert.deepEqual(overAdb.sent, []);
});

test('a phone linked through its app and ADB is one phone: the flag holds for both names, whichever a step gives', async (t) => {
  const cable = 'R58N123';
  const { data, sent, ctx, tool } = rig(t, 'autark-app', { twin: cable });
  assert.match(JSON.stringify(await tool('phone.screen_dark').run({ on: true }, ctx)), /keeps its screen dark/, 'no question which one');
  assert.deepEqual(darkOf(data).list().sort(), [S9, cable].sort());
  for (const serial of [undefined, S9, cable]) {
    for (const key of ['wakeup', 'show']) assert.match(JSON.stringify(await tool('phone.key').run({ key, serial }, ctx)), /screenDark/);
    await tool('phone.key').run({ key: 'wake', serial }, ctx);
  }
  assert.deepEqual(sent.splice(0), ['key wake', 'key wake', 'key wake'], 'under the app\'s cover');
  await tool('phone.screen_dark').run({ on: false, serial: cable }, ctx);
  assert.deepEqual(darkOf(data).list(), []);
  darkOf(data).set(cable, true); // set before the app was linked
  assert.match(JSON.stringify(await tool('phone.key').run({ key: 'wakeup' }, ctx)), /screenDark/);
});

test('a second phone beside it: phone.screen_dark asks which one', async (t) => {
  const { data, ctx, tool } = rig(t, 'autark-app', { twin: 'R58N123', other: 'PIXEL' });
  assert.match(JSON.stringify(await tool('phone.screen_dark').run({ on: true }, ctx)), /Several phones are here/);
  await tool('phone.screen_dark').run({ on: true, serial: 'PIXEL' }, ctx);
  assert.deepEqual(darkOf(data).list(), ['PIXEL']);
  await tool('phone.key').run({ key: 'wakeup' }, ctx); // goes to the phone with the app, which may light
  assert.match(JSON.stringify(await tool('phone.key').run({ key: 'wakeup', serial: 'PIXEL' }, ctx)), /screenDark/);
});

test('a phone with its screen off or locked is read, and the head of its tree says so', async (t) => {
  const { sent, ctx, tool } = rig(t);
  const read = await tool('phone.ui_tree').run({}, ctx);
  assert.match(JSON.stringify(read), /display off.*Hallo/);
  assert.deepEqual(sent, ['ui_tree']);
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
