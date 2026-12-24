// The mark "this device was removed from the company" (23.12.2026: a PC taken out by another device went on alone – its
// agents ran, its window showed the company as if nothing had happened). It names the device key it is about, so a folder
// that joins again under another key is not bound by it. While it stands no agent works here (comm-only.ts), no other PC is
// dialed or let in (mesh.ts linkable), the device is not findable and off the meeting server (connect.ts), and the window
// says it with "Delete from this device" (ui/shell/removed-notice.ts). Nothing is deleted by itself.
// Owns: the mark in kv ('company'/'removed-here'). Never: decides whether a removal is believed (company/removed.ts), or ends anything.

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

export type RemovedHere = Pick<Removal, 'key' | 'at' | 'by'>;

/** When and by which device (its key) this device was removed from the company; undefined: it was not. */
export function removedHere(db: Db): RemovedHere | undefined {
  try {
    const mark = new KvRepo(db).get<RemovedHere>(NS, KEY);
    return mark && new DevicesRepo(db).self()?.publicKey === mark.key ? mark : undefined;
  } catch { return undefined; }
}

export function setRemovedHere(db: Db, { key, at, by }: RemovedHere, now: number): void {
  new KvRepo(db).set(NS, KEY, { key, at, by }, now);
}

/** This device is in a company again. */
export function clearRemovedHere(db: Db): void { new KvRepo(db).delete(NS, KEY); }
