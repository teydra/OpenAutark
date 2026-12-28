// Look through what has no table, once on startup and again on a link-up.
// Owns: what gets a first line and when. Never: scheduling the two parts (looks.ts) or sending lines (pull.ts).

import { errorText } from '../basics.ts';
import { hashState } from './apply.ts';
import { selfId } from './home.ts';
import type { Kind, State } from './kinds/kind.ts';
import { FileClock, type LatePart, type Looks } from './looks.ts';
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
  const slow: Kind[] = [];
  for (const kind of sync.kinds.values()) {
    if (TABLE.has(kind.name)) continue;
    if (kind.async || kind.refresh) { slow.push(kind); continue; }
    try {
      for (const key of sync.feed.unlisted(kind)) noteFirst(kind, key, kind.read(key) as State | undefined);
    } catch (error) {
      notNoted(kind, error);
    }
  }
  await through(slow.filter((kind) => !kind.late), known, false);
  // Changes the scan uncovers predate the lines we now let through. A setting arriving while we
  // look must not give an offline edit or deletion a later logical time than the other PC's edit.
  const clock = { next: sync.feed.clock() };
  looks.fileClock ??= new FileClock(clock.next);
  return async () => {
    if (stopped()) return;
    await through(slow.filter((kind) => kind.late), first ? known : new Set(sync.feed.names()), true, clock); // the files' part before this one may have ended since
    if (!stopped()) sync.poke(); // nobody waited for it, and a first line tells nobody by itself
  };

  /** Goes through kinds that take their time, and through what of them (`late` or not) could not be read before. */
  async function through(kinds: Kind[], known: ReadonlySet<string>, late: boolean, clock?: { next: number }): Promise<void> {
    const changed = (name: string, key: string, gone?: boolean) => { if (known.has(name) || sync.feed.get(name, key)) void sync.touch(name, key, gone, false, clock); };
    for (const kind of kinds) {
      looks.at(kind.name, late);
      try { await kind.refresh?.(changed); } catch (error) { if (!stopped()) notNoted(kind, error); }
      if (stopped()) return;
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
            if (!sync.unreadable(kind.name, key, error)) notNoted(kind, error);
          }
        }
      } catch (error) { // a kind that cannot list its things keeps no other kind from its lines
        notNoted(kind, error);
      }
    }
    for (const [name, key] of sync.stuck.list('unreadable')) { // it may read again
      if (Boolean(sync.kinds.get(name)?.late) !== late) continue;
      if (sync.feed.get(name, key)) { looks.at(name, late); await sync.touch(name, key, false, false, clock); }
      if (stopped()) return;
    }
  }

  function noteFirst(kind: Kind, key: string, state: State | undefined): void {
    if (state && !sync.feed.get(kind.name, key)) sync.feed.put(kind.name, key, { ...firstOf(sync, kind, key, false), h: hashState(kind, state) });
  }

  function notNoted(kind: Kind, error: unknown): void { sync.s.log.warn('sync: not noted', { kind: kind.name, error: errorText(error) }); }
}

/** The version of a thing's first line: 0, so any real change wins – or 1 for the decision a kind knows of (Kind.since); one made here is never below 2 (note). */
export function firstOf(sync: DeviceSync, kind: Kind, key: string, heard: boolean): { l: number; at: number; by: string } {
  const since = kind.since?.(key, heard);
  return since ? { l: 1, ...since } : { l: 0, at: 0, by: selfId(sync.s.db) };
}
