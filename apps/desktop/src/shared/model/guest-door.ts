// How a meeting's window hears its browser guests (29.12.2026): the runtime listens for a guest link on the lines it already has at
// the public relays, the window makes the connections and lets people in.
// The link itself is the runtime's (runtime/devices/guest-links.ts): one per meeting, valid until the person ends it. `door` is the
// meeting's chat.
//   guests.links {}                        // the meetings whose link this PC answers
//   guests.listen {door, box, inCall, asking}  // again every GUEST_DOOR_AGAIN, and at once when somebody asks or was answered
//   event guests.offer {door, look}        // listen again now: somebody else has the door, or the link ended
//   event guests.offer {door, id, f, sdp}  // a guest wants to connect; guests.answer {door, id, sdp}, without sdp: refused
//                                          // `pass`: the direct way was blocked, this one goes through a PC of the company
//   guests.met {door, id}                  // the guest proved the link: this try is over, and it went well
//   guests.left {door, id}                 // the connection of a guest who was met is gone
//   guests.close {door, end}               // `end`: the link lets nobody in any more
// Owns: these methods' and the event's shape. Never: the link's key; no window gets it.

import type { Pass } from '../link/find/messages.ts';

/** A door closes by itself this long after its holder last asked for it: the window was closed or loaded again. */
export const GUEST_DOOR_FOR = 180_000;
export const GUEST_DOOR_AGAIN = 30_000;

/** `f`: the number of the guest's page, the same in all its tries; `id`: this one try; `pass`: the window's login at a PC that passes on. */
export interface GuestOffer { door: string; id: string; f: string; sdp: string; pass?: Pass }
export interface GuestLook { door: string; look: true }
/**
 * `on` false: this PC keeps to itself, no guest can find it. `holds` false: another window or phone hears the guests and is nearer to
 * the call. `link` stands behind LINK_START; `pub` and `boxSig` show a guest that the window speaks for it. `ended`: no link here.
 */
export type GuestLinkState = { on: boolean; holds: boolean; link: string; pub: string; boxSig: string; ended?: undefined } | { ended: true };

declare module '../api/methods.ts' {
  interface Methods {
    'guests.links': { params: Record<string, never>; result: { doors: string[] } };
    /** `box`: the window's key for this link, base64url. `asking`: who waits to be let in. `make`: makes the link if there is none. */
    'guests.listen': { params: { door: string; box: string; inCall?: boolean; asking?: string[]; make?: boolean }; result: GuestLinkState };
    'guests.answer': { params: { door: string; id: string; sdp?: string }; result: { ok: true } };
    'guests.met': { params: { door: string; id: string }; result: { ok: true } };
    'guests.left': { params: { door: string; id: string }; result: { ok: true } };
    'guests.close': { params: { door: string; end?: boolean }; result: { ok: true } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** A guest wants to connect (topic 'system'; only the window or phone that holds the door hears it). */
    'guests.offer': GuestOffer | GuestLook;
  }
}
