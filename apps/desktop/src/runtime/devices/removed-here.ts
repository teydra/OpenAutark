// The mark "this device was removed from the company" (23.12.2026: a PC taken out by another device went on alone – its
// agents ran, its window showed the company as if nothing had happened). It names the device key it is about, so a folder
// that joins again under another key is not bound by it. While it stands no agent works here (comm-only.ts), no other PC is
// dialed or let in (mesh.ts linkable), the device is not findable and off the meeting server (connect.ts), and the window
// says it with "Delete from this device" (ui/shell/removed-notice.ts). Nothing is deleted by itself.
// What waits for an answer – a voice that opens, a ring, a hand-over – takes whileHere() before its wait and looks at it after:
// it goes on only if the removal did not come in between, also when the device is back in a company by then.
// Owns: the mark in kv ('company'/'removed-here') and the signal of this stay in the company. Never: decides whether a removal is believed (company/removed.ts), or ends anything.

import type { Removal } from '../../shared/company/index.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { DevicesRepo } from './repo.ts';

const NS = 'company';
const KEY = 'removed-here';
/** Why the work here ended, as its turns, commands and cloud jobs name it. */
export const REMOVED_REASON = 'This device was removed from the company.';
/** Why a call or a ring does not begin here. */
export const NO_CALLS_HERE = 'This device was removed from the company, so it can make no calls there.';

/** `first`: the device that said it first, where another one passed it on. `heard`: when it came, by the clock here. Neither: from an app before 28.12.2026. */
export interface RemovedHere extends Pick<Removal, 'key' | 'at' | 'by'> { first?: string; heard?: number }

/** When and by which device (its key) this device was removed from the company; undefined: it was not. */
export function removedHere(db: Db): RemovedHere | undefined {
  try {
    const mark = new KvRepo(db).get<RemovedHere>(NS, KEY);
    return mark && new DevicesRepo(db).self()?.publicKey === mark.key ? mark : undefined;
  } catch { return undefined; }
}

const stays = new WeakMap<Db, AbortController>();

/** This device's stay in its company, as a signal taken before a wait: it fires at the removal and stays fired. Who asks after a rejoin gets a fresh one. */
export function whileHere(db: Db): AbortSignal {
  if (removedHere(db)) return AbortSignal.abort();
  let stay = stays.get(db);
  if (!stay) stays.set(db, stay = new AbortController());
  return stay.signal;
}

export function setRemovedHere(db: Db, { key, at, by, first, heard }: RemovedHere, now: number): void {
  new KvRepo(db).set(NS, KEY, { key, at, by, ...(first ? { first } : {}), ...(heard === undefined ? {} : { heard }) }, now);
  const stay = stays.get(db);
  stays.delete(db);
  stay?.abort();
}

/** This device is in a company again, or a person here said that it never left (company/asks.ts). */
export function clearRemovedHere(db: Db): void { new KvRepo(db).delete(NS, KEY); }
