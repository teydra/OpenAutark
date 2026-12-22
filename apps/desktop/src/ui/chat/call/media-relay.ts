// The servers this window's peer connections use: the settings' STUN servers (how two devices find a direct way; none
// while settings.devices.rtc is off – then only the same network or VPN works) and the meeting server's relay, which
// carries the sound and pictures where no direct way exists. Its login is asked for when somebody is there to connect to
// and shared by every call of this window; the PC asks the meeting server (calls.relay), and a window that hosts guests
// brings the one it hands them (meeting/guest-host.ts). Without one – an older meeting server, a used-up day – calls go on
// as they did, directly.
// Owns: this window's login while it is good. Never: stores it, or holds a call back longer than RELAY_WAIT_MS.

import { mediaRelayLogin, type MediaRelay, type MediaRelayLogin } from '../../../shared/model/media-relay.ts';
import { DEFAULT_STUN } from '../../../shared/model/relay.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { settings } from '../../lib/store.ts';

/** How long the first connections of a call wait for the login. */
export const RELAY_WAIT_MS = 1_500;
/** After a refusal the PC is not asked again for this long. */
const REFUSED_MS = 5 * 60_000;

let login: { servers: MediaRelay[]; until: number; renew: number } | undefined;
let asking: Promise<boolean> | undefined;
let quietUntil = 0;

const allowed = (): boolean => settings.peek()?.devices?.rtc !== false;

/** The relay's servers while their login is good. */
export function mediaRelayServers(now = Date.now()): MediaRelay[] {
  return allowed() && login && now < login.until ? login.servers : [];
}

/** Keeps a login for this window's calls (null: forget it). */
export function keepMediaRelay(next: MediaRelayLogin | null, now = Date.now()): void {
  login = next ? { servers: next.servers, until: now + next.ttl * 1000, renew: now + next.ttl * 750 } : undefined;
}

export function iceServers(): RTCIceServer[] {
  const stun = allowed() ? settings.peek()?.devices?.stun ?? DEFAULT_STUN : [];
  return [...(stun.length ? [{ urls: [...stun] }] : []), ...mediaRelayServers()];
}

/** Has a login fetched when none is good for a while longer; true: there is one now, and there was none before. */
export function askMediaRelay(): Promise<boolean> {
  const now = Date.now();
  if (!allowed() || !can('calls.relay') || now < quietUntil || (login && now < login.renew)) return Promise.resolve(false);
  asking ??= rpc.call('calls.relay').then((answer) => {
    const next = mediaRelayLogin(answer);
    const fresh = !!next && !mediaRelayServers().length;
    if (next) keepMediaRelay(next);
    return fresh;
  }, () => { quietUntil = Date.now() + REFUSED_MS; return false; }).finally(() => { asking = undefined; });
  return asking;
}

/** Runs `go` once the login is there or RELAY_WAIT_MS passed, and once more (`late`) when it came after that. */
export async function withMediaRelay(go: (late: boolean) => void): Promise<void> {
  const asked = askMediaRelay();
  let waited = false;
  await Promise.race([asked, new Promise<void>((resolve) => setTimeout(() => { waited = true; resolve(); }, RELAY_WAIT_MS))]);
  const late = waited;
  go(false);
  if (late && await asked) go(true);
}
