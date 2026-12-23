// The person's time zone with a PC of theirs that joins. The join writes names into the new PC's profile, the profile syncs
// as one unit and the newer change wins: a new PC on UTC made UTC the person's zone everywhere. So the accepting PC hands
// its zone over with the grant (remote/accept.ts), and the new PC takes it in place of its system's (devices/connect.ts
// joinedCompany) before its first sync.
// Owns: which zone is handed over and when it is taken. Never: a zone the person picked on the new PC is replaced.

import { validTimezone } from '../settings/validate.ts';

/** UTC under every name a system gives it; Node says '+00:00' for TZ=GMT. */
const UTC = /^(?:(?:etc\/)?(?:utc|uct|gmt(?:[+-]?0)?|greenwich|universal|zulu)|[+-]00:?00)$/i;

/** The zone a PC hands over: its person's – but not a UTC that is only its system's, as on a server nobody set. */
export function zoneToHand(zone: string | undefined, system: string): string | undefined {
  return zone && !(zone === system && UTC.test(zone)) ? zone : undefined;
}

/** The handed zone when it is taken here: a real one, while this PC still has its system's. */
export function zoneToTake(handed: unknown, zone: string | undefined, system: string): string | undefined {
  return typeof handed === 'string' && handed !== zone && zone === system && validTimezone(handed) ? handed : undefined;
}