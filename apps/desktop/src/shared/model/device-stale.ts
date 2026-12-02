// Old phone and browser rows: the ones a reinstalled phone leaves behind (a new install makes a new device key, so the
// row of the old key stays – 2.12.2026, S9: ten rows of one phone), found the same way on the PC (pairing, one-step
// clean-up) and in Settings › Devices (the confirmation lists exactly what the PC then removes).
// Owns: what counts as "in use", an old twin of a pairing phone, and a device not seen for a long time.
// Never: touches a PC row, this installation, an employee's row for me (or mine for an employee), or a revoked row.

import type { Device } from './devices.ts';

/** A phone counts as in use for this long after its last contact (the dot in Settings › Devices). */
export const PHONE_IN_USE_MS = 5 * 60_000;
/** "Remove devices not seen for 30 days". */
export const UNSEEN_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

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

/** Phones and browsers (never PCs) with no contact for `days` days; a row without any time is left alone. */
export function unseenDevices<T extends Row>(devices: readonly T[], now: number, days = UNSEEN_DAYS): T[] {
  return devices.filter((device) => (device.kind === 'phone' || device.kind === 'browser') && live(device)
    && seenAt(device) !== undefined && now - seenAt(device)! >= days * DAY_MS);
}
