// What a linked phone may do here (identity-sync §3.1/P8, one channel): the scope the HTTP port gave its token, from the
// lists instead – its row's user number (numbers.userOf) and the relation of that user to this device's user (whose.ts):
// - the same user – this device's own phone (scope 'device');
// - another user of a CEO user's device – that person's device (scope 'person', people/access.ts checks every call), with
//   the role 'ceo' when they are a CEO too: a phone has its own user's rights, on every PC of the company;
// - a user whose access ended, any other user's phone on a member's device, and one that is nobody's here (whose.ts) – no
//   scope: the phone gets no link here and goes on to its company's next PC; it keeps the company (rendezvous/phone.ts).
// Without a number yet the row's own person says it (`allow.personId`, pairing by the older ways), as pwa/service.ts did.
// phoneGone says which of these it is: true only for the first, a phone the company itself let go, so its screen may say so.
// phoneHeld: a phone that only waits here; it is told neither.
// phoneRemoved: the key of a phone that links again after that; it is let in to hear it (rendezvous/phone.ts).
// Owns: these four answers. Never: writes, or decides what a scope may see (rpc/scopes.ts).

import type { ClientScope } from '../../../shared/api/protocol.ts';
import { deviceRow } from '../../numbers/store.ts';
import { PeopleRepo } from '../../people/repo.ts';
import { relayPhone } from '../rendezvous/phone.ts';
import { DevicesRepo } from '../repo.ts';
import { personOf, type WhoseDeps } from './whose.ts';

export type ScopeDeps = WhoseDeps;

/** The scope a phone's link serves its calls with; undefined: refused (not an accepted phone, or its person's access ended). */
export function phoneScope(deps: ScopeDeps, deviceId: string): ClientScope | undefined {
  if (!relayPhone(new DevicesRepo(deps.db).get(deviceId))) return undefined;
  const personId = personOf(deps, deviceId);
  if (personId === undefined) return undefined;
  if (!personId) return { kind: 'device', deviceId, secure: true };
  const person = new PeopleRepo(deps.db).get(personId);
  if (!person || person.owner || person.status === 'revoked') return undefined;
  return { kind: 'person', personId: person.id, deviceId, secure: true, role: person.role === 'ceo' ? 'ceo' : 'member' };
}

/** Whether this phone is held here (company/heard.ts): no scope until it is let go, and no word that it was removed. */
export function phoneHeld(deps: ScopeDeps, deviceId: string): boolean {
  const numbers = deps.numbers();
  const row = numbers && deviceRow(deps.db, 'id', deviceId);
  const entry = row && (row.key ? numbers.deviceByKey(row.key) : numbers.deviceByRef(deviceId));
  return Boolean(entry && entry.removedAt === undefined && numbers?.held?.(entry));
}

/** Whether the company let this phone go: its entry was removed, or its user's access ended. Not so for a phone this device
 *  only does not serve, and not when it cannot be told: a phone that hears it says so on its screen. */
export function phoneGone(deps: ScopeDeps, deviceId: string): boolean {
  const row = deviceRow(deps.db, 'id', deviceId);
  if (!row) return false;
  const numbers = deps.numbers();
  const entry = numbers && (row.key ? numbers.deviceByKey(row.key) : numbers.deviceByRef(deviceId));
  if ((entry ?? row).removedAt !== undefined) return true;
  const user = entry && numbers?.user(entry.user);
  if (user?.status === 'removed') return true;
  const personId = user ? user.ref : row.personId;
  return Boolean(personId) && new PeopleRepo(deps.db).get(personId!)?.status === 'revoked';
}

/** Whether the phone with this key, which says it has the id `claimedId`, is one the company let go. Not so for one paired again –
 *  a pairing gives it a new id, and the word of it may not be here yet – nor for a row another entry of the same phone replaced. */
export function phoneRemoved(deps: ScopeDeps & { mergedAway(key: string): boolean }, key: string, claimedId: string): boolean {
  const row = deviceRow(deps.db, 'public_key', key);
  return row !== undefined && row.id === claimedId && row.kind === 'phone' && !row.self && !row.employer
    && !phoneHeld(deps, row.id) && !phoneScope(deps, row.id) && phoneGone(deps, row.id) && !deps.mergedAway(key);
}
