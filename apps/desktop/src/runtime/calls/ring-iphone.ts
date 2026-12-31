// A ring on a locked iPhone. An iPhone takes part in the same choice of devices as every phone (calls/ring.ts), and only
// where it is to ring with sound: Apple's call screen always rings aloud. The push goes out also when the phone looks
// connected – iOS freezes the app while its connection still seems open; the app sorts out doubles. The meeting server
// sends it (RuntimeServices.appleRing) and is told the token and Apple's endpoint, nothing about the call: the woken app
// asks this PC itself (calls.live). The ring on the other devices never waits for this and never fails with it.
// Owns: which iPhones a ring pushes, and dropping a token Apple calls dead. Never: hands anything of the call to the
// server, or logs a token.

import type { RuntimeServices } from '../contracts.ts';
import type { RingEnv } from '../contracts/phone-ring.ts';
import { ringPhones, ringTokenOf, setRingToken } from '../pwa/ring-tokens.ts';
import type { RingAlert } from '../../shared/model/call-live.ts';
import { quiet } from './call-row.ts';

async function push(s: RuntimeServices, key: string, token: string, env: RingEnv): Promise<void> {
  try {
    const outcome = await s.appleRing?.(token, env);
    // only the token that was pushed: the phone may have said a new one meanwhile
    if (outcome === 'gone' && ringTokenOf(s, key)?.token === token) setRingToken(s, key, undefined);
    if (outcome && outcome !== 'ok') s.log.debug('iPhone not rung', { outcome });
  } catch (error) {
    s.log.debug('iPhone not rung', { error: String(error) });
  }
}

/** Pushes the iPhones this ring is for, without waiting. `chosen` the devices it names (none: every phone, when `everyPhone`). Returns their device ids. */
export function ringIPhones(s: RuntimeServices, ring: { user?: number; chosen?: ReadonlyArray<{ device: string }>; everyPhone?: boolean; loudness: (phone: { deviceId: string }) => RingAlert | undefined }): string[] {
  const phones = quiet(() => ringPhones(s, ring.user), [])
    .filter((phone) => (ring.chosen ? ring.chosen.some((one) => one.device === phone.deviceId) : Boolean(ring.everyPhone)))
    .filter((phone) => ring.loudness(phone) === 'sound');
  for (const { key, token, env } of phones) void push(s, key, token, env);
  return phones.map((phone) => phone.deviceId);
}
