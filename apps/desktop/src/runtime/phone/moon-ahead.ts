// The app a person asks for on their phone, known while they still speak: "Open Spotify and pl..." (30.12.2026). The phone tells the names under
// its icons when the moon opens, sends the words as they come and opens the app of the answer itself; the job that starts then begins in it.
// Owns: per phone those names, and the app it was told last. Never: opens anything (UseService.java), or keeps or logs what was said.

import { moonLiveOf } from '../browser/moon-live.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { FetchFn } from '../engines/http/common.ts';
import { askApp } from '../moonwalk/app-ask.ts';
import { askable } from '../moonwalk/app-said.ts';

/** So long after they last asked for it an app is where their job begins. */
const KEEP_MS = 10_000;

interface Phone { names: string[]; round: number; told?: { app: string; at: number } }
const all = new WeakMap<RuntimeServices, Map<string, Phone>>();

function phoneOf(s: RuntimeServices, device: string): Phone {
  let phones = all.get(s);
  if (!phones) all.set(s, phones = new Map());
  let phone = phones.get(device);
  if (!phone) phones.set(device, phone = { names: [], round: 0 });
  return phone;
}

/** The moon opened there: the names under this phone's icons, each means one app. What was said before it was closed counts no more. */
export function keepApps(s: RuntimeServices, device: string, names: readonly string[]): void {
  const phone = phoneOf(s, device);
  phone.names = askable(names);
  phone.round += 1;
  phone.told = undefined;
}

/** The names under this phone's icons. Empty until its moon was opened once, and with an older app of ours on it. */
export const appsOn = (s: RuntimeServices, device: string): readonly string[] => phoneOf(s, device).names;

/** The app they surely want by what they said so far. Nothing while a job of theirs runs, or once one began meanwhile. */
export async function appAhead(s: RuntimeServices, device: string, words: string, fetch?: FetchFn): Promise<string | undefined> {
  const phone = phoneOf(s, device);
  if (moonLiveOf(s).mine()) return undefined;
  const { round } = phone;
  const said = await askApp(s, words, phone.names, 'phone', fetch);
  if (!said || round !== phone.round || moonLiveOf(s).mine()) return undefined;
  if (phone.told?.app !== said.app) s.log.info('moonwalk opens ahead', { asked: said.asked, sure: said.sure, how: 'phone' });
  phone.told = { app: said.app, at: performance.now() };
  return said.app;
}

/** The app the phone was told, for the job that starts there now; what is still being asked counts no more. */
export function takeApp(s: RuntimeServices, device: string): string | undefined {
  const phone = phoneOf(s, device);
  const { told } = phone;
  phone.round += 1;
  phone.told = undefined;
  if (!told || performance.now() - told.at >= KEEP_MS) return undefined;
  s.log.info('moonwalk begins where it was opened ahead', { ahead: Math.round(performance.now() - told.at) });
  return told.app;
}
