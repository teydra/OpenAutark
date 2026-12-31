// The fake phone of the input-secret tests (owner 06.12.2026; split out 21.12.2026, task 2.1.74, so each test file stays
// under 450 lines): a 0–9 keypad app, the recording of a PIN on it, and the tools wired to a phone that records and
// replays in memory. Owns: these fakes only. Never: a real phone or adb.

import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { phoneInputTools } from '../../../src/runtime/phone/input-tools.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { parseInput, type RawRecording } from '../../../src/runtime/secrets/input-sequence.ts';
import type { PhoneNode } from '../../../src/runtime/phone/uiautomator.ts';
import type { PhonePromptLink, PhoneStroke, PhoneExpect } from '../../../src/runtime/phone/driver.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

export const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};
export const W = 1080, H = 2400, APP = 'com.example.keypad', SERIAL = 'dev_s9';
export const KEY = 200; // key size in px

/** A 0–9 keypad: 1–9 in 3×3, 0 under 8; `labels` in reading order, `dy` moves the whole pad. */
export function keypad(labels = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], dy = 0): PhoneNode[] {
  const nodes: PhoneNode[] = [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', pkg: APP, bounds: [0, 0, W, H] }];
  labels.forEach((label, i) => {
    const col = i < 9 ? i % 3 : 1, row = i < 9 ? Math.floor(i / 3) : 3;
    const l = 140 + col * 300, t = 1000 + row * 300 + dy;
    // The key is a clickable frame; its digit is a TextView inside it (the label comes from the child).
    const key = nodes.length;
    nodes.push({ index: key, depth: 1, parent: 0, cls: 'FrameLayout', id: `${APP}:id/key`, pkg: APP, bounds: [l, t, l + KEY, t + KEY], clickable: true });
    nodes.push({ index: key + 1, depth: 2, parent: key, cls: 'TextView', text: label, pkg: APP, bounds: [l + 60, t + 60, l + 140, t + 140] });
  });
  return nodes;
}
export const centre = (label: string) => {
  const i = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].indexOf(label);
  const col = i < 9 ? i % 3 : 1, row = i < 9 ? Math.floor(i / 3) : 3;
  return { x: 140 + col * 300 + KEY / 2, y: 1000 + row * 300 + KEY / 2, b: [140 + col * 300, 1000 + row * 300, 140 + col * 300 + KEY, 1000 + row * 300 + KEY] as [number, number, number, number] };
};

/** The person taps 1 3 5 7 on the keypad; the screen moves on afterwards. */
export function recording(): RawRecording {
  const pin = ['1', '3', '5', '7'];
  return {
    screen: { w: W, h: H, rotation: 0, density: 420 }, app: APP, locked: false,
    elements: pin.map((label) => ({ cls: 'FrameLayout', id: `${APP}:id/key`, b: centre(label).b, label })),
    strokes: pin.map((label, i) => ({ t: i * 400, d: 60, p: [[centre(label).x, centre(label).y, 0, i], [centre(label).x + 2, centre(label).y + 1, 60, i]] })),
    clickables: keypad().filter((node) => node.clickable).map((node) => node.bounds!),
    changed: true,
  };
}

export interface Screen { app: string; locked: boolean; w: number; h: number; nodes: PhoneNode[]; interactive: boolean; biometric?: boolean }

export function setup(options: { overPrompt?: PhonePromptLink['overPrompt']; works?: (strokes: PhoneStroke[]) => boolean; answer?: 'yes' | 'no' | 'none'; record?: () => RawRecording; adbOnly?: boolean; noCover?: boolean; covers?: boolean; data?: string; onWake?: (screen: Screen) => void; onSwipe?: (screen: Screen) => void; onTap?: (screen: Screen) => void; onTree?: (screen: Screen) => void } = {}) {
  const db = new Db(':memory:');
  migrate(db);
  const vault = new SecretVault({ db, host, clock: new ManualClock() });
  const screen: Screen = { app: APP, locked: false, w: W, h: H, nodes: keypad(), interactive: true };
  const gestures: Array<{ strokes: PhoneStroke[]; expect: PhoneExpect }> = [];
  const asked: string[] = [];
  const typed: string[] = [];
  const calls: string[] = []; // the order of what the phone was told: key, swipe, gesture
  const aborted = new AbortController();
  const phone = {
    devices: async () => [{ serial: SERIAL, state: 'device', transport: 'autark-app', model: 'Galaxy S9' }],
    state: async () => ({ serial: SERIAL, interactive: screen.interactive, locked: screen.locked, biometric: screen.biometric === true, front: { pkg: screen.app } }),
    uiTree: async () => (options.onTree?.(screen), { serial: SERIAL, text: '(tree text)', count: screen.nodes.length, truncated: false, nodes: screen.nodes, screen: { width: screen.w, height: screen.h } }),
    say: async (_serial: unknown, line: string) => { asked.push(line); return { serial: SERIAL, answer: options.answer ?? 'yes' }; },
    type: async (_serial: unknown, value: string) => { typed.push(value); },
    key: async (_serial: unknown, name: string) => {
      calls.push(`key:${name}`);
      // An Autark app before 2.1.98 does not know the wake under the cover.
      if (name === 'wake' && options.noCover) throw new WorkforceError('bad_request', 'Through the Autark app the keys are wakeup, back, home, recents, notifications, quick_settings and enter.');
      options.onWake?.(screen);
      return name;
    },
    swipe: async () => { calls.push('swipe'); options.onSwipe?.(screen); },
    tap: async (_serial: unknown, x: number, y: number) => { calls.push(`tap ${x},${y}`); options.onTap?.(screen); },
    ...(options.overPrompt ? { overPrompt: options.overPrompt } : {}),
    ...(options.adbOnly ? {} : {
      record: async () => ({ serial: SERIAL, ...(options.record ?? recording)() }),
      gesture: async (_serial: unknown, strokes: PhoneStroke[], expect: PhoneExpect) => {
        gestures.push({ strokes, expect });
        calls.push('gesture');
        // A working entry moves on; on the lock screen it unlocks the phone too.
        if ((options.works ?? (() => true))(strokes)) { screen.app = 'com.example.home'; screen.nodes = [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, W, H] }]; screen.locked = false; screen.biometric = false; }
        return options.covers ? { dark: true } : {};
      },
    }),
  };
  const services = { db, secrets: vault, paths: { data: options.data }, devices: { self: () => ({ id: 'dev_pc', name: 'Desk' }), list: () => [] } } as unknown as RuntimeServices;
  const ctx = { agent: { id: 'ag_konrad', name: 'Konrad' }, runId: 'run_1', mode: 'computer', services, signal: aborted.signal, status() {} } as unknown as ToolContext;
  const tools = new Map([...phoneInputTools(phone as never), ...phoneTools(phone as never)].map((tool) => [tool.name, tool]));
  const run = (name: string, args: Record<string, unknown>) => tools.get(name)!.run(args as never, ctx);
  return { vault, phone, screen, gestures, asked, typed, run, tools, ctx, calls, aborted };
}
export const text = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
export const DESCRIPTION = 'Test page keypad 0–9 on the S9, keys in the lower half.';

export async function recorded(f: ReturnType<typeof setup>) {
  const out = await f.run('phone.record_input', { name: 'Test keypad PIN', description: DESCRIPTION });
  assert.equal(out.isError ?? false, false, text(out));
  const secret = /secret:\/\/[\w-]+/.exec(text(out))![0];
  return { out, secret, id: secret.slice('secret://'.length) };
}
export const stored = async (f: ReturnType<typeof setup>, id: string) => parseInput(await f.vault.use(id, 'ag_test', SERIAL, true));
