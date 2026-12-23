// What a linked phone may do here (identity-sync §3.1/P8, one channel): the scope the HTTP port gave its token, from the
// lists instead – its row's user number (numbers.userOf) and the relation of that user to this device's user (whose.ts):
// - the same user – this device's own phone (scope 'device');
// - another user of a CEO user's device – that person's device (scope 'person', people/access.ts checks every call), with
//   the role 'ceo' when they are a CEO too: a phone has its own user's rights, on every PC of the company;
// - a user whose access ended, any other user's phone on a member's device, and one that is nobody's here (whose.ts) – no
//   scope: the phone gets no link here and goes on to its company's next PC; it keeps the company (rendezvous/phone.ts).
// Without a number yet the row's own person says it (`allow.personId`, pairing by the older ways), as pwa/service.ts did.
// Owns: that one answer. Never: writes, or decides what a scope may see (rpc/scopes.ts).

import type { ClientScope } from '../../../shared/api/protocol.ts';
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
