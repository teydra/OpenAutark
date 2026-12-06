// LIVE (opt-in): input recordings on a Windows PC (computer.record_input / computer.enter_input, 06.12.2026) against a
// disposable PIN pad this test opens itself (fixtures/pin-form.ps1, always on top, closes itself after 3 minutes) – no app,
// file or lock screen of the person is touched.
//   WORKFORCE_LIVE=1 – the recorder starts over the pad and ends by its time limit (5 s, nothing recorded), and agents'
//                      screenshots are refused meanwhile: no mouse or keyboard input.
//   WORKFORCE_LIVE=1 WORKFORCE_LIVE_COMPUTER=1 – also replays a recording (made from the pad's live UI tree, as the
//                      recorder's clicks would be) with the real mouse: the right pad unlocks; a shuffled pad is refused
//                      with nothing pressed. It moves the pointer – ask the person first.
//   WORKFORCE_LIVE=1 node --test test/live/input-secrets.test.ts
// A real recording needs a person's own hand (the recorder ignores injected clicks); that stays a manual check.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { WindowsHelper } from '../../src/runtime/computer/helper.ts';
import { ComputerService, type WindowInfo } from '../../src/runtime/computer/service.ts';
import { readWindow, recordWindow, rawOf, screenOf } from '../../src/runtime/computer/input-record.ts';
import { computerInputTools } from '../../src/runtime/computer/input-tools.ts';
import { saveRecording } from '../../src/runtime/secrets/input-replay.ts';
import { Supervisor } from '../../src/runtime/system/supervisor.ts';
import { Db } from '../../src/runtime/db/database.ts';
import { migrate } from '../../src/runtime/db/migrate.ts';
import { SecretVault } from '../../src/runtime/secrets/service.ts';
import { ManualClock, MemoryLogger } from '../unit/fakes.ts';
import type { Host } from '../../src/runtime/host.ts';
import type { RuntimeServices } from '../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../src/runtime/tools/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const live = process.env.WORKFORCE_LIVE === '1' && process.platform === 'win32';
const input = live && process.env.WORKFORCE_LIVE_COMPUTER === '1';

function rig(t: { after(fn: () => Promise<void> | void): void }) {
  const log = new MemoryLogger();
  const supervisor = new Supervisor({ log });
  const helper = new WindowsHelper({ supervisor, scriptPath: path.join(root, 'resources', 'computer', 'windows-helper.ps1'), log });
  const host = {
    kind: 'electron', encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8')), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString('utf8'),
    notify: async () => false, openExternal: async () => {}, openPath: async () => {}, onPower: () => () => {}, keepAwake: () => () => {},
    app: { version: '0.0.0', packaged: false, resourcesDir: root, dataDir: root, executable: process.execPath }, async idleSeconds() { return 600; },
  } as unknown as Host;
  const computer = new ComputerService({ host, supervisor, resourcesDir: path.join(root, 'resources'), log, helper, platform: 'win32' });
  const db = new Db(':memory:');
  migrate(db);
  const vault = new SecretVault({ db, host, clock: new ManualClock() });
  const services = { db, secrets: vault, devices: { self: () => ({ id: 'dev_live', name: 'Live PC' }), list: () => [] } } as unknown as RuntimeServices;
  const ctx = { agent: { id: 'ag_live', name: 'Live' }, runId: 'run_live', mode: 'computer', services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
  const forms: Array<ReturnType<typeof spawn>> = [];
  t.after(async () => { await computer.dispose(); for (const form of forms) form.kill(); });
  const open = async (shuffle = false): Promise<WindowInfo> => {
    for (const form of forms.splice(0)) form.kill();
    forms.push(spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'fixtures', 'pin-form.ps1'), ...(shuffle ? ['-Shuffle'] : [])], { stdio: 'ignore' }));
    for (let i = 0; i < 40; i++) {
      await delay(500);
      const found = (await computer.windows()).find((window) => window.title === 'WF-PIN-Check');
      if (found) return found;
    }
    throw new Error('the PIN pad did not appear');
  };
  const title = async () => (await computer.windows()).find((window) => window.title.startsWith('WF-PIN-'))?.title;
  return { computer, ctx, vault, open, title, tools: new Map(computerInputTools(computer).map((tool) => [tool.name, tool])) };
}
const text = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

test('the recorder starts over a window, ends by its time limit and blocks agents\' screenshots meanwhile', { skip: !live, timeout: 120_000 }, async (t) => {
  const f = rig(t);
  const window = await f.open();
  const recording = recordWindow(f.computer.inputDeps(), { window, agent: 'Live check', seconds: 5 });
  await delay(2500);
  await assert.rejects(f.computer.screenshot({ agentId: 'ag_other' }), /recording a private input/);
  const result = await recording;
  assert.equal(result.result, 'timeout', JSON.stringify(result));
  assert.deepEqual(result.strokes, []);
  assert.ok(await f.computer.screenshot({ agentId: 'ag_other' }), 'screenshots work again afterwards');
});

test('a recording of the pad replays with the real mouse; a shuffled pad is refused with nothing pressed', { skip: input ? false : 'moves the real mouse: set WORKFORCE_LIVE_COMPUTER=1 as well', timeout: 180_000 }, async (t) => {
  const f = rig(t);
  let window = await f.open();
  const helper = f.computer.inputDeps().helper();
  const nodes = await readWindow(helper, window);
  const [wx, wy] = window.rect!;
  const keyAt = (label: string) => { const node = nodes.find((n) => n.label === label && n.clickable)!; return { x: wx + (node.b[0] + node.b[2]) / 2, y: wy + (node.b[1] + node.b[3]) / 2 }; };
  const strokes = ['2', '5', '8', '0'].map((label, i) => ({ t: i * 400, d: 60, p: [[keyAt(label).x, keyAt(label).y, 0], [keyAt(label).x, keyAt(label).y, 60]] as Array<[number, number, number]> }));
  const raw = { ...rawOf({ result: 'done', strokes }, window, nodes, screenOf(window, nodes)), changed: true }; // the person's unlock moved the pad on
  const saved = await saveRecording(f.ctx, { name: 'Live PIN pad', description: 'Disposable live PIN pad, 3×3 + 0 keys.' }, raw, { surface: 'windows', device: 'dev_live', deviceName: 'Live PC' });
  assert.match(saved.description, /10 of them the same size, in 3 columns × 4 rows/);

  const out = await f.tools.get('computer.enter_input')!.run({ secret: saved.secret } as never, f.ctx);
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /The screen changed/);
  assert.equal(await f.title(), 'WF-PIN-Unlocked');

  window = await f.open(true);
  const refused = await f.tools.get('computer.enter_input')!.run({ secret: saved.secret } as never, f.ctx);
  assert.equal(refused.isError, true);
  assert.match(text(refused), /other labels.*Nothing was touched/s);
  assert.equal(await f.title(), 'WF-PIN-Check', 'no key was pressed');
  t.diagnostic(`window ${window.rect?.join(',')}: replayed and refused as expected`);
});
