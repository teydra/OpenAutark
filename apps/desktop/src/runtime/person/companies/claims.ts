// Even a device already out can warn of the other half of a crossed removal. That is not a list update.
// Owns: the holder's unanswered questions. Never: adds or removes a key, or treats silence as consent.

import { readFileSync } from 'node:fs';
import { entryOk, isKey, MAX_ENTRIES, MAX_REMOVALS_ALL, MAX_WRONG, standingOf } from '../../../shared/person/index.ts';
import { ancestors } from '../../remote/load-check.ts';
import { writeAtomic } from '../../root/text-doc.ts';
import { verify } from '../own.ts';
import type { PersonStore } from '../store.ts';

interface Questions { root: string; me: string; from: Record<string, string>; mine: string[] }

function read(file: string, root: string, me: string): Questions {
  const clean = { root, me, from: {}, mine: [] };
  let saved: Questions;
  try { saved = JSON.parse(readFileSync(file, 'utf8')) as Questions; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return clean; throw error; }
  if (!isKey(saved.root) || !isKey(saved.me) || !Array.isArray(saved.mine) || !saved.mine.every(isKey) ||
      !saved.from || Array.isArray(saved.from) || typeof saved.from !== 'object' ||
      !Object.entries(saved.from).every(([key, by]) => isKey(key) && isKey(by))) throw new Error('Unreadable questions.');
  return saved.root === root && saved.me === me ? saved : clean;
}

export class Claims {
  readonly #store: Pick<PersonStore, 'companies' | 'look'>;
  readonly #file: string;
  #failed = false;
  constructor(store: Pick<PersonStore, 'companies' | 'look'>) {
    this.#store = store;
    this.#file = store.companies + '.claims';
  }

  #now() {
    const { is, list, me } = this.#store.look();
    if (this.#failed || is !== 'in' || !list || !me) throw new Error('No current device list.');
    const live = standingOf(list);
    if (!live.in.has(me) || live.finished) throw new Error('No current device list.');
    const saved = read(this.#file, live.root, me);
    const by = (peer: string): string | undefined => {
      if (saved.mine.includes(peer)) return;
      for (const key of ancestors(list, peer)) if (saved.from[key]) return saved.from[key];
      return;
    };
    return { live, saved, by };
  }

  blocks(peer: string): boolean {
    try { return !!this.#now().by(peer); } catch { return true; }
  }

  waiting(): Array<{ key: string; by: string }> {
    const { live, saved, by } = this.#now();
    return [...live.in].flatMap((key) => {
      const out = by(key);
      return key !== saved.me && out ? [{ key, by: out }] : [];
    });
  }

  mine(key: string, by: string): boolean {
    const now = this.#now();
    if (key === now.saved.me || !now.live.in.has(key) || !by || now.by(key) !== by) return false;
    now.saved.mine.push(key);
    writeAtomic(this.#file, JSON.stringify(now.saved));
    return true;
  }

  /** Only a signed removal by a former device. Keep one question per known target, not one per message. */
  warn(from: string, given: unknown): number {
    if (!Array.isArray(given) || given.length > MAX_ENTRIES) return 0;
    let tried = 0;
    try {
      if (this.#store.look().is !== 'in') return 0;
      const { live, saved } = this.#now();
      if (!live.ever.has(from) || live.in.has(from)) return 0;
      let changed = false, wrong = 0;
      const valid = new Set<string>();
      for (const raw of given) {
        if (raw?.t !== 'remove' || raw.root !== live.root || !live.ever.has(raw.by) || live.in.has(raw.by)) continue;
        if (valid.has(raw.sig)) continue;
        if (valid.size >= MAX_REMOVALS_ALL) break;
        tried++;
        const entry = entryOk(raw, verify);
        if (entry?.t !== 'remove') {
          if (++wrong > MAX_WRONG) break;
          continue;
        }
        valid.add(entry.sig);
        for (const key of entry.out) {
          // A target may even be this PC: it can be above the asker in the chain.
          if (!live.ever.has(key) || saved.from[key]) continue;
          saved.from[key] = entry.by;
          changed = true;
        }
      }
      if (changed) writeAtomic(this.#file, JSON.stringify(saved));
    } catch { this.#failed = true; } // an unreadable or unwritable file must not give permission
    return tried;
  }
}
