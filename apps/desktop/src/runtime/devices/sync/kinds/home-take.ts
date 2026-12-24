// What a home project's file unit does on the disk (kinds/home.ts; Umzug 21.11.2026, part 2 – share-take.ts until
// 02.12.2026): one decision per file under the root home:<agent>'s rule 'keep both' (files/hooks.ts decide, on the file's
// own version vector), then the file in place through the one file engine – pulled by sha256 from the sender first, then
// the agent's other online homes (any that has those bytes), into a part file beside it, checked that the file here did
// not change meanwhile and that the folder is still the one it was, put in place by the one writer with its writer's time.
// - An entry is the unit's state here; while it is not on the disk yet (the folder held, a pull that waits) it is
//   `pending` and `was` says what the disk holds as far as this device knows (null: nothing known).
// - What the disk holds now: as known when it is unchanged since; a change of this device's own when it changed (one more
//   count of this device in the file's vector); in a fresh folder (a new home, a folder replaced, a folder back after it
//   went) whatever is there is a version of its own that saw nothing – so a different file there is kept beside, never
//   overwritten, and a missing one is filled, never told as removed. Before the units, the mirror's list of what two
//   homes last agreed on counts once for the very folder it was kept for (`firstVv`). Agents with the same home project
//   share one disk: a file whose content another of them holds is that one's version (`sibling`), never a change here.
// - Each entry stands alone: one that cannot be looked at or pulled is answered as failed and comes again; it never reads
//   as removed. What is a link, a folder or a file over the limit here, or lies behind a link or junction, is left alone:
//   never written over, renamed or removed (files/scan.ts look 'skip', Guard).
// Owns: completing an entry and the copy beside. Never: decides who is a home, whether a folder is mirrored, or writes
// outside the home folder.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { lstat, mkdir, rename, rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import { Guard, ROOTS, bumpVv, copyName, decide, dominates, inside, joinVv, look, pull, putInPlace, tempBeside, type PieceAsk, type Seen, type Vv } from '../../files/index.ts';
import type { Folder } from './home-folder.ts';

const HOME = ROOTS.home;

/** A home file as its unit travels: sha '' = removed; `vv` its own version vector; `by` the device that wrote this version; `home` the project's path. */
export interface FileState { sha: string; size: number; mtime: number; vv: Vv; by: number; home: string }
/** A home file as this device keeps it (see the header). */
export interface Entry extends FileState { pending?: true; was?: FileState | null }

/** What completing an entry needs: the folder, this device, the entries, and where the bytes may come from. */
export interface Take {
  folder: Folder;
  self: number;
  guard: Guard;
  entry(rel: string): Entry | undefined;
  put(rel: string, entry: Entry): void;
  /** A new unit here (a copy beside): it travels. */
  added(rel: string): void;
  /** The name of device `n` in a copy's name. */
  label(n: number): string;
  /** The devices that may hold a file, the sender first. */
  holders(): string[];
  /** One piece of `rel` from `peer`. */
  get(peer: string, rel: string, offset: number, ask: PieceAsk): Promise<unknown>;
  alive(): boolean;
  /** A fresh folder's first version vector of a file found there (firstVv). */
  first(rel: string, sha: string): Vv;
  /** The version another agent with the same home project holds of `rel` with that content (one disk: its file is that version). */
  sibling(rel: string, sha: string): FileState | undefined;
}

/** The state as it travels (no local marks). */
export const stateOf = (entry: Entry): FileState => ({ sha: entry.sha, size: entry.size, mtime: entry.mtime, vv: entry.vv, by: entry.by, home: entry.home });
/** What the scanner compares a known version with (undefined: no file). */
export const seenOf = (state: FileState | null | undefined): Seen | undefined => (state?.sha ? { sha: state.sha, size: state.size, mtime: state.mtime } : undefined);

/**
 * Puts the pending entry `rel` on the disk (see the header). 'kept': this device's version stays (or the vectors joined)
 * – what it holds now goes back as its own change. Throws when the file could not be looked at or pulled (it comes again).
 */
export async function complete(t: Take, rel: string, fresh: boolean): Promise<'kept' | undefined> {
  const entry = t.entry(rel);
  if (!entry?.pending) return undefined;
  if (!t.alive()) throw new Error('the project folder is not the one it was');
  const theirs = stateOf(entry);
  const base = fresh ? undefined : entry.was ?? undefined;
  const old = seenOf(base);
  const now = await look(t.folder.root, rel, old, t.guard);
  if (now === 'skip') { t.put(rel, theirs); return undefined; } // not carried here: left alone
  const mine = mineOf(t, rel, now, old, base, fresh);
  const verdict = decide(mine, theirs);
  if (verdict === 'same') {
    const disk = now !== 'gone' ? { size: now.size, mtime: now.mtime } : {};
    if (!base) { t.put(rel, { ...theirs, ...disk }); return undefined; } // found with nothing known of it, the same content: it is that version
    const vv = joinVv(theirs.vv, mine.vv); // two known versions of the same content: the vectors join, and go back when they grew
    t.put(rel, { ...theirs, ...disk, vv });
    return dominates(vv, theirs.vv) ? 'kept' : undefined;
  }
  if (verdict === 'keep') {
    t.put(rel, { ...mine, vv: bumpVv(joinVv(mine.vv, theirs.vv), t.self) });
    return 'kept';
  }
  await place(t, rel, theirs, mine, verdict === 'aside');
  return undefined;
}

/** What the disk holds of `rel` now as a version (see the header). */
function mineOf(t: Take, rel: string, now: Seen | 'gone', old: Seen | undefined, base: FileState | undefined, fresh: boolean): FileState {
  if (base && now === old) return base; // unchanged since this device knew it
  const home = t.folder.home;
  const known = (base?.sha || now !== 'gone') ? t.sibling(rel, now === 'gone' ? '' : now.sha) : undefined;
  if (known) return now === 'gone' ? known : { ...known, size: now.size, mtime: now.mtime }; // another agent's unit of this folder did it
  if (now === 'gone') return { sha: '', size: 0, mtime: 0, vv: fresh || !base?.sha ? base?.vv ?? {} : bumpVv(base.vv, t.self), by: t.self, home };
  return { sha: now.sha, size: now.size, mtime: now.mtime, vv: fresh ? t.first(rel, now.sha) : bumpVv(base?.vv ?? {}, t.self), by: t.self, home };
}

/**
 * Puts `theirs` in place of `mine` (what the disk holds): removed, or pulled first and then – the disk still holding `mine`
 * and the folder the one it was – `mine` moved beside it (`aside`) and theirs put in place. A pull that fails changes nothing.
 */
async function place(t: Take, rel: string, theirs: FileState, mine: FileState, beside: boolean): Promise<void> {
  const file = inside(t.folder.root, rel, HOME)!;
  const unchanged = async () => {
    const now = await look(t.folder.root, rel, undefined, new Guard(t.folder.root, HOME)); // a fresh guard: no link came meanwhile
    if (now === 'skip' || (now === 'gone' ? '' : now.sha) !== mine.sha) throw new Error('it changed here meanwhile');
    if (!t.alive()) throw new Error('the project folder is not the one it was');
  };
  if (!theirs.sha) {
    if (mine.sha) { await unchanged(); await rm(file, { force: true }); }
    t.put(rel, theirs);
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  await pull({
    sha: theirs.sha, size: theirs.size || undefined,
    holders: t.holders().map((peer) => ({ name: peer, get: (offset, ask) => t.get(peer, rel, offset, ask) })),
    temp: () => tempBeside(file, HOME.part),
    place: async (temp) => {
      await unchanged();
      if (beside) await aside(t, rel, mine);
      await putInPlace(temp, file);
      await utimes(file, new Date(), theirs.mtime / 1000).catch(() => undefined); // its writer's time
      const info = await lstat(file);
      t.put(rel, { ...theirs, size: info.size, mtime: info.mtimeMs });
    },
  });
}

/** Moves this device's version `mine` of `rel` beside it – "name (from <its writer>).ext", numbered when that name holds another file; one holding the same is enough. */
async function aside(t: Take, rel: string, mine: FileState): Promise<void> {
  const file = inside(t.folder.root, rel, HOME)!;
  const label = t.label(mine.by);
  for (let n = 1; n < 100; n++) {
    const copy = copyName(rel, n === 1 ? label : `${label} ${n}`);
    const target = inside(t.folder.root, copy, HOME);
    if (!target || !await t.guard.ok(copy)) break;
    const there = await look(t.folder.root, copy, undefined, t.guard);
    if (there !== 'gone') {
      if (there !== 'skip' && there.sha === mine.sha) { await rm(file, { force: true }); return; } // that version is kept there already
      continue;
    }
    await rename(file, target);
    const info = await lstat(target);
    t.put(copy, { sha: mine.sha, size: info.size, mtime: info.mtimeMs, vv: { [String(t.self)]: 1 }, by: mine.by, home: t.folder.home });
    t.added(copy);
    return;
  }
  throw new Error('no free name beside it');
}

/**
 * What the mirror before the units (share-tree.ts until 02.12.2026) kept of the folder: per path the contents it last agreed
 * on with another home, from <data>/share/project-<hash>.json – only for the very folder it was kept for. A fresh folder's
 * file then starts from that agreement ({0: 1} – one version every home had; changed since: one more count of this
 * device) instead of standing alone ({n: 1}), so a file only one home changed while the update ran is taken, not doubled.
 */
export function firstVv(data: string | undefined, folder: Folder, self: number): (rel: string, sha: string) => Vv {
  const agreed = new Map<string, Set<string>>();
  try {
    const file = path.join(data ?? '', 'share', `project-${createHash('sha256').update(folder.key).digest('hex').slice(0, 24)}.json`);
    const value = JSON.parse(readFileSync(file, 'utf8')) as { id?: unknown; agreed?: Record<string, Record<string, unknown>> };
    if (data && value.id === folder.id && value.agreed && typeof value.agreed === 'object') {
      for (const list of Object.values(value.agreed)) for (const [rel, sha] of Object.entries(list ?? {})) if (typeof sha === 'string' && sha) (agreed.get(rel) ?? agreed.set(rel, new Set()).get(rel)!).add(sha);
    }
  } catch { /* none, or not for this folder: every file stands alone */ }
  return (rel, sha) => {
    const known = agreed.get(rel);
    if (!known) return { [String(self)]: 1 };
    return known.has(sha) ? { 0: 1 } : { 0: 1, [String(self)]: 1 };
  };
}
