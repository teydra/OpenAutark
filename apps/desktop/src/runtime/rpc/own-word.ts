// Whose word counts here as this PC's person's own when it proves that a device is theirs (remote/profile-pc.ts proven: their
// Accept, and "It is mine" about a PC). The scope alone does not say it: a phone has scope 'device' as soon as the devices
// list has it as this person's (devices/phones/scope.ts), and another CEO's device can write that. So it takes the person at
// this PC, or a phone this PC has proven itself – else one device that was only listed could prove the next.
// Owns: that one answer. Never: decides what else a phone may do.

import { DevicesRepo } from '../devices/repo.ts';
import { proven } from '../remote/profile-pc.ts';
import { isPersonScope } from '../security/rpc-guard.ts';
import type { HandlerContext } from './table.ts';

export function ownWord({ scope, services }: Pick<HandlerContext, 'scope' | 'services'>): boolean {
  if (scope.kind !== 'device') return scope.kind === 'owner' && isPersonScope(scope);
  const phone = new DevicesRepo(services.db).get(scope.deviceId);
  // a phone's row of an old version may have no key: then only the rule for the only CEO can say yes; a browser's never
  if (!phone || (!phone.publicKey && phone.kind !== 'phone')) return false;
  return proven({ db: services.db, numbers: services.numbers }, 'phone', phone.publicKey ?? '');
}
