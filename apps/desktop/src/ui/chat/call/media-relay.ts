// The servers this window's peer connections use: the settings' STUN servers (how two devices find a direct way; none
// while settings.devices.rtc is off – then only the same network or VPN works) and the relay, which carries the sound and
// pictures where no direct way exists: a PC of the company (calls.pcRelay). Its login belongs to
// the call this window is in, so it is asked for whenever a connection begins or breaks – then the relay may be another PC
// by now. A window that hosts guests asks for theirs with its own (meeting/guest-host.ts). Without a relay calls go on as
// they did, directly. Use a distinct RPC name: asking an older runtime for calls.relay would request a hosted
// login on our behalf even if this window then ignored the answer.
// Owns: this window's login while it is good. Never: stores it, or holds a call back longer than RELAY_WAIT_MS.

import { mediaRelayLogin, mediaRelays, type GuestRelays, type MediaRelay, type MediaRelayLogin } from '../../../shared/model/media-relay.ts';
import { DEFAULT_STUN } from '../../../shared/model/relay.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { settings } from '../../lib/store.ts';

/** How long the first connections of a call wait for the login. */
export const RELAY_WAIT_MS = 1_500;
/** After a refusal the PC is not asked again for this long. */
const REFUSED_MS = 15_000;

let login: { servers: MediaRelay[]; until: number } | undefined;
let asking: Promise<boolean> | undefined;
let quietUntil = 0;

const allowed = (): boolean => settings.peek()?.devices?.rtc !== false;

/** The relay's servers while their login is good. */
export function mediaRelayServers(now = Date.now()): MediaRelay[] {
  return allowed() && login && now < login.until ? login.servers : [];
}

/** Keeps a login for this window's calls (null: forget it). */
export function keepMediaRelay(next: MediaRelayLogin | null, now = Date.now()): void {
  login = next ? { servers: next.servers, until: now + next.ttl * 1000 } : undefined;
}

/** The public STUN servers alone, as the settings have them: all a call with a friend uses. */
export function stunServers(): RTCIceServer[] {
  const stun = allowed() ? settings.peek()?.devices?.stun ?? DEFAULT_STUN : [];
  return stun.length ? [{ urls: [...stun] }] : [];
}

export function iceServers(): RTCIceServer[] {
  return [...stunServers(), ...mediaRelayServers()];
}

/** Asks for the login of the call this window is in; true: there is another one now than before. */
export function askMediaRelay(): Promise<boolean> {
  if (!allowed() || !can('calls.pcRelay') || Date.now() < quietUntil) return Promise.resolve(false);
  asking ??= rpc.call('calls.pcRelay', {}).then((answer) => {
    const next = mediaRelayLogin(answer);
    const fresh = !!next && JSON.stringify(next.servers) !== JSON.stringify(mediaRelayServers());
    keepMediaRelay(next ?? null);
    return fresh;
  }, () => { quietUntil = Date.now() + REFUSED_MS; keepMediaRelay(null); return false; }).finally(() => { asking = undefined; });
  return asking;
}

/** The logins of the guests this window let in, each their own, with this window's; undefined: no PC of the company relays now. */
export async function guestRelays(guests: readonly string[]): Promise<GuestRelays | undefined> {
  if (!allowed() || !can('calls.pcRelay')) return undefined;
  const answer = await rpc.call('calls.pcRelay', { guests: [...guests] }).catch(() => undefined);
  const own = answer && mediaRelayLogin(answer);
  return own && answer.guests ? { own, guests: new Map(Object.entries(answer.guests).map(([id, servers]) => [id, mediaRelays(servers)])) } : undefined;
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
