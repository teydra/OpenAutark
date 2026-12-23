// 8-1.2 + 8-1.21 (owner, "kaputtes Display … Muss alles komplett aus sein"): a phone whose screen stays dark. Per phone – its
// Autark app device id or its ADB serial – the PC keeps the flag `screenDark` in <data>/phone-dark.json; phone.screen_dark
// sets it, phone.status shows it. While it is on, nothing an agent sends shows light to the person: no key that lights the screen,
// and over ADB no screenshot (a dark screen has no picture to give) – the agent reads it through phone.ui_tree. What the Autark app
// does under its black cover (`covered`, 2.1.98: the wake key, a screenshot) shows nothing and goes through.
// Owns: the flag and its file, and the refusal text. Never: sends anything to a phone.

import fs from 'node:fs';
import path from 'node:path';
import type { ToolContext } from '../tools/types.ts';
import type { PhoneDriver } from './driver.ts';
import type { PhoneAdbLink } from './drivers.ts';

export const DARK_FILE = 'phone-dark.json';

/** Keys that turn a screen on: refused on a dark phone (KEYCODE_* or the bare name, any case, or their numbers). */
const LIGHTING: ReadonlySet<string> = new Set(['WAKE', 'WAKEUP', 'SHOW', 'POWER', 'CAMERA', 'MENU', '224', '26', '27', '82']);
export const lightsScreen = (key: string): boolean => LIGHTING.has(key.trim().toUpperCase().replace(/^KEYCODE_/, ''));

export const DARK_REFUSAL = (serial: string, what: string): string =>
  `${serial} is set to keep its screen dark (phone.status: screenDark). ${what} would light it or needs it lit, so nothing was sent. I read this phone with phone.ui_tree; phone.screen_dark with on: false lifts it when the person says so.`;

type Phones = Pick<PhoneDriver, 'devices'> & { adbLink?(serial?: string): Promise<PhoneAdbLink> };

/** Every name of the phone a step goes to: a phone with the Autark app and an ADB link has two, and the flag holds for both. `app`: the
 *  step goes through its app. Empty: the step names none and several could be meant. */
export async function phoneNames(adb: Phones, serial: string | undefined): Promise<{ names: string[]; app: boolean }> {
  const link = await adb.adbLink?.(serial).catch(() => undefined); // refused or not here: the step itself says so
  return { names: [...new Set([serial, link?.shown, link?.adb].filter((name): name is string => Boolean(name)))], app: Boolean(link?.shown) };
}

/** The dark phone a lighting step would reach – the one it goes to, or where that is open any listed one (I pass device then).
 *  `covered`: the Autark app does this step under its cover, so a phone with the app is none. */
export async function darkTarget(adb: Phones, serial: string | undefined, ctx: Pick<ToolContext, 'services'>, covered = false): Promise<string | undefined> {
  let dark: ScreenDark;
  try { dark = darkOf(ctx.services.paths.data); } catch { return undefined; }
  if (!dark.list().length) return undefined;
  const { names, app } = await phoneNames(adb, serial);
  if (app) return covered ? undefined : names.find((name) => dark.has(name));
  if (serial && (!covered || !dark.has(serial))) return dark.has(serial) ? serial : undefined;
  const listed = (await adb.devices().catch(() => [])).filter((device) => (serial ? device.serial === serial : dark.has(device.serial)));
  const lit = listed.find((device) => !covered || device.transport !== 'autark-app')?.serial;
  return lit ?? (listed.length ? undefined : serial); // not listed now: nothing is known of a cover there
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
