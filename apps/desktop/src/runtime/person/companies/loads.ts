// The last taps, for a device that was off. Only the holder says what it handed over, not its neighbours.
// Owns: a short history in this profile. Never: names a company user or carries a grant, a code or a folder.

import { readFileSync } from 'node:fs';
import type { MyLoad } from '../../../shared/model/my-id.ts';
import { isKey, MAX_DEVICES, standingOf } from '../../../shared/person/index.ts';
import { writeAtomic } from '../../root/text-doc.ts';
import type { PersonStore } from '../store.ts';

const DAYS_90 = 90 * 86_400_000;
const LIMIT = 50;
const label = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && !!v.trim();

function load(value: unknown, now: number): MyLoad | undefined {
  const { id, holder, person, at, company, name, on, silent, agent, unconfirmed } = (value ?? {}) as Partial<MyLoad>;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{22}$/.test(id) || !isKey(holder) || !isKey(person) || person === holder) return;
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < now - DAYS_90 || at > now + 86_400_000) return;
  if (!label(company) || !label(name) || !label(on) || (agent !== undefined && !label(agent))) return;
  if (!Array.isArray(silent) || silent.length > MAX_DEVICES || !silent.every(label)) return;
  return { id, holder, person, at, company, name, on, silent, ...(agent ? { agent } : {}), ...(unconfirmed ? { unconfirmed: true } : {}) };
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

  #history(from?: string, value?: unknown): MyLoad[] {
    const { is, root, me, list } = this.#store.look();
    if (is !== 'in' || !root || !me || !list) return [];
    const file = this.#store.companies + '.loads';
    const now = this.#now();
    const seen = new Map<string, MyLoad>();
    let news = false;
    const add = (input: unknown, who?: string) => {
      if (!Array.isArray(input) || input.length > LIMIT) return;
      for (const raw of input) {
        const one = load(raw, now);
        if (!one || (who && one.holder !== who)) continue;
        const key = one.holder + one.id;
        const kept = seen.get(key);
        // The receipt settles an open one. Nothing opens a settled one again.
        if (kept && (!kept.unconfirmed || one.unconfirmed)) continue;
        seen.set(key, one);
        news = true;
      }
    };
    try {
      const was = JSON.parse(readFileSync(file, 'utf8'));
      if (was.root === root && was.me === me) add(was.loads);
    } catch { /* a missing history is empty; it can never give permission */ }
    news = false;
    if (from && standingOf(list).in.has(from)) add(value, from);
    const loads = [...seen.values()].sort((a, b) => b.at - a.at).slice(0, LIMIT);
    if (news) {
      writeAtomic(file, JSON.stringify({ root, me, loads }));
      this.#changed();
    }
    return loads;
  }

  all(): MyLoad[] { return this.#history(); }
  mine(): MyLoad[] {
    const { me } = this.#store.look();
    return this.all().filter((one) => one.holder === me);
  }
  hear(from: string, value: unknown): void { this.#history(from, value); }
}
