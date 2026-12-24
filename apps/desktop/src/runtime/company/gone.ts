// "Delete from this device" (23.12.2026): the signed goodbye of one device (shared/company/proofs.ts Gone), kept by every
// PC of the company and passed on at each link-up, so that a device deleted while nobody was reachable still leaves the list.
// What a goodbye does:
// - It ends the one row it names – that row id with that key – and only while the row is live. Whoever brings it: nobody but
//   the device itself could sign it. A key comes back only as a new row, so a goodbye that arrives late never meets it.
// - It never touches a person: one whose last device went this way stays in the company.
// What it proves: that the device went by itself. Such a device comes back with one tap; one somebody took out needs an
// Accept (remote/company-offers.ts). So a goodbye counts as that proof only where it ended the row, or where a linked PC ended the row
// by it (the row is removed as of that very moment here too). One that comes for a row somebody already took out changes
// nothing – a phone that was stolen cannot turn "taken out" into "went by itself" –, and a signed removal always wins.
// Owns: the goodbyes in kv ('company'/'gone', the newest MAX_GONE), signing this device's own, and these rules.
// Never: ends a link or a token (company/compose.ts removeHere), sends anything (company/index.ts, parcels.ts).

import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { goneOk, goneText, type Gone, type Removal } from '../../shared/company/index.ts';
import { SKEW_MS } from './leave.ts';

/** A goodbye brought by a linked PC or by the device's own phone app; the answer says whether that device is off the list. */
export const GONE_METHOD = 'company.gone';
const NS = 'company';
export const MAX_GONE = 256;

export interface GonesDeps {
  db: Db;
  /** This device's own key (base64url). */
  selfKey: string;
  sign(text: string): string;
  now(): number;
  /** Ends the live device with this key here; `soon`: once the answer to that device is out, its end closes the link. */
  removeHere(key: string, at: number, soon: boolean): void;
}

export class Gones {
  private readonly deps: GonesDeps;
  constructor(deps: GonesDeps) { this.deps = deps; }

  /** The goodbyes this device keeps and passes on, newest first. */
  list(): Gone[] { return new KvRepo(this.deps.db).get<Gone[]>(NS, 'gone') ?? []; }

  /** This device's own goodbye; `ref`: its row id. Not kept: it goes from here. */
  make(ref: string): Gone {
    const body = { ref, key: this.deps.selfKey, at: this.deps.now() };
    return { ...body, sig: this.deps.sign(goneText(body)) };
  }

  /**
   * Takes a goodbye in (see the header); `by`: a listed PC passed it on, or the device itself says it on its link. 'ended': it goes on to the links – it is
   * new here (also where the row it ends came first, with the list), or its row went now; 'known': that device is off this list already, or its row
   * could not be ended here and the links have this goodbye from here: passed on once more, two PCs that both cannot end it would send it to each other
   * without end; undefined: it is not signed by its device, or not about a device of this list.
   */
  async take(numbers: Numbers, value: unknown, by?: 'pc' | 'itself'): Promise<'ended' | 'known' | undefined> {
    const gone = await goneOk(value);
    if (!gone || gone.key === this.deps.selfKey) return undefined;
    const row = numbers.deviceByRef(gone.ref);
    if (!row || row.key !== gone.key) return undefined;
    if (row.removedAt !== undefined) {
      return by === 'pc' && row.removedAt === gone.at && this.keep(numbers, gone) ? 'ended' : 'known';
    }
    // a clock that is far off dates it now: the row then says when this company heard of it
    const at = gone.at >= row.addedAt && gone.at <= this.deps.now() + SKEW_MS ? gone.at : Math.max(this.deps.now(), row.addedAt);
    const fresh = this.keep(numbers, gone);
    this.deps.removeHere(gone.key, at, by === 'itself');
    return fresh || numbers.deviceByRef(gone.ref)?.removedAt !== undefined ? 'ended' : 'known';
  }

  /**
   * Keeps a goodbye; whether it is new here and stays. Every PC keeps the same ones, the newest by their own time: two with a full list
   * that each let the oldest arrival go would bring each other the missing ones back without end. In a full list one whose row is still
   * live here goes before all others, however old: its end may fail, and the next start ends the row by it. One dated ahead of this clock
   * counts as the oldest; by its own time it would hold its place for good.
   */
  private keep(numbers: Numbers, gone: Gone): boolean {
    const before = this.list();
    if (before.some((entry) => entry.ref === gone.ref)) return false;
    const full = before.length >= MAX_GONE;
    const latest = this.deps.now() + SKEW_MS;
    const rank = (one: Gone) => {
      const row = full ? numbers.deviceByRef(one.ref) : undefined;
      return { one, live: row !== undefined && row.removedAt === undefined ? 1 : 0, at: one.at > latest ? 0 : one.at };
    };
    const kept = [gone, ...before].map(rank).sort((a, b) => b.live - a.live || b.at - a.at || (a.one.ref < b.one.ref ? 1 : -1)).slice(0, MAX_GONE).map(({ one }) => one);
    if (!kept.includes(gone)) return false;
    new KvRepo(this.deps.db).set(NS, 'gone', kept, this.deps.now());
    return true;
  }

  /** Whether this removed row went by its device's own goodbye, not because somebody took it out. */
  itself(row: Pick<DeviceEntry, 'ref' | 'key' | 'addedAt'>, removals: readonly Removal[]): boolean {
    return !removals.some((removal) => removal.key === row.key && removal.at >= row.addedAt) && this.list().some((gone) => gone.ref === row.ref && gone.key === row.key);
  }
}
