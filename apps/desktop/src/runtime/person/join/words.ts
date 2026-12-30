// The words between a new device and one that is already in (My ID, joining). All of them are JSON inside a sealed talk
// (sealed.ts); byte by byte they stand in the description the phones are built from.
//   new -> old  first   { v: 1, kind, ask }              the request (shared/link/digit-proof.ts)
//                       { v: 1, kind, again: { key, sig } }   it was let in already: the list, please (list-ask.ts)
//   old -> new  here    { t: 'here' }                     only after a scan, at once: this device holds the request; now the digits show
//   old -> new  answer  { t: 'answer', answer }           the person typed two digits here
//   old -> new  declined { t: 'declined' }                the person said no here; the end comes right after it
//   new -> old  end     { t: 'end', end }                 they were right; from here on both use the keys of the proof
//   new -> old  gone    { t: 'gone', key }                to every other device that answered: was this one removed?
//   old -> new  gone    { t: 'gone', list }               what proves it (told.ts), or nothing
//   new -> old  join    { t: 'join', sig, card }          the new key's word that it comes in through this device
//   old -> new  list    { t: 'list', list, card }         it is in
// After `again`:
//   old -> new  list, or { t: 'notice', notice } when the key was removed, or { t: 'unknown' }: it stands nowhere in the list here
//   new -> old  way     { t: 'way', way }                 after `unknown`: the steps down to its own key; then list, notice or unknown
// Owns: the names, times and end codes both sides share. Never: a decision.

import type { MyDeviceKind } from '../../../shared/model/my-id.ts';

export const VERSION = 1;
/** How long a request stands, on both sides. */
export const OPEN_MS = 5 * 60_000;
/** How long a scanned device has to say that it holds the request. Until then no digits show. */
export const HERE_MS = 30_000;
/** How long either side waits for all the others it asked, before it goes on without them. */
export const OTHERS_MS = 5_000;
/** How old the last whole search of a new device may be while its digits stand (search.ts), and how long an older device waits with
 *  digits after it came to the server (reach.ts). One number for both: whoever may enter digits was there for a whole search. */
export const FRESH_MS = 15_000;
/** From a right proof to the new key's word, and from there to the list. */
export const JOIN_MS = 30_000;

/** Why one side ended it. The other side shows none of these as they are, and it is never told which part of a proof was wrong. */
export const CODES = {
  /** This device has the same request by the other way (server, own network). */
  taken: 'taken',
  /** No place is free. */
  full: 'full',
  /** The server's: one place is free, and a request from the same address has the other one. The asked device hears nothing of it. */
  sameAddress: 'same_address',
  /** The server's: this address asked too often, or this connection has too many requests open. The asked device hears nothing either. */
  blocked: 'blocked',
  rateLimited: 'rate_limited',
  /** The person said no on that device. Only its sealed word `declined` says so; this code by itself counts like `unavailable`. */
  declined: 'declined',
  /** Wrong digits, or too late with an answer. */
  noMatch: 'no_match',
  /** It is over because it worked. */
  done: 'done',
  /** The new device ended it: the person did, or it is over without a result. */
  cancelled: 'cancelled',
  /** The first word says a version this app does not know. */
  oldApp: 'old_app',
  /** Discovery reached an older device but could not introduce us. */
  updateRequired: 'update_required',
  /** The My ID takes no more devices. */
  finished: 'finished',
  timeout: 'timeout',
  unavailable: 'unavailable',
} as const;

/** The server refused the request and the device it was for goes on taking digits for others: these two would be tried against theirs alone. */
export const UNHEARD: ReadonlySet<unknown> = new Set([CODES.sameAddress, CODES.blocked, CODES.rateLimited, CODES.updateRequired]);

export const isKind = (value: unknown): value is MyDeviceKind => value === 'pc' || value === 'phone';

/** What the new key signs to get the list once more: `e` is new for every request, so the text counts for one of them. */
export const againText = (root: string, to: string, key: string, e: string): string => `wf-my-id-list-v1|${root}|${to}|${key}|${e}`;

/** The longest way there can be: 32 steps. */
export const WAY = 20_000;
