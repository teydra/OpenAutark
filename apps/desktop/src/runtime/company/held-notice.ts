// A device on hold (heard.ts) needs a person when nobody's word lets it go by itself, so they hear of it once: soon when no PC
// is left that could still say where it came from, after a day when one could but has not been heard. Most holds end before
// that, with the next link of the PC that let the device in, and nobody is asked. Only a PC that may keep it says so
// (rules.ts mayKeep). What was told is kept, so neither a restart nor a hold that comes and goes tells it twice; several
// devices make one notice, and under its tag the PCs of one person make one on their phone.
// 28.12.2026: a question about a device two removals speak against each other for (asks.ts) is told at once: only its person can
// answer. On a PC that is out itself its status line asks (ui/shell/removed-notice.ts).
// Owns: when that notice goes out, and its words. Never: decides who is held (origin.ts), or keeps or removes a device.

import type { Bus } from '../bus.ts';
import type { Clock, NotificationInput } from '../contracts.ts';
import { DEVICES_ROUTE } from '../devices/connect-signals.ts';
import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Ask } from './asks.ts';
import { tiesHere } from './heard.ts';
import { holdOf } from './held-view.ts';
import { listedDevice } from './rules.ts';

const NS = 'company';
const KEY = 'holds';
/** The questions that were told: by device, after whose removal (both keys). */
const ASKS = 'asks';
/** Changes that come together are looked at once. */
const TOGETHER_MS = 1000;
/** Nobody is left who could settle it: long enough for the lists of one link-up to come in. */
export const SOON_MS = 5 * 60_000;
/** A PC that is off could still settle it. */
export const WAIT_MS = 24 * 60 * 60_000;

/** A device on hold: since when, after whose removal (its key), and whether a person was told. */
interface Waiting { since: number; of: string; told?: true }

export interface HeldNoticeDeps {
  db: Db;
  clock: Clock;
  bus: Pick<Bus, 'on'>;
  numbers(): Numbers | undefined;
  selfKey: string;
  /** Whom a person is asked about here (index.ts asks), and when that may have changed. */
  asks?(): ReadonlyMap<string, Ask>;
  onAsks?(listener: () => void): () => void;
  notify(note: NotificationInput): void;
  warn(message: string, facts: Record<string, unknown>): void;
}

/** "Pixel is on hold": which devices, after whose removal, and where it is decided. */
export function holdNotice(devices: ReadonlyArray<{ name: string; of?: string }>): NotificationInput {
  const [one] = devices;
  const base = { kind: 'important', route: DEVICES_ROUTE, tag: 'devices-on-hold' } as const;
  if (devices.length === 1) return { ...base, title: `${one!.name} is on hold`, body: `It came in after ${one!.of ?? 'another device'} was removed, maybe through it. Keep or remove it in Settings › Devices.` };
  const names = devices.map((device) => device.name);
  return { ...base, title: `${devices.length} devices are on hold`, body: `${names.slice(0, -1).join(', ')} and ${names.at(-1)} came in after another device was removed. Keep or remove them in Settings › Devices.` };
}

/** "Is Alpha still yours?": who removed it, and why that is in doubt. */
export function askNotice(devices: ReadonlyArray<{ name: string; by?: string; other?: string }>): NotificationInput {
  const [one] = devices;
  const base = { kind: 'important', route: DEVICES_ROUTE, tag: 'devices-asked' } as const;
  const where = 'Answer in Settings › Devices.';
  if (devices.length === 1) {
    const { name, by, other } = one!;
    const why = by && other ? `${by} removed it, and ${other} removed ${by}.` : `${by ?? 'Another device'} removed it. That may be wrong.`;
    return { ...base, title: `Is ${name} still yours?`, body: `${why} ${where}` };
  }
  const names = devices.map((device) => device.name);
  return { ...base, title: `Are ${names.slice(0, -1).join(', ')} and ${names.at(-1)} still yours?`, body: `They were removed. That may be wrong. ${where}` };
}

/** Follows the holds from now on. `look`: what is due is told now; `stop` ends it. */
export function noticeHolds(deps: HeldNoticeDeps): { look(): void; stop(): void } {
  let soon: NodeJS.Timeout | undefined;
  let again: NodeJS.Timeout | undefined;
  /** Each question once, as it comes up: one that goes and comes again after the same removal is not told again. */
  const lookAsks = (numbers: Numbers, kv: KvRepo, now: number): void => {
    const had = kv.get<Record<string, string>>(NS, ASKS) ?? {};
    const next = Object.fromEntries(Object.entries(had).filter(([key]) => numbers.deviceByKey(key)));
    const due: Array<{ name: string; by?: string; other?: string }> = [];
    for (const [key, ask] of deps.asks?.() ?? []) {
      const hold = key === deps.selfKey || next[key] === ask.by ? undefined : holdOf(numbers, deps.selfKey, key, () => ask);
      if (!hold?.pair || !hold.keep) continue;
      next[key] = ask.by;
      due.push({ name: numbers.deviceByKey(key)!.name, ...hold.pair });
    }
    if (JSON.stringify(next) !== JSON.stringify(had)) kv.set(NS, ASKS, next, now);
    if (due.length) deps.notify(askNotice(due));
  };
  const look = (): void => {
    const numbers = deps.numbers();
    if (!numbers) return;
    const now = deps.clock.now();
    const kv = new KvRepo(deps.db);
    lookAsks(numbers, kv, now);
    const had = kv.get<Record<string, Waiting>>(NS, KEY) ?? {};
    // one that was told and let go stays noted while it is listed: held again after the same removal, it is not told again
    const next = Object.fromEntries(Object.entries(had).filter(([key, was]) => was.told && listedDevice(numbers, key)));
    const due: Array<{ name: string; of?: string }> = [];
    let open = false;
    for (const [key, tie] of tiesHere(numbers)) {
      const hold = holdOf(numbers, deps.selfKey, key);
      if (!hold) continue;
      const was = had[key]?.of === tie.of ? had[key] : undefined;
      const since = Math.min(was?.since ?? now, now); // a clock set back never makes it wait longer
      const told = was?.told || (hold.keep && now - since >= (tie.waits.length ? WAIT_MS : SOON_MS));
      if (told && !was?.told) due.push({ name: numbers.deviceByKey(key)!.name, ...(hold.of ? { of: hold.of } : {}) });
      if (!told) open = true;
      next[key] = { since, of: tie.of, ...(told ? { told: true as const } : {}) };
    }
    if (JSON.stringify(next) !== JSON.stringify(had)) kv.set(NS, KEY, next, now); // before the notice: rather none than two
    if (due.length) deps.notify(holdNotice(due));
    clearTimeout(again);
    again = open ? setTimeout(safe, SOON_MS) : undefined;
    again?.unref();
  };
  const safe = (): void => {
    soon = undefined;
    try { look(); } catch (error) { deps.warn('the devices on hold were not looked at', { error: String((error as Error)?.message ?? error) }); }
  };
  const later = (): void => {
    if (soon) return;
    soon = setTimeout(safe, TOGETHER_MS);
    soon.unref();
  };
  const off = deps.bus.on('numbers.changed', ({ list }) => { if (list === 'devices') later(); });
  const offAsks = deps.onAsks?.(later);
  return { look, stop: () => { off(); offAsks?.(); clearTimeout(soon); clearTimeout(again); soon = again = undefined; } };
}
