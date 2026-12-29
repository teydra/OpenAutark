// How a meeting's window hears its browser guests (29.12.2026): the runtime listens for a guest link on the lines it already has at
// the public relays, the window makes the connections and lets people in.
//   guests.listen {door, root, place}      // when the link is made, and again every GUEST_DOOR_AGAIN while it is valid
//   event guests.offer {door, id, f, sdp}  // a guest wants to connect; guests.answer {door, id, sdp}, without sdp: refused
//   guests.met {door, id}                  // the guest proved the link: {open: false} means too late, close the connection
//   guests.close {door}
// Owns: these methods' and the event's shape. Never: the link's text or its secret; only what is made of them to be found comes here.

/** A door closes by itself this long after its window last asked for it: the window was closed or loaded again. */
export const GUEST_DOOR_FOR = 180_000;
export const GUEST_DOOR_AGAIN = 30_000;

/** `f`: the number of the guest's page, the same in all its tries; `id`: this one try. */
export interface GuestOffer { door: string; id: string; f: string; sdp: string }

declare module '../api/methods.ts' {
  interface Methods {
    /** `root` (32 bytes) and `place` (8 bytes) in base64url. `on` false: this PC keeps to itself, no guest can find it. */
    'guests.listen': { params: { door: string; root: string; place: string }; result: { on: boolean } };
    'guests.answer': { params: { door: string; id: string; sdp?: string }; result: { ok: true } };
    'guests.met': { params: { door: string; id: string }; result: { open: boolean } };
    'guests.close': { params: { door: string }; result: { ok: true } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** A guest of this window's link wants to connect (topic 'system'; only the window or phone that opened the door hears it). */
    'guests.offer': GuestOffer;
  }
}
