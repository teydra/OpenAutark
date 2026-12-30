// The relay for a call's sound and pictures (TURN), where two devices have no direct way to each other: a PC of the company
// (runtime/calls/relay), else one the meeting server names (services/remote-relay/src/turn.ts). Here is its login – never
// stored – and the check every reader does first, because it comes from another machine (the company's PC, the meeting
// server; for a guest, the meeting's host). The meeting server's answer is read for the hosts it can really hand out logins
// for: its own, its hosted provider's, and those this app's own STUN list names (a relay of one's own answers STUN too).
// What runs through a relay stays encrypted between the two devices: it sees their addresses and how much, never what.
// Owns: that shape, its checks and the method calls.relay (augmenting Methods). Never: asks for a login or connects.

/** One entry of RTCConfiguration.iceServers. */
                                                                                    
                                                                                                                    

/** A window's logins for the call it is in. `guests`: one for each guest it let in, by their id; missing where they get theirs from the meeting server. */
                                                                                                   

/** The same, read: the logins at a PC of the company of the window that hosts guests and of each guest. */
                                                                                                

const TURN_URL = /^turns?:(?:\[[0-9a-f:]{2,45}\]|[a-z0-9][a-z0-9.-]{0,252})(?::\d{1,5})?(?:\?transport=(?:udp|tcp))?$/i;
const MAX_SERVERS = 4;
const MAX_URLS = 4;
const MAX_WORD = 512;
const MIN_TTL = 60;
const MAX_TTL = 48 * 60 * 60;

const word = (value         )                  => typeof value === 'string' && value.length > 0 && value.length <= MAX_WORD;

/** The usable servers of a login from outside ([]: none). */
export function mediaRelays(value         )               {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_SERVERS).flatMap((entry                                                   ) => {
    const urls = Array.isArray(entry?.urls) ? entry.urls.filter((url)                => typeof url === 'string' && TURN_URL.test(url)).slice(0, MAX_URLS) : [];
    return urls.length && word(entry?.username) && word(entry.credential) ? [{ urls, username: entry.username, credential: entry.credential }] : [];
  });
}

/** The server's answer as a login (undefined: nothing usable in it). */
export function mediaRelayLogin(answer                                      )                              {
  const servers = mediaRelays(answer.servers);
  const ttl = Number(answer.ttl);
  return servers.length && ttl >= MIN_TTL ? { servers, ttl: Math.min(ttl, MAX_TTL) } : undefined;
}

/** The hosted relay a meeting server gives logins for (services/remote-relay/src/turn.ts, hostedTurn). */
const HOSTED = 'turn.cloudflare.com';

                                                                // the shared layer has no DOM types

/** The host in the address of a relay, a STUN server or the meeting server, written one way ('': none). */
function hostOf(address        )         {
  try { return new URL(address.replace(/^[a-z]+:(?:\/\/)?/i, 'http://')).hostname; } catch { return ''; }
}

/** The meeting server's answer as a login: `server` is its address as this app has it, `stun` this app's STUN servers. */
export function serverRelayLogin(answer                                      , server        , stun                    = [])                              {
  const hosts = new Set([HOSTED, ...[server, ...stun].map(hostOf).filter(Boolean)]);
  const servers = mediaRelays(answer.servers).map((entry) => ({ ...entry, urls: entry.urls.filter((url) => hosts.has(hostOf(url))) }));
  return mediaRelayLogin({ servers, ttl: answer.ttl });
}

                                    
                     
                                                                                                                                                           
                                                                               
   
 
