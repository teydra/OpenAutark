// The meeting server (settings.devices.relay; services/remote-relay, also bundled as app/meet.mjs):
// devices in different networks find each other there by a code (Company ID, My ID) or a key, exchange their
// addresses and then talk directly; a tunnel through it carries the (end-to-end encrypted) link
// only when no direct path answers.
// F29 (16.11.2026): the state also counts each phone's bytes direct and through the server (PhoneLink).
// Owns: the address rule of settings.devices.relay, the state Settings › Devices shows and the
// remote.relay method / relay.updated event (augmenting Methods / EventMap).
// Never: carries keys, tickets or anything the server could use to read traffic.

import { isHomeHost } from '../home-address.js';

/** The meeting server every install uses unless settings.devices.relay names another ("" = off): Autark's own, mounted
 * on the TeleCoding relay host under /autark (B-072, 04.11.2026; one Render process, behind Cloudflare). */
export const DEFAULT_RELAY = 'wss://telecoding-relay.onrender.com/autark';

/**
 * 30.11.2026 (identity-sync P1): the type of the meeting server's text beat – it comes with every 30 s ping, and every client
 * (PC, wake helper, phone apps) echoes `{ t: RELAY_BEAT }`: inbound data that keeps a free host awake. A server from before
 * sends none, and nothing is sent unasked.
 */
export const RELAY_BEAT = 'beat';
/** A meeting-server connection without any frame or ping this long is ended (the server pings and beats every 30 s). */
export const RELAY_WATCHDOG_MS = 60_000;

                                                   // set by the build (scripts/build.mjs; the website's guest page)
/**
 * What a hello to the meeting server says of the app, spread into it: its version number, so the server can count which
 * versions still use it. Nothing where there is none (a run from source) or in a form the server does not count.
 */
export function helloApp(version = typeof "0.3.77-beta.7" === 'string' ? "0.3.77-beta.7" : undefined)                   {
  return version && /^\d{1,2}\.\d{1,3}\.\d{1,4}(-beta\.\d{1,3})?$/.test(version) ? { app: version } : {};
}

/** What Settings › Devices shows about the meeting server (remote.relay; `relay.updated` carries changes). */
                             
                                                                                                     
                                                       
                                                                          
               
                                                                         
                 
                                                                                         
                      
                                                                                                                          
                                                                                                                          
                                       
                         
                                                                                       
                    
                                                                                            
                       
                                                                                                              
                                                                                                           
                                           
 

/**
 * One phone's way to this PC (F29 stage 1): the bytes its channels carried straight to this PC (`direct`) and through
 * the meeting server (`relay`, sealed end to end) since `since` (ms: midnight, or this PC's start today), and the way its
 * channel runs now (absent: not connected). 02.12.2026: a phone has only these two ways (no WebRTC on phones);
 * `overShare` – its tunnel bytes today passed its share of the server's daily budget (rendezvous/phone-traffic.ts).
 */
                            
                   
               
                           
                 
                
                
                   
 

/** The person's words for a used-up daily limit: the reason and when it is normal again (`clock`: local "01:00"). */
export function relayLimitText(until        , clock                        )         {
  return `the meeting server’s daily limit is used up · normal again by ${clock(until)} at the latest`;
}

/** F25 (Konrad 16.11.2026): the STUN server a new install offers for the WebRTC way between PCs (settings.devices.stun) –
 * Cloudflare, and Google beside it (29.12.2026): where one does not answer, a device still learns its outside address. */
export const DEFAULT_STUN = ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'];

const LOOPBACK_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;
const ADDRESS = /^(wss?):\/\/(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?(\/[A-Za-z0-9._~\/-]*)?$/;

/**
 * A server address as stored: `wss://host[:port][/path]`, or `ws://` only for this PC or a private
 * network. Returns the normalised URL or undefined.
 */
export function relayAddress(value        )                     {
  const match = ADDRESS.exec(value.trim());
  if (!match || value.trim().length > 300) return undefined;
  const [, scheme, rawHost, port, rawPath] = match;
  const host = rawHost.toLowerCase();
  if (!host.startsWith('[') && host.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return undefined;
  if (port && (Number(port) < 1 || Number(port) > 65535)) return undefined;
  if (scheme === 'ws' && !isHomeHost(host) && !LOOPBACK_HOST.test(host)) return undefined;
  const defaultPort = scheme === 'wss' ? '443' : '80';
  const path = rawPath && rawPath !== '/' ? rawPath.replace(/\/+$/, '') : '';
  return `${scheme}://${host}${port && port !== defaultPort ? `:${port}` : ''}${path}`;
}

/**
 * 2.1.87: the meeting server of one headless start (`--relay`, else AUTARK_RELAY; a cloud PC's bundle sets it), never
 * saved: undefined = settings.devices.relay, '' = off ("off"), null = not an address.
 */
export function relayOverride(flag                    , env                    )                            {
  const value = (flag ?? env ?? '').trim();
  if (!value) return undefined;
  if (value === 'off') return '';
  return relayAddress(value) ?? null;
}

                                    
                     
                                                                                 
                                                         
   
 

                                   
                      
                                                                                                                              
                                
   
 
