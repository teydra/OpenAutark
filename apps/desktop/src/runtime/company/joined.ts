// A PC with lists of its own takes a company's instead: through the pairing (remote/grant.ts), or as a PC from before
// (devices/sync/lists.ts). A users ref says who somebody is within one company only – the founder's is the same in each –, so
// what names a person by it goes along in the same transaction (24.12.2026, 5.1.25): whose alone a plan login is
// (accounts/only-me.ts). Nobody else of the lists it leaves is in the ones it takes, so every plan it brings is its person's.
// A PC that was in this very company before, as whoever it was then, keeps every name: they are the company's own people.
// The same transaction notes that the company did not begin here (devices/agents-come.ts).
// Owns: that step. Never: the numbers (numbers.join), who may join (grant.ts, devices/sync/switch.ts), or a plan the company
// gave this PC, whose row names the company's people already.

import { wordOf } from '../accounts/only-me.ts';
import type { Db } from '../db/database.ts';
import { noteJoinedHere } from '../devices/agents-come.ts';
import { planFrom } from '../devices/sync/employee.ts';
import { sameCompany } from '../devices/sync/switch.ts';
import type { DeviceEntry, Numbers, Renumbered, UserEntry } from '../numbers/types.ts';

/** numbers.join, with the plans this PC brings and the note that it joined. */
export function joinCompany(db: Db, numbers: Numbers, theirs: { users: UserEntry[]; devices: DeviceEntry[] }, me: { user: number; device: number }, along?: () => void): Renumbered {
  const person = theirs.users.find((user) => user.n === me.user)?.ref;
  const again = sameCompany(theirs, { users: numbers.users(), devices: numbers.devices({ withRemoved: true }) });
  const plans = person === undefined || again ? undefined : () => plansTo(db, person);
  return numbers.join(theirs, me, () => {
    noteJoinedHere(db, Date.now());
    plans?.();
    along?.();
  });
}

/** Every plan here that names somebody, kept to them or opened by them, names `person`; when that was chosen stays. */
function plansTo(db: Db, person: string): void {
  for (const { id, only_for } of db.all<{ id: string; only_for: string }>('SELECT id, only_for FROM accounts WHERE only_for IS NOT NULL')) {
    const word = wordOf(only_for);
    if (!word || (word.ref ?? word.was ?? person) === person || planFrom(db, id) !== undefined) continue;
    db.run('UPDATE accounts SET only_for = ? WHERE id = ?', [JSON.stringify(word.ref ? { ref: person, at: word.at } : { was: person, at: word.at }), id]);
  }
}
