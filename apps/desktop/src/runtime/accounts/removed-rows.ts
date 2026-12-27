// The person's Remove of a plan, by the plan's own id and for this company alone. A removal that says whose login it is counts in all
// their companies (removed-logins.ts), so another PC is heard about that only once it is proven to be theirs. Where it is only
// listed as theirs, as beside a second CEO, the plan still leaves this company there: the sync takes its row. The sync does not
// tell whether the plan itself was meant or this company only, so a PC that took the plan out of this company for that Remove says
// it with the plan's id (remote/plan-offers.ts), and then the sign-in made there ends too. That is the PC of the Remove, also when
// it was clicked in another company there, and one that heard of it as proven to be theirs.
// It takes both halves, whichever comes first: that word, and this PC's own note of the home the plan ran on as the sync took
// it. So the word alone takes no plan out, and it never names a home. A plan whose home was found by its address alone
// (address-home.ts) leaves no note: the sign-in in there may be another plan's.
// On such a PC its own word also stands against the plan coming back: what another PC changed of it meanwhile, as a
// check of the login there does, would else be the newer line and undo the removal (devices/sync/tables.ts `stands`). It stands
// so many times, not for ever: another CEO's PC may answer each time that the plan is his, and an older app between the two loses
// that word on the way. Counted for each Remove, on each PC that says it, so the PCs always come to rest.
// Owns: those two lists and what this PC says itself, all in this company's kv. Never: ends a sign-in (removed-logins.ts does),
// writes to the person's record, or passes on what another PC said by a plan's id.

import type { Account, ProviderId } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { homeKey } from './company-homes.ts';

/** One plan the person removed, by the id its row has on every PC of this company. */
export interface RemovedRow { id: string; at: number }
/** One this PC says itself; `held`: how often its removal went out again. */
interface SaidRow extends RemovedRow { held?: number }
/** A plan the sync took from here: `made` is when it was added, as a later one may have the same id. */
export interface TakenRow { id: string; provider: ProviderId; home: string; made: number }

const NS = 'accounts';
const SAID = 'removed-rows.said';
const HEARD = 'removed-rows.heard';
const TAKEN = 'removed-rows.taken';
const MAX = 100;
/** Each other PC that changed the plan before it heard of the removal takes one or two; a plan its person removed must not come back for want of a few more. */
const HOLDS = 10;
const DAY = 86_400_000;
const ID = /^[\w-]{1,100}$/;

/** What another PC says, as this PC takes it. Two PCs' clocks differ a little; a time further ahead counts as now, else it would mean a plan added later too. */
export function rowsFrom(value: unknown, now: number): RemovedRow[] {
  return (Array.isArray(value) ? value : []).slice(-MAX).flatMap((entry) => {
    const { id, at } = (entry ?? {}) as { id?: unknown; at?: unknown };
    return typeof id === 'string' && ID.test(id) && Number.isSafeInteger(at) && (at as number) > 0 ? [{ id, at: (at as number) > now + DAY ? now : at as number }] : [];
  });
}

/** The person removed the plan `id` everywhere, this PC took it out of this company for that, and the one added at `made` is that plan, not one added since. */
export const removedHere = (db: Db, id: string, made: unknown): boolean =>
  (new KvRepo(db).get<RemovedRow[]>(NS, SAID) ?? []).some((row) => row.id === id && Number(made) <= row.at);

/** That removal goes out once more, above a row that still has the plan; false: it did so often enough, and the row counts. */
export function holdsAgain(db: Db, id: string, now: number): boolean {
  const kv = new KvRepo(db);
  const said = kv.get<SaidRow[]>(NS, SAID) ?? [];
  const held = said.find((row) => row.id === id)?.held ?? 0;
  if (held >= HOLDS) return false;
  kv.set(NS, SAID, said.map((row) => (row.id === id ? { ...row, held: held + 1 } : row)), now);
  return true;
}

export class RemovedRows {
  private readonly db: Db;
  private readonly now: () => number;
  constructor(db: Db, now: () => number) { this.db = db; this.now = now; }

  private read<T>(key: string): T[] { return new KvRepo(this.db).get<T[]>(NS, key) ?? []; }
  private put<T>(key: string, entry: T, stays: (other: T) => boolean): void {
    new KvRepo(this.db).set(NS, key, [...this.read<T>(key).filter(stays), entry].slice(-MAX), this.now());
  }

  /** Of two removals of one plan the later one counts. */
  private later(key: string, rows: readonly RemovedRow[]): void {
    const known = new Map(this.read<RemovedRow>(key).map(({ id, at }) => [id, at]));
    for (const row of rows) if (row.at > (known.get(row.id) ?? 0)) this.put<RemovedRow>(key, row, ({ id }) => id !== row.id);
  }

  /** The person removed this plan everywhere, and this PC takes it out of this company. */
  say(row: RemovedRow): void { this.later(SAID, [row]); }
  /** The same for a click on Remove: always a new removal, also when this PC's clock was set back since the last one, so it stands `HOLDS` times again. */
  clicked({ id, at }: RemovedRow): void { this.say({ id, at: Math.max(at, 1 + (this.read<SaidRow>(SAID).find((row) => row.id === id)?.at ?? 0)) }); }
  /** What their other PCs in this company are told. */
  said(): RemovedRow[] { return this.read<SaidRow>(SAID).map(({ id, at }) => ({ id, at })); }

  /** Another PC of theirs says it. */
  hear(rows: readonly RemovedRow[]): void { this.later(HEARD, rows); }

  /** The sync takes this plan of the person's from here; `home`: the plan's own. What ran in that home before it means the sign-in there no more. */
  take({ id, provider, createdAt }: Pick<Account, 'id' | 'provider' | 'createdAt'>, home: string): void {
    this.put<TakenRow>(TAKEN, { id, provider, home, made: createdAt }, (row) => homeKey(row.home) !== homeKey(home));
  }

  /** The plans of which both halves are here, with the time of their removal. */
  due(): Array<TakenRow & { at: number }> {
    const heard = new Map(this.read<RemovedRow>(HEARD).map(({ id, at }) => [id, at]));
    return this.read<TakenRow>(TAKEN).flatMap((row) => { const at = heard.get(row.id); return at !== undefined && at >= row.made ? [{ ...row, at }] : []; });
  }

  /** That one is settled; one taken since is not. */
  done({ id, home, made }: TakenRow): void {
    new KvRepo(this.db).set(NS, TAKEN, this.read<TakenRow>(TAKEN).filter((row) => row.id !== id || row.home !== home || row.made !== made), this.now());
  }
}
