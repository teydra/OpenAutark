// The last taps, for a device that was off. Only the holder says what it handed over, not its neighbours.
// Owns: a short history in this profile, for each holder its own. Never: names a company user or carries a grant, a code or a folder.

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { MyLoad } from '../../../shared/model/my-id.ts';
import { isKey, MAX_DEVICES, standingOf } from '../../../shared/person/index.ts';
import { renameRetrying } from '../../root/text-doc.ts';
import type { PersonStore } from '../store.ts';

const DAYS_90 = 90 * 86_400_000;
/** For each holder: whatever another device says, it never pushes out what this one gave. */
const LIMIT = 50;
const label = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && !!v.trim();

interface Kept { root: string; me: string; has: ReadonlySet<string>; loads: MyLoad[]; text: string }

function load(value: unknown, now: number): MyLoad | undefined {
  const { id, holder, person, at, company, name, on, silent, agent, unconfirmed } = (value ?? {}) as Partial<MyLoad>;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{22}$/.test(id) || !isKey(holder) || !isKey(person) || person === holder) return;
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < now - DAYS_90) return;
  if (!label(company) || !label(name) || !label(on) || (agent !== undefined && !label(agent))) return;
  if (!Array.isArray(silent) || silent.length > MAX_DEVICES || !silent.every(label)) return;
  // A clock that is ahead, there or earlier here, makes nothing newer than now.
  return { id, holder, person, at: Math.min(at, now), company, name, on, silent, ...(agent ? { agent } : {}), ...(unconfirmed ? { unconfirmed: true } : {}) };
}

/** The newest stands first. One that is known stays where and as it is: it can only be settled, and nothing opens it again. */
function put(loads: MyLoad[], one: MyLoad): void {
  const was = loads.find(({ holder, id }) => holder === one.holder && id === one.id);
  if (!was) loads.unshift(one);
  else if (!one.unconfirmed) delete was.unconfirmed;
}

/** What stays, the newest first. A company given to the same device again and again pushes out no other one. */
function last(loads: MyLoad[]): MyLoad[] {
  loads.sort((a, b) => b.at - a.at);
  const known = new Set<string>(), first: MyLoad[] = [], again: MyLoad[] = [];
  for (const one of loads) {
    const what = JSON.stringify([one.holder, one.person, one.company]);
    (known.has(what) ? again : first).push(one);
    known.add(what);
  }
  const count = new Map<string, number>();
  const stays = new Set([...first, ...again].filter(({ holder }) => {
    const n = (count.get(holder) ?? 0) + 1;
    count.set(holder, n);
    return n <= LIMIT;
  }));
  return loads.filter((one) => stays.has(one));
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

  /** The whole new file or the old one, never half of it: text-doc.ts writeAtomic would write into a busy one. False: the old one stands. */
  #write({ root, me, loads, text }: Kept): boolean {
    const next = JSON.stringify({ root, me, loads: last(loads) });
    if (next === text) return true;
    const temp = `${this.#file}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, next, { mode: 0o600 });
      renameRetrying(temp, this.#file);
    } catch {
      try { rmSync(temp, { force: true }); } catch { /* the next write takes its place */ }
      return false;
    }
    this.#changed();
    return true;
  }

  all(): MyLoad[] { return this.#read()?.loads ?? []; }
  mine(): MyLoad[] {
    const { me } = this.#store.look();
    return this.all().filter((one) => one.holder === me);
  }

  /** What this device gave. True only once exactly this one stands on the disk, open or settled. */
  note(value: MyLoad): boolean {
    const kept = this.#read();
    const one = load(value, this.#now());
    if (!kept || !one || one.holder !== kept.me) return false;
    put(kept.loads, one);
    return this.#write(kept) && this.mine().some(({ id }) => id === one.id);
  }

  /** The device said that it arrived. A late word changes nothing else and brings no old one back. False: not now. */
  settle(id: string): boolean {
    const kept = this.#read();
    if (!kept) return false;
    const one = kept.loads.find((row) => row.holder === kept.me && row.id === id);
    if (!one?.unconfirmed) return true;
    delete one.unconfirmed;
    return this.#write(kept);
  }

  /** What another own device says it gave. It says it again on its next line, so a busy file loses nothing. */
  hear(from: string, value: unknown): void {
    const kept = this.#read();
    if (!kept || from === kept.me || !kept.has.has(from) || !Array.isArray(value) || value.length > LIMIT) return;
    for (const raw of value.toReversed()) {
      const one = load(raw, this.#now());
      if (one?.holder === from) put(kept.loads, one);
    }
    this.#write(kept);
  }
}
