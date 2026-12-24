// The list of what one phone can open, on its way to phone.shortcuts: the Autark app's answer checked, joined with what ADB lists, and kept
// for a short while – reading it takes the phone some seconds. Also how an entry goes to that app, and what its answer to `open` says.
// Owns: that check, the join and the short memory. Never: asks a phone (app-driver.ts, adb.ts), or searches (shortcuts.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { isId, label, PACKAGE, readIntent } from './adb-shortcuts.ts';
import type { PhoneEntries, PhoneEntry, PhoneOpened } from './driver.ts';
import { NEEDS_SHORTCUTS_APP } from './old-app.ts';
import { SETTINGS_PAGES } from './settings-pages.ts';

export const ENTRIES_KEPT_MS = 120_000;
const ACTIVITY = /^[\w.$]{1,300}$/;

const rows = (value: unknown, max: number): Array<Record<string, unknown>> => (Array.isArray(value) ? value.slice(0, max).filter((row) => row && typeof row === 'object') : []) as Array<Record<string, unknown>>;
const named = (value: unknown): value is string => typeof value === 'string' && value.length <= 200 && PACKAGE.test(value);
const isActivity = (value: unknown): value is string => typeof value === 'string' && ACTIVITY.test(value);

/** The Autark app's answer to the step `shortcuts`: only what has the shape, only settings pages that were asked for. */
export function entriesOf(answer: unknown): PhoneEntries {
  const told = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>;
  const asked = new Set(SETTINGS_PAGES.map((page) => page.action));
  return {
    apps: rows(told.apps, 2000).flatMap((row) => (named(row.package) && isActivity(row.activity) ? [{ package: row.package, activity: row.activity, ...labelled(row.label) }] : [])),
    settings: rows(told.settings, 1000).flatMap((row) => (typeof row.action === 'string' && asked.has(row.action) && typeof row.package === 'string' && ACTIVITY.test(row.package)
      ? [{ action: row.action, package: row.package, ...(isActivity(row.activity) ? { activity: row.activity } : {}), ...labelled(row.label), ...(row.app === 'needs' || row.app === 'takes' ? { app: row.app } : {}) }] : [])),
    shortcuts: rows(told.shortcuts, 5000).flatMap((row) => {
      if (!named(row.package) || !isId(row.id)) return [];
      const read = typeof row.intent === 'string' && row.intent ? readIntent(row.intent) : undefined;
      // One that calls, or does not say which app it opens (also one whose intent was too long to send), is none to offer: the person's yes is
      // for that app. One into another app only the Autark app opens.
      return read ? [{ package: row.package, id: row.id, label: label(row.label) ?? row.id, ...(read.package === row.package ? { intent: read.uri } : { opens: read.package }) }] : [];
    }),
    ...(told.cut === true ? { cut: true as const } : {}),
  };
}

const labelled = (value: unknown): { label?: string } => { const text = label(value); return text ? { label: text } : {}; };

/** An entry as the app takes it in the step `open`: only the words it knows. */
export const forApp = (entry: Exclude<PhoneEntry, { kind: 'place' }>): Record<string, string> => (entry.kind === 'app' ? { kind: 'app', package: entry.package, activity: entry.activity }
  : entry.kind === 'settings' ? { kind: 'settings', action: entry.action, ...(entry.package === undefined ? {} : { package: entry.package }) } : { kind: 'shortcut', package: entry.package, id: entry.id });

/** The app's answer to the step `open`; `asked`: what it was, for an app that does not say. */
export function openedOf(answer: unknown, asked: string): PhoneOpened {
  const told = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>;
  const opened = typeof told.opened === 'string' ? told.opened : asked;
  if (told.already === true) return { opened, already: true };
  if (told.biometric === true) return { opened, biometric: true };
  if (told.behind === true) return { opened, behind: true };
  if (told.stateUnknown === true) return { opened, stateUnknown: true };
  if (told.away === true) return { opened, away: true, ...(told.unsure === true ? { unsure: true } : {}) };
  return named(told.front) ? { opened, front: told.front } : opened;
}

/** A place is a key, and a locked phone takes that too: `state` is what the phone says afterwards, when the lock screen may still show. */
export function placeOf(opened: string, state: unknown): PhoneOpened {
  const locked = (state as { locked?: unknown } | undefined)?.locked;
  return typeof locked !== 'boolean' ? { opened, stateUnknown: true } : locked ? { opened, behind: true } : { opened };
}

/** Both lists of one phone: what the Autark app has stays as it says it; the rest opens only over ADB. */
export function joinEntries(app: PhoneEntries, adb: PhoneEntries): PhoneEntries {
  const more = <T extends object>(own: T[], other: T[], key: (item: T) => string): T[] => {
    const known = new Set(own.map(key));
    return [...own, ...other.filter((item) => !known.has(key(item))).map((item) => ({ ...item, way: 'adb' as const }))];
  };
  return {
    apps: more(app.apps, adb.apps, (item) => `${item.package}/${item.activity}`),
    settings: more(app.settings, adb.settings, (item) => item.action),
    shortcuts: more(app.shortcuts, adb.shortcuts, (item) => `${item.package}/${item.id}`),
    ...(app.cut || adb.cut ? { cut: true as const } : {}),
  };
}

const NONE: PhoneEntries = { apps: [], settings: [], shortcuts: [] };

/** One phone's list from both sides at once. One side is enough; with none the Autark app's own reason stands. */
export async function readBoth(app: (() => Promise<PhoneEntries>) | undefined, adb: () => Promise<PhoneEntries | undefined>): Promise<PhoneEntries> {
  const [own, other] = await Promise.allSettled([app?.() ?? Promise.resolve(undefined), adb()]);
  if (own.status === 'rejected' && (own.reason as { code?: unknown } | undefined)?.code === 'cancelled') throw own.reason;
  const one = own.status === 'fulfilled' ? own.value : undefined;
  const two = other.status === 'fulfilled' ? other.value : undefined;
  if (one?.iphone) return one;
  if (!one && !two) throw own.status === 'rejected' ? own.reason : other.status === 'rejected' ? other.reason : new WorkforceError('unavailable', NEEDS_SHORTCUTS_APP);
  return joinEntries(one ?? NONE, two ?? NONE);
}

/** One list per phone for ENTRIES_KEPT_MS; `fresh` reads it again. Two that ask at once wait for the same reading. */
export function entryMemory(now: () => number = Date.now) {
  const kept = new Map<string, { at: number; entries: PhoneEntries }>();
  const reading = new Map<string, Promise<PhoneEntries>>();
  return async (serial: string, read: () => Promise<PhoneEntries>, fresh = false): Promise<PhoneEntries> => {
    const known = kept.get(serial);
    if (!fresh && known && now() - known.at < ENTRIES_KEPT_MS) return { ...known.entries, cached: true };
    const running = reading.get(serial);
    if (running) return running.catch(() => read()); // the other one's run was cancelled: this one reads itself
    const mine = read();
    reading.set(serial, mine);
    try {
      const entries = await mine;
      kept.set(serial, { at: now(), entries });
      return entries;
    } finally { reading.delete(serial); }
  };
}
