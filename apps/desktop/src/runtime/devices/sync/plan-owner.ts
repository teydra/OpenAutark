// 24.12.2026 (5.1.25): a plan one CEO keeps to themselves ("Only me", accounts/only-me.ts), between the PCs of the company.
// It goes to that CEO's own PCs alone, and one that had it with the others is withdrawn from them: the row's own version
// arrives there without the row (access.ts outgoing). Two things follow from that. Another CEO's PC then holds a removal
// that nobody made, so it means nothing on a PC of the owner's; and that PC may have changed the plan before it heard, in a
// newer row, or may run an older app that knows no such choice. So on the owner's PCs the choice stands above both, and it
// goes out again above whatever came. The owner of a plan, kept to them or opened by them, is also the only one whose removal
// takes it from their PCs, and a removal says whose it is (only-me.ts removalMark): by its version alone one that an older app
// or a withdrawal left behind looks the same. With one CEO there is nobody else, and the newer one wins.
// Two CEOs can each say of one plan that it is theirs, while their PCs do not reach each other. Then each keeps their own word,
// and a PC where the plan is kept does not answer the other CEO's: that one would answer in turn, without end (5.1.48).
// A plan that comes to a PC, for the first time or again, may have a login that is older than that PC's place in the other's
// list (it was another one's alone, or not shared, until now): it is asked for by its key, a member's PC too.
// Owns: these rules, for the plans of CEOs' PCs; what an arriving plan asks for. Never: writes a row or a version (apply.ts).

import type { Row } from '../../db/database.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { UserEntry } from '../../numbers/types.ts';
import { chosenLater, removedBy, rowKeptTo, wordOf } from '../../accounts/only-me.ts';
import { severalCeos } from '../../company/rules.ts';
import type { Self } from './access.ts';
import type { Feed } from './feed.ts';
import type { Peer, Wire } from './kinds/kind.ts';

/**
 * What an arriving plan row or removal meets here, besides its version (`maker`: whose change it is): 'refused' – not for this
 * PC; 'mine' – the plan stays as it is here, and this PC's row goes out above what came; 'rests' – it stays as it is here, and
 * nothing goes out; 'choice' – its owner's later choice, which counts over any change made here. Undefined: the newer one wins,
 * as with every row.
 */
export function planBack(s: RuntimeServices, wire: Wire, self: Self, from: Peer, maker: UserEntry | undefined): 'refused' | 'mine' | 'rests' | 'choice' | undefined {
  const here = s.db.get<Row>('SELECT this_pc_only, only_for FROM accounts WHERE id = ?', [wire.id]);
  const me = self.user.ref;
  const mine = whose(here?.only_for) === me;
  const kept = mine && rowKeptTo(here) !== undefined;
  const several = s.numbers !== undefined && severalCeos(s.numbers);
  if (self.user.n === from.user.n) {
    if (!wire.s) {
      if (several && mine) return wire.who === me ? undefined : 'mine'; // my other PC only passes on that it was taken off, or runs an older app
      return kept && maker && maker.n !== self.user.n ? 'mine' : undefined;
    }
    if (here) return chosenLater(wire.s.only_for, here.only_for) ? 'choice' : undefined;
    const line = s.db.get<{ l: number; at: number; by: string; h: string }>("SELECT l, at, by, h FROM feed WHERE kind = 'accounts' AND id = ? AND gone = 1", [wire.id]);
    if (!line || whose(wire.s.only_for) !== me || removedBy(line.h) === me) return undefined;
    return several || (Number(line.l) === wire.l && Number(line.at) === wire.at && line.by === wire.by) ? 'choice' : undefined; // it went from here before this PC heard whose it is
  }
  if (!wire.s) {
    if (maker?.n === self.user.n) return 'refused'; // my own withdrawal, back from there
    if (mine) return wire.who === me ? undefined : kept && !wire.who ? 'rests' : 'mine';
    return maker?.n === from.user.n && holds(s, wire) ? 'choice' : undefined; // the row came with this very version, before that PC knew the choice
  }
  if (rowKeptTo(wire.s)) return 'refused';
  if (!kept) return undefined;
  const theirs = whose(wire.s.only_for);
  if (theirs && theirs !== me) return 'rests';
  return chosenLater(wire.s.only_for, here!.only_for) ? 'refused' : 'mine'; // refused: my own PC, where I chose that, tells it
}

/** Whose plan it is, by the word of its row: whom it is kept to, or was until they opened it. */
export const whose = (value: unknown): string | undefined => {
  const word = wordOf(value);
  return word?.ref ?? word?.was;
};

/** What hangs on a plan as lines of its own: its login and what was read of its usage. Both went from here with the row, or never came. */
const WITH_PLAN = ['logins', 'readings'];

/**
 * What the sender of a plan's row is asked for by its key. The plan is new here: all that hangs on it, as the lines of it that
 * this PC had count no more. It was here before (`existed`): its login, while there is none, as whoever sent the row first may
 * not have had it. What is in `came`, the same answer, needs no asking.
 */
export function withPlan(feed: Feed, wire: Wire, came: readonly Wire[], existed: boolean): Array<[string, string]> {
  if (wire.k !== 'accounts' || wire.s?.auth !== 'cli') return [];
  if (!existed) feed.giveWay(WITH_PLAN, wire.id);
  return (existed ? ['logins'] : WITH_PLAN)
    .filter((kind) => (feed.get(kind, wire.id)?.l ?? -1) < 0 && !came.some((other) => other.k === kind && other.id === wire.id)).map((kind) => [kind, wire.id]);
}

/** A plan that came by key after its removal finished here asks for its login and readings (withPlan), even at the
 *  end of the list. Ask now for what was not in this answer, else a successful retry too makes the next wait grow. */
export function asksWithPlan(rows: readonly Wire[], retry: Array<[string, string]>): boolean {
  return retry.some(([kind, id]) => WITH_PLAN.includes(kind) && !rows.some((row) => row?.k === kind && row.id === id));
}

/** Whether the list here has this very version of the plan, as one that is here. */
const holds = (s: RuntimeServices, wire: Wire): boolean =>
  s.db.get('SELECT 1 FROM feed WHERE kind = ? AND id = ? AND gone = 0 AND l = ? AND at = ? AND by = ?', [wire.k, wire.id, wire.l, wire.at, wire.by]) !== undefined;
