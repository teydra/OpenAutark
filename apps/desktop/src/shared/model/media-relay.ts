// Only a PC linked to the company can provide media relay logins. A missing pcRelay marker means an older
// answer that could include a hosted relay; do not use it even if the URLs and lifetime look valid.
// The marker distinguishes protocol versions, not identities: the login must arrive over an authenticated link.
// What runs through a relay stays encrypted between the two devices: it sees their addresses and how much, never what.
// Owns: that shape, its checks and the method calls.pcRelay (augmenting Methods). Never: asks for a login or connects.

/** One entry of RTCConfiguration.iceServers. */
export interface MediaRelay { urls: string[]; username: string; credential: string }
export interface MediaRelayLogin { servers: MediaRelay[]; /** Seconds from now that it is good for. */ ttl: number }

/** A window's login at a company PC, with separate logins for guests it let in. */
export interface MediaRelayAnswer extends MediaRelayLogin { pcRelay: true; guests?: Record<string, MediaRelay[]> }

/** The same, read: the logins at a PC of the company of the window that hosts guests and of each guest. */
export interface GuestRelays { own: MediaRelayLogin; guests: ReadonlyMap<string, MediaRelay[]> }

const TURN_URL = /^turns?:(?:\[[0-9a-f:]{2,45}\]|[a-z0-9][a-z0-9.-]{0,252})(?::\d{1,5})?(?:\?transport=(?:udp|tcp))?$/i;
const MAX_SERVERS = 4;
const MAX_URLS = 4;
const MAX_WORD = 512;
const MIN_TTL = 60;
const MAX_TTL = 48 * 60 * 60;

const word = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_WORD;

/** The usable servers of a login from outside ([]: none). */
export function mediaRelays(value: unknown): MediaRelay[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_SERVERS).flatMap((entry: Partial<Record<keyof MediaRelay, unknown>> | null) => {
    const urls = Array.isArray(entry?.urls) ? entry.urls.filter((url): url is string => typeof url === 'string' && TURN_URL.test(url)).slice(0, MAX_URLS) : [];
    return urls.length && word(entry?.username) && word(entry.credential) ? [{ urls, username: entry.username, credential: entry.credential }] : [];
  });
}

/** The company PC's answer as a login (undefined: nothing usable in it). */
export function mediaRelayLogin(answer: { pcRelay?: unknown; servers?: unknown; ttl?: unknown }): MediaRelayLogin | undefined {
  if (answer.pcRelay !== true) return undefined;
  const servers = mediaRelays(answer.servers);
  const ttl = Number(answer.ttl);
  return servers.length && ttl >= MIN_TTL ? { servers, ttl: Math.min(ttl, MAX_TTL) } : undefined;
}

declare module '../api/methods.ts' {
  interface Methods {
    /** The logins at the relay of the call this window is in, for its sound and pictures (an error: there is none now). `guests`: the guests it let in. */
    'calls.pcRelay': { params: { guests?: string[] }; result: MediaRelayAnswer };
  }
}
