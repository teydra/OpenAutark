// Device tool definitions (categories, remote flag, visibility) and computer.screenshot: saveTo keeps exactly the picture the
// agent gets, only where it may write, and a picture that is a screen copy says so.

import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { computerTools } from '../../../src/runtime/computer/tools.ts';
import { frameOnly } from '../../../src/runtime/computer/tree.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import type { HelperOp } from '../../../src/runtime/computer/protocol.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { MemoryLogger } from '../fakes.ts';
import type { BrowserService } from '../../../src/runtime/browser/service.ts';
import type { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';

const tools = deviceTools({ computer: {} as ComputerService, browser: {} as BrowserService, phone: {} as AdbPhone });
const byName = new Map(tools.map((tool) => [tool.name, tool]));
test('every device tool exists with the right category, remote flag and visibility', () => {
  const expected = [
    'computer.screenshot', 'computer.windows', 'computer.ui_tree', 'computer.act', 'computer.click', 'computer.type', 'computer.key',
    'computer.scroll', 'computer.drag', 'computer.draw', 'computer.wait', 'computer.batch', 'computer.memory', 'computer.limit_memory', 'computer.record_input', 'computer.enter_input', 'browser.open', 'browser.snapshot', 'browser.act', 'browser.screenshot',
    'browser.tabs', 'browser.console', 'browser.network', 'browser.eval', 'browser.wait', // B-055 Q7 (track E)
    'phone.act', 'phone.screenshot', 'phone.ui_tree', 'phone.tap', 'phone.swipe', 'phone.draw', 'phone.type', 'phone.key', // phone.devices is now phone.status (replaces)
    'phone.open', 'phone.say', 'phone.wait', 'phone.files', 'phone.pair', 'phone.connect', 'phone.disconnect', 'devices.list', 'files.send',
    'phone.status', 'phone.install', 'phone.setting', 'phone.apps', 'phone.logcat', 'phone.notifications', 'phone.notification_action', 'phone.code', 'phone.emulator',
    'phone.shortcuts', // what the phone can open in one step (14.1.7)
    'phone.record_input', 'phone.enter_input', // input secrets (owner 06.12.2026)
    'phone.screen_dark', 'phone.authenticator_code', 'phone.push_media', 'phone.ask_use', // 8-1.2, 5A2, 6A1, 4A13
    'phone.script', // an agent's own code in the Autark app (24.12.2026)
    'browser.moonwalk', 'phone.moonwalk', 'computer.moonwalk', // use only the local agent's tab, phone and company
    'browser.save_totp', // X05: stores a 2FA key on this PC only
    'browser.save_secret', // B-044: stores a value of this PC's page as the agent's secret (local only)
    'folders.sync', 'folders.list', 'folders.settle', 'folders.end', // synced folders (devices/folders/tools.ts)
  ];
  assert.deepEqual([...byName.keys()].sort(), [...expected].sort());
  for (const tool of tools) {
    if (tool.name.startsWith('computer.') || tool.name.startsWith('phone.')) assert.equal(tool.category, 'device', tool.name);
    if ((tool.name.startsWith('computer.') || tool.name.startsWith('browser.') || tool.name.startsWith('phone.')) && tool.name !== 'browser.save_totp' && tool.name !== 'browser.save_secret' && tool.name !== 'browser.moonwalk') assert.equal(tool.remote, true, tool.name);
  }
  for (const name of ['browser.open', 'browser.snapshot', 'browser.screenshot', 'browser.tabs', 'browser.console', 'browser.network', 'browser.wait']) assert.equal(byName.get(name)!.category, 'read');
  assert.equal(byName.get('browser.moonwalk')!.remote, undefined);
  for (const name of ['browser.act', 'browser.eval', 'browser.moonwalk']) assert.equal(byName.get(name)!.category, 'device', name);
  assert.equal(byName.get('browser.save_secret')!.category, 'write_local');
  assert.equal(byName.get('browser.save_secret')!.remote, undefined, 'it reads the browser of this PC only');
  assert.equal(byName.get('devices.list')!.category, 'read');
  // Step 5b: the single phone actions stay callable for old calls and linked PCs, offered as phone.act.
  for (const name of ['phone.tap', 'phone.swipe', 'phone.draw', 'phone.type', 'phone.key']) assert.equal(byName.get(name)!.hidden, 'phone.act', name);
  assert.equal(byName.get('phone.disconnect')!.hidden, 'phone.connect');
  assert.equal(byName.get('phone.act')!.hidden, undefined);
});

/** computerTools over a real ComputerService whose helper answers from `answers` (no PowerShell, no screen). */
function computerRig(answers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const helper: HelperClient = {
    async call<T>(op: HelperOp, args: Record<string, unknown> = {}): Promise<T> { return (answers[op] ? answers[op]!(args) : { done: true }) as T; },
    running: () => true,
    async dispose() {},
  };
  const host = {
    kind: 'electron', encrypt: async () => new Uint8Array(), decrypt: async () => '', notify: async () => false,
    openExternal: async () => {}, openPath: async () => {}, onPower: () => () => {}, keepAwake: () => () => {},
    app: { version: '1.0.0', packaged: false, resourcesDir: '/r', dataDir: '/d', executable: 'node' },
    async idleSeconds() { return 60; },
  } as Host;
  const computer = new ComputerService({ host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), helper, platform: 'win32' });
  const runCtx = { agent: agent('ag_lena', 'Lena'), runId: 'run_1', mode: 'computer', signal: new AbortController().signal, status() {}, services: { paths: { workspace: tmpdir() } } } as unknown as ToolContext;
  const all = new Map(computerTools(computer).map((tool) => [tool.name, tool]));
  const run = async (name: string, args: Record<string, unknown>) => {
    const out = (await all.get(name)!.run(args, runCtx)) as ToolOutput;
    return out.content.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text).join('\n');
  };
  /** The text and the first image (base64) of the result. */
  const runFull = async (name: string, args: Record<string, unknown>) => {
    const out = (await all.get(name)!.run(args, runCtx)) as ToolOutput;
    const image = out.content.find((part) => part.type === 'image') as { dataBase64: string } | undefined;
    return { text: out.content.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text).join('\n'), image: image?.dataBase64 };
  };
  return { run, runFull };
}

// saveTo (23.1.123, feedback A43132D2): the picture the agent gets is kept as a file – exactly those bytes – for a window or a region only.
test('computer.screenshot saveTo: refused for the whole screen, a non-.png path and a path outside write permission; no capture happens', async () => {
  let shots = 0;
  const rig = computerRig({ screenshot: () => { shots += 1; return { data: Buffer.from('x').toString('base64'), mime: 'image/png', width: 4, height: 2, x: 0, y: 0, srcWidth: 4 }; } });
  assert.match(await rig.run('computer.screenshot', { saveTo: '/tmp/a.png' }), /saveTo needs a window or a region/);
  assert.match(await rig.run('computer.screenshot', { display: 1, saveTo: '/tmp/a.png' }), /saveTo needs a window or a region/);
  assert.match(await rig.run('computer.screenshot', { window: 7, saveTo: '/tmp/a.jpg' }), /saveTo must end in \.png/);
  assert.equal(shots, 0);
});

test('computer.screenshot saveTo: writes exactly the returned picture (PNG asked from the helper), creates parent folders, names path and size', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'shot-'));
  try {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
    const asked: Array<Record<string, unknown>> = [];
    const rig = computerRig({ screenshot: (args) => { asked.push(args); return { data: bytes.toString('base64'), mime: 'image/png', width: 6, height: 3, x: 10, y: 20, srcWidth: 6 }; } });
    const file = path.join(dir, 'evidence', 'deep', 'chart.png');
    const { text, image } = await rig.runFull('computer.screenshot', { window: 7, saveTo: file });
    assert.equal(asked.length, 1, 'one capture: the file is the returned picture, not a second one');
    assert.equal(asked[0]!.format, 'png');
    assert.deepEqual(await readFile(file), bytes);
    assert.deepEqual(Buffer.from(image!, 'base64'), bytes);
    assert.match(text, new RegExp(`Saved 6×3 PNG to ${file.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
    await rig.run('computer.screenshot', { region: { x: 0, y: 0, width: 6, height: 3 }, saveTo: path.join(dir, 'evidence', 'r.png') });
    assert.ok((await readFile(path.join(dir, 'evidence', 'r.png'))).equals(bytes));
    await rig.run('computer.screenshot', { window: 7 });
    assert.equal(asked[2]!.format, 'jpeg', 'without saveTo the picture stays the cheap JPEG');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('computer.screenshot: a window picture that is a screen copy (the window did not draw itself) says so, with or without saveTo', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'shot-'));
  try {
    let fromScreen = true;
    const rig = computerRig({ screenshot: () => ({ data: Buffer.from('x').toString('base64'), mime: 'image/png', width: 6, height: 3, x: 0, y: 0, srcWidth: 6, ...(fromScreen ? { fromScreen: true } : {}) }) });
    const sentence = 'The window did not draw itself, so this is a copy of the screen at its place – a window in front of it would show.';
    const plain = await rig.run('computer.screenshot', { window: 7 });
    assert.ok(plain.includes(`\n${sentence}`), 'one line of the result text');
    const file = path.join(dir, 'w.png');
    const saved = (await rig.run('computer.screenshot', { window: 7, saveTo: file })).split('\n');
    assert.match(saved[0]!, /^Saved 6×3 PNG to /, 'the Saved line stays first');
    assert.ok(saved.indexOf(sentence) > 0, 'the sentence follows it');
    fromScreen = false;
    assert.doesNotMatch(await rig.run('computer.screenshot', { window: 7, saveTo: file }), /did not draw itself/);
    assert.doesNotMatch(await rig.run('computer.screenshot', { window: 7 }), /did not draw itself/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('computer.screenshot saveTo: its path is a write file of the gate (the verdicts match files.write in test/unit/security/tool-needs.test.ts), and the schema names the limits', () => {
  const shot = byName.get('computer.screenshot')!;
  assert.deepEqual([shot.needs?.files, shot.needs?.access, shot.needs?.gate], [['saveTo'], 'write', 'computer']);
});
