// Look through what has no table, once on startup and again on a link-up.
// Owns: how a scan or listener gives a local change its version. Never: scheduling the two parts (looks.ts) or sending lines (pull.ts).

import { errorText, givingWay } from '../basics.ts';
import { hashState } from './apply.ts';
import { selfId } from './home.ts';
import type { Entry } from './feed.ts';
import { leftOut } from './kinds/assigned.ts';
import type { Changed, Kind, ScannedFile, State } from './kinds/kind.ts';
import { FileClock, type LatePart, type Looks } from './looks.ts';
import { undatedRemoval } from './prune.ts';
import type { DeviceSync } from './pull.ts';
import { TABLE } from './tables.ts';

/**
 * The kinds that are no tables: looked through again, what has no line yet noted at 0 (any real change wins). Those that
 * read at once are noted before this returns, so no change that follows gets a first line of its own. Ends with what the
 * other PCs wait for and gives what goes through the files (looks.ts).
 */
export async function lookThrough(sync: DeviceSync, looks: Looks, stopped: () => boolean, first: boolean): Promise<LatePart | undefined> {
  if (stopped()) return undefined;
  // What a kind that was looked at before finds new is a change of its own; at its very first look everything is at 0.
  const known = new Set(sync.feed.names());
  const paged: Kind[] = [];
  const slow: Kind[] = [];
  for (const kind of sync.kinds.values()) {
    if (TABLE.has(kind.name)) continue;
    if (kind.missingPages) { paged.push(kind); continue; }
    if (kind.async || kind.refresh) { slow.push(kind); continue; }
    try {
      for (const key of sync.feed.unlisted(kind)) noteFirst(kind, key, kind.read(key) as State | undefined);
    } catch (error) {
      notNoted(kind, error);
    }
  }
  await through(slow.filter((kind) => !kind.late), known, false);
  // Only PC peers need the folder index. Leave writes synchronous: while we yield,
  // the store already notes a changed row in its transaction. Never replace that line.
  const pause = givingWay();
  if (first) {
    looks.at('files', false);
    let added = 0;
    try {
      for (const missing of sync.feed.missingRows()) {
        added += missing;
        await pause();
        if (stopped()) return;
      }
    } catch (error) { sync.s.log.warn('sync: not noted', { kind: 'files', error: errorText(error) }); }
    if (added) sync.poke(); // a phone may have asked already
  }
  for (const kind of paged) {
    if (stopped()) return;
    looks.at(kind.name, false);
    try {
      for (const page of kind.missingPages!()) {
        for (const key of page) {
          if (!sync.feed.get(kind.name, key)) noteFirst(kind, key, kind.read(key) as State | undefined);
          await pause();
          if (stopped()) return;
        }
        await pause();
        if (stopped()) return;
      }
    } catch (error) { notNoted(kind, error); }
  }
  // Changes the scan uncovers predate the lines we now let through. A setting arriving while we
  // look must not give an offline edit or deletion a later logical time than the other PC's edit.
  const clock: Clock = { next: sync.feed.clock() };
  // A named save can confirm the first hash after this look has ended.
  clock.files = looks.fileClock ??= new FileClock(clock.next);
  return async () => {
    if (stopped()) return;
    await through(slow.filter((kind) => kind.late), first ? known : new Set(sync.feed.names()), true, clock); // the files' part before this one may have ended since
    if (!stopped()) sync.poke(); // nobody waited for it, and a first line tells nobody by itself
  };

  /** Goes through kinds that take their time, and through what of them (`late` or not) could not be read before. */
  async function through(kinds: Kind[], known: ReadonlySet<string>, late: boolean, clock?: Clock): Promise<void> {
    const changed: Changed = (name, key, gone, quiet, file) => {
      if (file || known.has(name) || sync.feed.get(name, key)) void sync.touch(name, key, gone, quiet, file, clock);
    };
    for (const kind of kinds) {
      looks.at(kind.name, late);
      let whole = true;
      try { await kind.refresh?.(changed); } catch (error) { whole = false; if (!stopped()) notNoted(kind, error); }
      if (stopped()) return;
      if (kind.firstLook) kind.firstLook.listing = true;
      try {
        for (const key of sync.feed.unlisted(kind)) {
          if (sync.feed.get(kind.name, key)) continue; // it got one meanwhile
          try { // each on its own: one that cannot be read keeps no other from its line
            const state = await kind.read(key);
            if (stopped()) return;
            noteFirst(kind, key, state);
            sync.stuck.clear('unreadable', kind.name, key);
          } catch (error) {
            if (stopped()) return;
            whole = false;
            if (!sync.unreadable(kind.name, key, error)) notNoted(kind, error);
          }
        }
        if (whole) kind.firstLook?.noted(sync.s.clock.now());
      } catch (error) { // a kind that cannot list its things keeps no other kind from its lines
        notNoted(kind, error);
      }
    }
    for (const [name, key] of sync.stuck.list('unreadable')) { // it may read again
      if (Boolean(sync.kinds.get(name)?.late) !== late) continue;
      if (sync.feed.get(name, key)) { looks.at(name, late); await sync.touch(name, key, false, false, undefined, clock); }
      if (stopped()) return;
    }
  }

  function noteFirst(kind: Kind, key: string, state: State | undefined): void {
    if (state && !sync.feed.get(kind.name, key)) sync.feed.put(kind.name, key, { ...firstOf(sync, kind, key, false), h: hashState(kind, state) });
  }

  function notNoted(kind: Kind, error: unknown): void { sync.s.log.warn('sync: not noted', { kind: kind.name, error: errorText(error) }); }
}

/** The version of a thing's first line: 0, so any real change wins – or 1 for the decision a kind knows of (Kind.since); one made here is never below 2 (note). */
function firstOf(sync: DeviceSync, kind: Kind, key: string, heard: boolean): { l: number; at: number; by: string } {
  const since = kind.since?.(key, heard);
  return since ? { l: 1, ...since } : { l: 0, at: 0, by: selfId(sync.s.db) };
}

export interface Clock { next: number; files?: FileClock }

/** Scanner and watcher share a pass. A first discovery waits for the listing, unless it may have missed it
 * or a pull needs a line now. Never give an earlier local copy found by that pull a new local version. */
export function discovery(sync: DeviceSync, kind: Kind, key: string, file: ScannedFile): boolean {
  if (file.edited && !file.baseline) return false;
  if (sync.feed.get(kind.name, key)) return !!file.baseline;
  if (file.state && (file.baseline || kind.firstLook?.listing)) {
    sync.feed.put(kind.name, key, { ...firstOf(sync, kind, key, false), h: hashState(kind, file.state) });
    sync.poke();
  }
  return true;
}

/** Listen before the first look, so a save during the scan cannot fall between the two. */
export function watchKinds(sync: DeviceSync, looks: Looks): Array<() => void> {
  const offs: Array<() => void> = [];
  const changed: Changed = (kind, key, gone, quiet) => { void sync.touch(kind, key, gone, quiet); };
  const known = new Set(sync.feed.names());
  for (const kind of sync.kinds.values()) {
    const table = TABLE.has(kind.name); // its rows are noted by their triggers, so the event only says "tell the others"
    for (const [event, gone, field = 'id'] of kind.events ?? []) {
      offs.push(sync.s.bus.on(event, (data: unknown) => {
        const row = data as Record<string, unknown> | undefined; // with `twinOf` a plan's twin row, which went here only (accounts/twins.ts)
        if (table) { if (row?.twinOf) sync.feed.hereOnly(kind.name, String(row.id)); else sync.poke(); return; }
        const value = row?.twinOf ? [] : row?.[field];
        for (const key of Array.isArray(value) ? value : [value]) changed(kind.name, String(key ?? ''), gone);
      }));
    }
    if (kind.listen) {
      kind.firstLook?.begin(() => sync.feed.fromStart(kind.name, selfId(sync.s.db)), sync.s.clock.now(),
        () => looks.fileClock ?? new FileClock(sync.feed.clock()), known.has(kind.name));
      // What a kind reports while it starts, before it has any line, is what was here already: look() notes it at 0.
      let starting = true;
      const heard = (clock?: Clock): Changed => (name, key, gone, quiet, file) => {
        if (file || !starting || known.has(name)) void sync.touch(name, key, gone, quiet, file, clock);
      };
      offs.push(kind.listen(heard(), () => {
        const files = looks.fileClock;
        return heard({ next: files?.next ?? sync.feed.clock(), files });
      }));
      starting = false;
    }
  }
  return offs;
}

/** Note a local change, using the clock at the save for a delayed scan. */
export function note(sync: DeviceSync, kind: Kind, key: string, goneHere: boolean, state: State | undefined, quiet: boolean, clock?: Clock, file?: ScannedFile): void {
  let gone = goneHere;
  if (!gone && !state) {
    const line = sync.feed.get(kind.name, key);
    if (!kind.retract || !line || line.gone || !kind.has(key)) return; // it stays here now (a login kept on this device): gone for the others
    gone = true;
  }
  if (state && kind.removal?.(state)) gone = true;
  sync.stuck.clear('refused', kind.name, key); // a change here replaces what another device sent
  const h = state ? hashState(kind, state) : '';
  if (quiet) { sync.feed.settle(kind.name, key, h); return; }
  const by = selfId(sync.s.db);
  const own = clock ? (old?: Entry) => {
    const saved = kind.savedAt?.(key);
    if (gone && kind.savedAt && saved === undefined && (old || file)) {
      // Only a scan noticed this removal. It supersedes the version that disappeared,
      // not a concurrent save. A file hashed but not listed yet was a baseline (0).
      return { l: (old?.l ?? 0) + 1, at: undatedRemoval(sync.s.clock.now()), by };
    }
    const l = Math.max(file?.next ?? clock.files?.forSave(saved) ?? clock.next, (old?.l ?? 0) + 1);
    clock.next = l + 1;
    return { l, at: saved ?? sync.s.clock.now(), by };
  } : kind.since && ((old?: Entry) => (old ? { l: Math.max(2, old.l + 1, leftOut(sync.s.db, key) + 1), at: sync.s.clock.now(), by } : firstOf(sync, kind, key, true)));
  if (sync.feed.touch(kind.name, key, { gone, h, by, wasHere: !!file, confirm: file?.confirm }, own)) sync.poke();
}
