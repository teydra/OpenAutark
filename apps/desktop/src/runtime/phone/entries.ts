// The list of what one phone can open, on its way to phone.shortcuts: the Autark app's answer checked, joined with what ADB lists, and kept
// for a short while – reading it takes the phone some seconds. Also how an entry goes to that app, and what its answer to `open` says.
// Owns: that check, the join and the short memory. Never: asks a phone (app-driver.ts, adb.ts), or searches (shortcuts.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { isId, label, PACKAGE, readIntent } from './adb-shortcuts.ts';
import type { PhoneEntries, PhoneEntry, PhoneOpened } from './driver.ts';
import { NEEDS_SHORTCUTS_APP } from './old-app.ts';
import { SETTINGS_PAGES } from './settings-pages.ts';

export const ENTRIES_KEPT_MS = 120_000;
/** A list with a hole: long enough to open what it holds, short enough that the rest is soon asked for again. */
export const CUT_KEPT_MS = 30_000;
/** ADB may have to open its link first, or hang on a command; its list alone takes some seconds. */
const ADB_MORE_MS = 15_000;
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
      return read ? [{ package: row.package, id: row.id, label: label(row.label) ?? label(row.id) ?? row.id, ...(read.package === row.package ? { intent: read.uri } : { opens: read.package }) }] : [];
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

/** A place is a key, and a locked phone takes that too: `look` asks what the phone says afterwards, when the lock screen may still show. The key is
 *  pressed by then: a phone that is away since leaves its screen unknown, and is no reason to press again. A stopped run ends here. */
export async function placeOf(opened: string, look: () => Promise<unknown>): Promise<PhoneOpened> {
  const state = await look().catch((error: unknown) => { if (wasCancelled(error)) throw error; });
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

interface Side { list?: PhoneEntries; failed?: unknown }
/** One side's list, or why it gave none; a cancelled run ends here. */
const side = (reading: Promise<PhoneEntries | undefined>): Promise<Side> => reading.then((list) => ({ list }), (failed: unknown) => ({ failed }));
const wasCancelled = (error: unknown): boolean => {
  const why = error as { code?: string; name?: string } | undefined;
  return why?.code === 'cancelled' || why?.name === 'AbortError';
};

/** The phone is not available for use. A search must not treat a refusal as an interrupted read. */
export class PhoneRouteRefused extends WorkforceError {
  constructor(message: string) { super('unavailable', message); }
}

export const refused = (error: unknown): boolean => {
  const why = error as { code?: string; details?: { filesOff?: boolean } } | undefined;
  return error instanceof PhoneRouteRefused || why?.code === 'forbidden' || why?.details?.filesOff === true;
};

type AppList = (() => Promise<PhoneEntries>) | undefined;
type AdbList = () => Promise<PhoneEntries | undefined>;

/** One phone's list from both sides at once. One side is enough; with none the Autark app's own reason stands. Once the app's list is there, ADB
 *  gets `more` ms to follow. A side that failed or came too late leaves a hole, and the list says so (`cut`); an app too old for it does not. */
export async function readBoth(app: AppList, adb: AdbList, more = ADB_MORE_MS, later?: (first: PhoneEntries, result: ReturnType<AdbList>) => void): Promise<PhoneEntries> {
  const reading = side(app?.() ?? Promise.resolve(undefined));
  const result = adb();
  const other = side(result);
  const one = await reading;
  if (wasCancelled(one.failed) || refused(one.failed)) throw one.failed;
  if (one.list?.iphone) return one.list;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((done) => { if (one.list) timer = setTimeout(() => done(undefined), more); });
  const two = await Promise.race([other, late]).finally(() => clearTimeout(timer));
  if (!two) {
    const first = one.list!; // only a list starts the timer
    later?.(first, result);
    return { ...first, cut: true };
  }
  if (wasCancelled(two.failed) || refused(two.failed)) throw two.failed;
  if (!one.list && !two.list) throw one.failed ?? two.failed ?? new WorkforceError('unavailable', NEEDS_SHORTCUTS_APP);
  const tooOld = one.failed instanceof WorkforceError && one.failed.message === NEEDS_SHORTCUTS_APP;
  const hole = two.failed !== undefined || (one.failed !== undefined && !tooOld);
  return { ...joinEntries(one.list ?? NONE, two.list ?? NONE), ...(hole ? { cut: true as const } : {}) };
}

interface Work<T> { at: number; signal?: AbortSignal; result: Promise<T> }
interface Snapshot { at: number; entries: PhoneEntries }
interface Pending extends Work<PhoneEntries | undefined> {
  answer?: Side;
  target?: { snapshot: Snapshot; app: PhoneEntries; signal?: AbortSignal };
}

/** One list per phone for ENTRIES_KEPT_MS, one with a hole for CUT_KEPT_MS; `fresh` reads it again. Two that ask at once wait for the same reading. */
export function entryMemory(now: () => number = Date.now, kept = new Map<string, Snapshot>(), more = ADB_MORE_MS) {
  const reading = new Map<string, Work<PhoneEntries>>();
  // Only after a usable app answer: a stopped first read leaves no work for the next run to inherit.
  const pending = new Map<string, Pending>();
  // One observer, even across refreshes. An answer either reaches the phone check or updates its saved list afterwards.
  const finish = (serial: string, item: Pending, answer: Side) => {
    item.answer = answer;
    if (!item.target || pending.get(serial) !== item) return;
    pending.delete(serial);
    const { snapshot, app, signal } = item.target;
    if (kept.get(serial) !== snapshot) return;
    if (refused(answer.failed)) kept.delete(serial);
    if (!('list' in answer) || signal?.aborted || item.signal?.aborted) return;
    // Replace only our latest snapshot. Keep its original expiry clock and never change an answer already handed out.
    snapshot.entries = joinEntries(app, answer.list ?? NONE);
  };
  return async function read(serial: string, app: AppList, fresh = false, adb?: AdbList, signal?: AbortSignal, check?: () => Promise<void>): Promise<PhoneEntries> {
    signal?.throwIfAborted();
    const at = now();
    // Every phone's: one that is gone asks no more, and its list would stay.
    for (const [phone, item] of kept) if (at - item.at >= (item.entries.cut ? CUT_KEPT_MS : ENTRIES_KEPT_MS)) kept.delete(phone);
    for (const work of [reading, pending]) {
      for (const [phone, item] of work) if (item.signal?.aborted || at - item.at >= ENTRIES_KEPT_MS) work.delete(phone);
    }
    const running = reading.get(serial);
    if (running) {
      try {
        const entries = await running.result;
        signal?.throwIfAborted();
        return entries;
      } catch (error) {
        if (refused(error) || (!wasCancelled(error) && !running.signal?.aborted)) throw error;
        return read(serial, app, true, adb, signal, check); // the owner stopped; share the retry, not an earlier list
      }
    }
    const known = kept.get(serial);
    if (!fresh && known) return { ...known.entries, cached: true };
    const waiting = pending.get(serial);
    const readAdb: AdbList = !waiting ? adb ?? (async () => undefined) : async () => {
      try {
        const list = await waiting.result;
        waiting.signal?.throwIfAborted();
        return list;
      } catch (error) {
        if (refused(error) || (!wasCancelled(error) && !waiting.signal?.aborted)) throw error;
        // A previous run ending does not stop this run. Its late list is simply missing.
        throw new WorkforceError('unavailable', 'The previous reading stopped.');
      }
    };
    let late: { app: PhoneEntries; item: Pending } | undefined;
    // Search can show earlier matches after an interruption. Recheck the phone before allowing that answer too.
    const recheck = async () => {
      signal?.throwIfAborted();
      await check?.();
    };
    const mine: Promise<PhoneEntries> = readBoth(app, readAdb, waiting ? 0 : more, (first, result) => {
      const item: Pending = waiting ?? { at, signal, result };
      late = { app: first, item };
      if (!waiting) void result.then(
        (list) => finish(serial, item, { list }),
        (failed: unknown) => finish(serial, item, { failed }),
      );
    }).then(async (entries) => {
      await recheck();
      // No await between checking the shared answer and handing it the new snapshot.
      const answer = late?.item.answer;
      if (refused(answer?.failed)) throw answer?.failed;
      signal?.throwIfAborted();
      if (late && answer && 'list' in answer && !late.item.signal?.aborted) entries = joinEntries(late.app, answer.list ?? NONE);
      if (reading.get(serial)?.result !== mine) return entries;
      const snapshot = { at: now(), entries };
      kept.set(serial, snapshot);
      if (late && !answer && (!waiting || pending.get(serial) === waiting)) {
        late.item.target = { snapshot, app: late.app, signal };
        pending.set(serial, late.item);
      }
      return entries;
    }, async (error: unknown) => {
      if (!refused(error) && !wasCancelled(error)) {
        await recheck();
        signal?.throwIfAborted();
      }
      throw error;
    });
    reading.set(serial, { at, signal, result: mine });
    try {
      return await mine;
    } catch (error) {
      if (refused(error) && reading.get(serial)?.result === mine) { kept.delete(serial); pending.delete(serial); }
      throw error;
    } finally { if (reading.get(serial)?.result === mine) reading.delete(serial); }
  };
}
