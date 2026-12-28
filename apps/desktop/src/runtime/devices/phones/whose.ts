// Whose phone or browser a device row is, seen from this device (company/rules.ts): the one answer the scope of a phone's
// link (scope.ts), a browser's own token and an open connection (pwa/service.ts, rpc/own-devices.ts) and the owner's
// notifications (pwa/push.ts, pwa/held.ts) go by, so no way in or out has a rule of its own.
// - '' – this device's own user's: the same user number, on whichever of their devices the row was made;
// - a person's id – another user's, also another CEO's (docs/ARCHITECTURE.md "Co-CEO"): their own rights, never this user's;
// - undefined – nobody's here: a removed or held device, a removed user, any other user's on a member's device, and on another CEO's device
//   the company's first CEO, whose record id (`human`) names this device's own user there. A company with several CEOs
//   also takes a row that does not say whose it is for nobody's; with one CEO such a row is theirs, as before.
// Owns: that answer. Never: rights (scope.ts), writes, or how a row is stored (relationOf).

import type { Db } from '../../db/database.ts';
import type { Numbers } from '../../numbers/types.ts';
import { OWNER_REF, deviceRow } from '../../numbers/store.ts';
import { isCeo, severalCeos } from '../../company/rules.ts';

export interface WhoseDeps { db: Db; numbers(): Numbers | undefined }

/** The person a device belongs to (see the header). */
export function personOf(deps: WhoseDeps, deviceId: string): string | undefined {
  const row = deviceRow(deps.db, 'id', deviceId);
  if (!row || row.removedAt !== undefined) return undefined;
  const numbers = deps.numbers();
  const entry = numbers && (row.key ? numbers.deviceByKey(row.key) : numbers.deviceByRef(deviceId));
  const self = numbers?.self();
  if (numbers && entry && self) {
    if (entry.removedAt !== undefined || numbers.held?.(entry)) return undefined;
    if (row.user === undefined && severalCeos(numbers)) return undefined;
    const user = numbers.user(entry.user);
    if (!user || user.status === 'removed' || user.kind !== 'human') return undefined;
    if (user.n === self.user) return '';
    return isCeo(numbers.user(self.user)) && user.ref !== OWNER_REF ? user.ref : undefined;
  }
  const personId = row.personId === OWNER_REF ? '' : row.personId ?? '';
  return !personId && numbers && severalCeos(numbers) ? undefined : personId;
}

/** This device's own user's phone or browser. A device without a row here (this PC's own window) is not asked about. */
export const ownDevice = (deps: WhoseDeps, deviceId: string): boolean =>
  personOf(deps, deviceId) === '' || deviceRow(deps.db, 'id', deviceId) === undefined;
