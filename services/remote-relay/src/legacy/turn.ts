// Autark meeting server: access to a media relay (TURN) for calls whose people find no direct path to each other. This server
// never carries sound or video itself; it only asks for a login that ends by itself after TTL_SECONDS and passes it on. Two
// kinds, set by the environment (README.md): a hosted relay (Cloudflare Realtime TURN: TURN_KEY_ID and TURN_KEY_API_TOKEN) or
// one of your own (coturn with `use-auth-secret`: TURN_URLS and TURN_SECRET). The key stays here; a device gets logins only.
// What goes through the relay is still encrypted between the people in the call (DTLS-SRTP); it sees addresses and amounts.
// Owns: which relay there is and a fresh login for it. Never: who may have one (relay.ts), sockets, logging a key or a login.

import { createHmac, randomBytes } from 'node:crypto';

/** One entry of RTCPeerConnection's `iceServers`. */
export interface TurnServer { urls: string[]; username: string; credential: string }
/** Asks for one fresh login; throws when the relay's provider does not answer. */
export type TurnIssuer = () => Promise<TurnServer[]>;

/** How long a login works. A call that needs the relay for longer connects again with the next login. */
export const TTL_SECONDS = 4 * 60 * 60;
const ASK_TIMEOUT_MS = 5_000;
const CLOUDFLARE = 'https://rtc.live.cloudflare.com/v1/turn/keys';
const TURN_URL = /^turns?:[a-z0-9.\-[\]:]{1,200}(\?transport=(udp|tcp))?$/i;
/**
 * Every address costs each person one more allocation and candidate, so two of the provider's list: the fast way, and
 * the one that passes nearly every firewall.
 */
const WANTED = [/^turn:[^?]*:3478\?transport=udp$/, /^turns:[^?]*:443\?transport=tcp$/];

/** Cloudflare Realtime TURN: one login per call of its credentials API. */
export function hostedTurn(keyId: string, token: string, ask: typeof fetch = fetch): TurnIssuer {
  return async () => {
    const response = await ask(`${CLOUDFLARE}/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: TTL_SECONDS }),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`the relay's provider answered ${response.status}`);
    const answer = await response.json() as { iceServers?: unknown } | null;
    const servers = (Array.isArray(answer?.iceServers) ? answer.iceServers : []).flatMap((entry: Partial<TurnServer> | null) => {
      if (typeof entry?.username !== 'string' || typeof entry.credential !== 'string') return [];
      const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls]).filter((url): url is string => typeof url === 'string' && TURN_URL.test(url));
      const wanted = urls.filter((url) => WANTED.some((form) => form.test(url)));
      return urls.length ? [{ urls: wanted.length ? wanted : urls.slice(0, 2), username: entry.username, credential: entry.credential }] : [];
    });
    if (!servers.length) throw new Error("the relay's provider named no relay");
    return servers;
  };
}

/** A relay of one's own that shares a secret with this server: the name is the login's end, the password the secret's signature over it. */
export function ownTurn(urls: string[], secret: string, now: () => number = Date.now): TurnIssuer {
  return async () => {
    const username = `${Math.floor(now() / 1000) + TTL_SECONDS}:${randomBytes(6).toString('hex')}`;
    return [{ urls, username, credential: createHmac('sha1', secret).update(username).digest('base64') }];
  };
}

/** The relay the environment names, or none: calls then go directly or not at all. */
export function turnFromEnv(env: Record<string, string | undefined>): TurnIssuer | undefined {
  if ((env.RELAY_TURN ?? '').trim().toLowerCase() === 'off') return undefined;
  const urls = (env.TURN_URLS ?? '').split(',').map((url) => url.trim()).filter((url) => TURN_URL.test(url)).slice(0, 4);
  if (urls.length && env.TURN_SECRET) return ownTurn(urls, env.TURN_SECRET);
  if (env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) return hostedTurn(env.TURN_KEY_ID, env.TURN_KEY_API_TOKEN);
  return undefined;
}
