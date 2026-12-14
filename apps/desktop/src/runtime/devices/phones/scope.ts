// The scope a linked phone's calls run with (identity-sync P8, 30.11.2026: no device token – the channel names the phone,
// the devices list names its user): the phone's row must be an accepted phone with its key; its user is the numbers
// island's entry for that key (the certificate's user, P5), and the relation of that user to this device's user decides
// as at Accept (company/rules.ts relationOf): the same user or two CEO users – this device's own phone (scope 'device');
// a member's phone on a CEO user's device – that person's (scope 'person', their role); anything else no scope (the
// phone tries another device of the company). Without a number yet (a fake, a numbering that failed) the person comes
// from the phone's row (`personId` – migration 127 put it there for a phone paired for a person before P8, whose person
// lived in its token row only), else it is this device's own phone (every phone accepted without a person was). The
// transport is end-to-end encrypted and authenticated: `secure` is true.
// Owns: that mapping. Never: issues anything, or reads a token value.

import type { ClientScope } from '../../../shared/api/protocol.ts';
import type { Db } from '../../db/database.ts';
import { json } from '../../db/database.ts';
import type { Numbers } from '../../numbers/types.ts';
import { relationOf } from '../../company/rules.ts';
import { PeopleRepo } from '../../people/repo.ts';
import { relayPhone } from '../rendezvous/phone.ts';
import { DevicesRepo } from '../repo.ts';

export interface ScopeDeps { db: Db; numbers(): Numbers | undefined }

/** The person a phone belongs to ('' – this device's own; null – another CEO; undefined – no scope here). */
function personOf(deps: ScopeDeps, deviceId: string, key: string): string | null | undefined {
  const numbers = deps.numbers();
  const entry = numbers?.deviceByKey(key);
  const self = numbers?.self();
  if (numbers && entry && self) {
    if (entry.removedAt !== undefined) return undefined;
    const user = numbers.user(entry.user);
    if (!user || user.status === 'removed' || user.kind !== 'human') return undefined;
    const relation = relationOf(numbers, self.user, entry.user);
    if (relation.joinedAs) return undefined;
    return relation.personId ?? (self.user === entry.user ? '' : null);
  }
  const row = deps.db.get<{ allow: string }>('SELECT allow FROM devices WHERE id = ?', [deviceId]);
  const personId = row ? json<{ personId?: unknown }>(row.allow, {}).personId : undefined;
  return typeof personId === 'string' && personId ? personId : '';
}

/** The scope of the phone `deviceId`, or undefined when it is no accepted phone (removed, unknown, no person any more). */
export function phoneScope(deps: ScopeDeps, deviceId: string): ClientScope | undefined {
  const record = new DevicesRepo(deps.db).get(deviceId);
  if (!relayPhone(record)) return undefined;
  const personId = personOf(deps, deviceId, record.publicKey!);
  if (personId === undefined) return undefined;
  if (personId === null) return { kind: 'device', deviceId, secure: true, otherUser: true };
  if (!personId) return { kind: 'device', deviceId, secure: true };
  const person = new PeopleRepo(deps.db).get(personId);
  if (!person || person.status === 'revoked') return undefined;
  if (person.owner) return { kind: 'device', deviceId, secure: true };
  return { kind: 'person', personId: person.id, deviceId, secure: true, role: person.role === 'ceo' ? 'ceo' : 'member' };
}
