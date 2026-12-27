// The last taps, for a device that was off. Only the holder says what it handed over, not its neighbours.
// Owns: a short history in this profile, for each holder its own. Never: names a company user or carries a grant, a code or a folder.

import { readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import type { MyLoad } from '../../../shared/model/my-id.ts';
import { isKey, MAX_DEVICES, standingOf } from '../../../shared/person/index.ts';
import { takeLock } from '../../remote/follow-lock.ts';
import { pause, renameRetrying } from '../../root/text-doc.ts';
import type { PersonStore } from '../store.ts';

const DAYS_90 = 90 * 86_400_000;
/** For each holder: whatever another device says, it never pushes out what this one gave. */
const LIMIT = 50;
/** Longer than any hand-over with all its tries (hand.ts, holder.ts). */
const WAY_MS = 3 * 60_000;
const label = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && !!v.trim();
const short = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{22}$/.test(v);

/** `way`: written before the company can add the device, and shown only once it did. After a crash it shows by itself: the device may be in. */
type Row = MyLoad & { way?: true };
interface Kept { root: string; me: string; has: ReadonlySet<string>; loads: Row[]; text: string }

function load(value: unknown, now: number): Row | undefined {
  const { id, holder, person, at, key, company, name, on, silent, agent, unconfirmed, way } = (value ?? {}) as Partial<Row>;
  if (!short(id) || !short(key) || !isKey(holder) || !isKey(person) || person === holder) return;
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < now - DAYS_90) return;
  if (!label(company) || !label(name) || !label(on) || (agent !== undefined && !label(agent))) return;
  if (!Array.isArray(silent) || silent.length > MAX_DEVICES || !silent.every(label)) return;
  return {
    id, holder, person, at: Math.min(at, now), key, company, name, on, silent, // a clock that is ahead, there or earlier here, makes nothing newer than now
    ...(agent ? { agent } : {}), ...(unconfirmed ? { unconfirmed: true } : {}), ...(way && at <= now && now - at < WAY_MS ? { way: true } : {}),
  };
}

/**
 * The newest stands first. One that is known stays where and as it is: it can only be settled, and nothing opens it again. One
 * still on its way was never ended, so the device may be in: it is said from now on, and the end of a second try takes nothing.
 */
function put(loads: Row[], one: Row): void {
  const was = loads.find(({ holder, id }) => holder === one.holder && id === one.id);
  if (!was) { loads.unshift(one); return; }
  delete was.way;
  if (!one.unconfirmed) delete was.unconfirmed;
}

/** What stays, the newest first. A company given to the same device again and again pushes out no other one, nor does one on its way. */
function last(loads: Row[]): Row[] {
  loads.sort((a, b) => b.at - a.at);
  const known = new Set<string>(), first: Row[] = [], again: Row[] = [];
  for (const one of loads) {
    if (one.way) continue;
    const what = JSON.stringify([one.holder, one.person, one.key]);
    (known.has(what) ? again : first).push(one);
    known.add(what);
  }
  const count = new Map<string, number>();
  const stays = new Set([...first, ...again].filter(({ holder }) => {
    const n = (count.get(holder) ?? 0) + 1;
    count.set(holder, n);
    return n <= LIMIT;
  }));
  return loads.filter((one) => one.way || stays.has(one));
}

/** A lock that stays behind would hold the history for as long as this app runs, so a busy disk is asked again. */
function free(lock: string): void {
  for (let left = 5; left; left--) {
    try { unlinkSync(lock); return; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; }
    pause(20);
  }
}
export class Loads {
  readonly #store: Pick<PersonStore, 'companies' | 'look'>;
  readonly #now: () => number;
  readonly #changed: () => void;

  constructor(store: Pick<PersonStore, 'companies' | 'look'>, now: () => number, changed: () => void) {
    this.#store = store;
    this.#now = now;
    this.#changed = changed;
  }

  get #file(): string { return this.#store.companies + '.loads'; }

  /** Undefined: there is a file and it cannot be read right now. Taken for empty, the next write would wipe it. */
  #read(): Kept | undefined {
    const { is, root, me, list } = this.#store.look();
    if (is !== 'in' || !root || !me || !list) return;
    const kept: Kept = { root, me, has: standingOf(list).in, loads: [], text: JSON.stringify({ root, me, loads: [] }) };
    try { kept.text = readFileSync(this.#file, 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? kept : undefined; }
    try {
      const was = JSON.parse(kept.text);
      if (was.root === root && was.me === me) kept.loads = (was.loads as unknown[]).flatMap((raw) => load(raw, this.#now()) ?? []);
    } catch { /* a damaged history is empty; it can never give permission */ }
    return kept;
  }

  /**
   * The whole new file or the old one, never half of it: text-doc.ts writeAtomic would write into a busy one. Two companies of
   * this PC can speak right after each other, so what counts is read under a lock. False: the old one stands.
   */
  #edit(change: (kept: Kept) => void): boolean {
    const look = (): string | true | undefined => {
      const kept = this.#read();
      if (!kept) return;
      change(kept);
      const { root, me, loads, text } = kept;
      const next = JSON.stringify({ root, me, loads: last(loads) });
      return next === text || next;
    };
    const first = look();
    if (first === undefined || first === true) return !!first;
    const lock = this.#file + '.lock';
    for (let left = 5; !takeLock(lock); pause(20)) if (!--left) return false;
    const temp = `${this.#file}.${process.pid}.tmp`;
    try {
      const next = look();
      if (next === undefined || next === true) return !!next;
      writeFileSync(temp, next, { mode: 0o600 });
      renameRetrying(temp, this.#file);
    } catch {
      try { rmSync(temp, { force: true }); } catch { /* the next write takes its place */ }
      return false;
    } finally { free(lock); }
    this.#changed();
    return true;
  }

  /** What is still on its way is not said yet. */
  all(): MyLoad[] { return this.#read()?.loads.filter(({ way }) => !way) ?? []; }
  mine(): MyLoad[] {
    const { me } = this.#store.look();
    return this.all().filter((one) => one.holder === me);
  }

  /** What this device gives. True only once exactly this one stands on the disk. No second look: if that failed, the next try would end its way. */
  note(value: Row): boolean {
    const one = load(value, this.#now());
    let stands = false;
    return !!one && this.#edit((kept) => {
      stands = false;
      if (one.holder !== kept.me) return;
      put(kept.loads, one);
      stands = last(kept.loads).some(({ holder, id }) => holder === one.holder && id === one.id);
    }) && stands;
  }
  /** The company answered. It `stands`: from now on it is said. Otherwise it goes, but only while it was on its way. False: not now. */
  end(id: string, stands: boolean): boolean {
    return this.#edit((kept) => {
      const one = kept.loads.find((row) => row.way && row.holder === kept.me && row.id === id);
      if (!one) return;
      if (stands) delete one.way;
      else kept.loads.splice(kept.loads.indexOf(one), 1);
    });
  }

  /** The device said that it arrived. A late word changes nothing else and brings no old one back. False: not now. */
  settle(id: string): boolean {
    return this.#edit((kept) => {
      const one = kept.loads.find((row) => row.holder === kept.me && row.id === id);
      delete one?.unconfirmed;
      delete one?.way;
    });
  }

  /** What another own device says it gave. It says it again on its next line, so a busy file loses nothing. */
  hear(from: string, value: unknown): void {
    if (!Array.isArray(value) || value.length > LIMIT) return;
    this.#edit((kept) => {
      if (from === kept.me || !kept.has.has(from)) return;
      for (const raw of value.toReversed()) {
        const one = load(raw, this.#now());
        if (one?.holder !== from) continue;
        delete one.way; // that is for its own file
        put(kept.loads, one);
      }
    });
  }
}