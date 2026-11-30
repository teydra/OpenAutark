// Test helper: a phone or browser the way the runtime now holds it – an accepted device row with a device token (the one
// pairing flow, remote/accept.ts, ends in the same two things; there is no pairing link or code served by the PC any more).
// Owns: pairDevice only. Never: a pairing flow.

import { newId } from '../../../src/shared/ids.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { sha256 } from '../../../src/runtime/devices/keys.ts';
import type { PwaService } from '../../../src/runtime/pwa/service.ts';

/** A device row of that kind and its full-access device token. */
export function pairDevice(pwa: Pick<PwaService, 'tokens'>, db: Db, name: string, kind: 'phone' | 'browser' = 'phone', now = 1_000): { token: string; deviceId: string } {
  const deviceId = newId('dev', now);
  const token = pwa.tokens.issueDevice(deviceId, name);
  new DevicesRepo(db).upsert({
    id: deviceId, name, kind, role: 'client', fingerprint: sha256(deviceId).toString('hex'), addresses: [], caps: {},
    status: 'online', self: false, pairedAt: now, lastSeenAt: now,
  });
  return { token, deviceId };
}
