// 8-1.2 + 8-1.21 (owner, "kaputtes Display … Muss alles komplett aus sein"): a phone whose screen stays dark. Per phone – its
// Autark app device id or its ADB serial – the PC keeps the flag `screenDark` in <data>/phone-dark.json; phone.screen_dark
// sets it, phone.status shows it. While it is on, nothing an agent sends lights that screen: no wake or power key, and no
// screenshot (a dark screen has no picture to give) – the agent reads the screen through phone.ui_tree (the accessibility tree).
// Owns: the flag and its file, and the refusal text. Never: sends anything to a phone.

import fs from 'node:fs';
import path from 'node:path';
import type { ToolContext } from '../tools/types.ts';
import type { PhoneDriver } from './driver.ts';

export const DARK_FILE = 'phone-dark.json';

/** Keys that turn a screen on: refused on a dark phone (KEYCODE_* or the bare name, any case, or their numbers). */
const LIGHTING: ReadonlySet<string> = new Set(['WAKEUP', 'POWER', 'SLEEP', 'CAMERA', 'MENU', '224', '26', '223', '27', '82']);
export const lightsScreen = (key: string): boolean => LIGHTING.has(key.trim().toUpperCase().replace(/^KEYCODE_/, ''));

export const DARK_REFUSAL = (serial: string, what: string): string =>
  `${serial} is set to keep its screen dark (phone.status: screenDark). ${what} would light it or needs a picture, so nothing was sent. I read this phone with phone.ui_tree; phone.screen_dark with on: false lifts it when the person says so.`;

/** The dark phone a lighting step would reach – the one named, or without a name any listed one (I pass device then). */
export async function darkTarget(adb: Pick<PhoneDriver, 'devices'>, serial: string | undefined, ctx: Pick<ToolContext, 'services'>): Promise<string | undefined> {
  let dark: ScreenDark;
  try { dark = darkOf(ctx.services.paths.data); } catch { return undefined; }
  if (!dark.list().length) return undefined;
  if (serial) return dark.has(serial) ? serial : undefined;
  return (await adb.devices().catch(() => [])).find((device) => dark.has(device.serial))?.serial;
}

export interface ScreenDark { has(serial: string | undefined): boolean; set(serial: string, on: boolean): void; list(): string[] }

const kept = new Map<string, ScreenDark>();
/** The one flag store of this data folder (the tools read it on every call; only phone.screen_dark writes it). */
export function darkOf(dataDir: string | undefined): ScreenDark {
  if (!dataDir) return screenDark(undefined);
  let store = kept.get(dataDir);
  if (!store) kept.set(dataDir, store = screenDark(dataDir));
  return store;
}

/** The flag in a JSON file `{ "dark": [serial, …] }`; a missing or broken file is no dark phone. */
export function screenDark(dataDir: string | undefined): ScreenDark {
  const file = dataDir ? path.join(dataDir, DARK_FILE) : undefined;
  let memo: Set<string> | undefined;
  const load = (): Set<string> => {
    if (memo) return memo;
    try {
      const parsed = file ? JSON.parse(fs.readFileSync(file, 'utf8')) as { dark?: unknown } : {};
      memo = new Set(Array.isArray(parsed.dark) ? parsed.dark.filter((item): item is string => typeof item === 'string' && item.length > 0) : []);
    } catch { memo = new Set(); }
    return memo;
  };
  return {
    has: (serial) => Boolean(serial && load().has(serial.replace(/\.$/, ''))),
    list: () => [...load()],
    set(serial, on) {
      const all = load();
      const id = serial.replace(/\.$/, '');
      if (on) all.add(id); else all.delete(id);
      if (!file) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ dark: [...all].sort() }, null, 2));
      fs.renameSync(tmp, file);
    },
  };
}
