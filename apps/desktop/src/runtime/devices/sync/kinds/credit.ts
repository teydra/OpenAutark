// #504: the owner's credit-only approval of an account as a kind of the version-vector sync, between the CEO users' PCs
// only (access.ts) – one click counts on every PC, and so does removing it. Only the grant travels (a key's fingerprint,
// never a key or a PC's proof); the PC it arrives on approves its account only while its own key matches
// (accounts/credit-owner.ts follow).
// Owns: this unit. Never: approves anything by itself.

import type { RuntimeServices } from '../../../contracts.ts';
import { grantFrom, grantIds, readGrant, writeGrant } from '../../../accounts/credit-grant.ts';
import type { Kind, State } from './kind.ts';

const NAME = 'credit-grants';

export function creditKind(s: RuntimeServices): Kind {
  return {
    name: NAME,
    read: (id) => readGrant(s.db, id) as State | undefined,
    has: (id) => Boolean(readGrant(s.db, id)),
    keys: () => grantIds(s.db),
    write: (id, state) => writeGrant(s.db, id, grantFrom(state)),
    drop: (id) => {
      s.db.run('DELETE FROM account_credit_grant WHERE account_id = ?', [id]);
      s.db.run('UPDATE account_credit_owner SET proof = NULL WHERE account_id = ?', [id]);
    },
    emit: (id) => { void s.accounts.creditOwner?.follow(id); },
    listen: (changed) => s.accounts.creditOwner?.observe((id) => changed(NAME, id)) ?? (() => {}),
  };
}
