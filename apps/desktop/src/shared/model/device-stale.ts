// Old phone rows: the ones a reinstalled phone leaves behind (a new install makes a new device key, so the row of the old
// key stays – 2.12.2026: ten rows of one phone), found when the phone pairs again.
// Owns: what counts as "in use" and an old twin of a pairing phone.
// Never: touches a PC row, this installation, an employee's row for me (or mine for an employee), or a revoked row.

import type { Device } from './devices.ts';

/** A phone counts as in use for this long after its last contact (the dot in Settings › Devices). */
export const PHONE_IN_USE_MS = 5 * 60_000;

type Row = Pick<Device, 'id' | 'name' | 'kind' | 'self' | 'status' | 'revokedAt' | 'lastSeenAt' | 'pairedAt' | 'personId'>;

const live = (device: Row): boolean => !device.self && !device.revokedAt && device.status !== 'revoked';
const seenAt = (device: Row): number | undefined => device.lastSeenAt ?? device.pairedAt;

/**
 * The rows a phone that pairs again would replace: other phones with the same name (its model) for the same person
 * (`personId` undefined = mine), not in use right now. `exceptId` is the pairing phone's own device id.
 */
export function oldTwins<T extends Row>(devices: readonly T[], name: string, personId: string | undefined, now: number, exceptId?: string): T[] {
  return devices.filter((device) => device.kind === 'phone' && live(device) && device.id !== exceptId && device.name === name
    && device.personId === personId && !(seenAt(device) !== undefined && now - seenAt(device)! < PHONE_IN_USE_MS));
}
