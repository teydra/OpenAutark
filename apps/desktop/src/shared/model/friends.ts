// Friends (29.12.2026): people outside every company of this device, added by My ID. The PC (runtime/person/friends) and the Android
// app (person/friends) answer with these same shapes, so there is one screen for both (ui/shell/friends).
// - A friend belongs to the person's My ID, never to a company: no row, no right and no device of theirs stands in one.
// - What friends' devices exchange are single messages (FriendSaid) and nothing else; there is no connection that could carry a call
//   of a function.
// - What a friend writes are words from outside. No agent gets them.
// Owns: the shapes and limits of the screen and of the messages. Never: what a message may do (runtime/person/friends).

import type { Entries } from '../person/index.ts';
import type { FriendNote } from '../link/find/messages.ts';

/** So long a text may be, in characters. */
export const FRIEND_TEXT_MAX = 4_000;
export const MAX_FRIENDS = 200;
/** So long it rings, and so long a ring or a call's offer may be under way before it is dropped. */
export const FRIEND_RING_MS = 30_000;

// ---------------------------------------------------------------- what the screen gets

export interface Friend {
  /** The root key of their My ID. */
  id: string;
  name: string;
  /** The newest line, for the list. */
  last?: { at: number; text: string; mine?: true };
  /** Lines of theirs that nobody has seen on this device yet. */
  unread?: number;
}

export interface FriendLine {
  id: string;
  at: number;
  text: string;
  mine?: true;
  /** One of mine that a device of theirs has; until then it shows a clock. */
  got?: true;
}

export type FriendStop =
  | 'silent' // nothing answered: "Nothing answered. Ask them to open Autark and check the number."
  | 'late' // the five minutes are over
  | 'wrong' // three times the wrong digits
  | 'declined'
  | 'busy' // somebody else is being added there
  | 'own' // that is this person's own My ID
  | 'ended';

/** This device asks: it shows `digits`, the friend types them. After `stop` it stays until the screen takes it away. */
export interface FriendAdding {
  digits?: string;
  /** A scanned code: no digits. */
  scanned?: true;
  until: number;
  stop?: FriendStop;
}

/** Somebody asks here: the four digits are typed here. `left`: tries that are left, once one was wrong. */
export interface FriendAsking {
  until: number;
  left?: number;
  /** They opened a copied link: yes or no in place of digits, answered with friendTap. */
  tap?: { id: string; name?: string };
}

export interface Friends {
  /** 'no': this device is in no My ID, or its list is not here yet; then there is nobody and nothing can be added. */
  is: 'in' | 'no';
  /** The own nine digits, to tell somebody. */
  number?: string;
  friends: Friend[];
  adding?: FriendAdding;
  asking?: FriendAsking;
  /** The one added last, until the screen has shown it. */
  added?: { id: string; name: string };
}

export type FriendEntered = { ok: true; name: string } | { no: 'wrong'; left: number } | { no: 'late' | 'ended' };
export interface FriendCode { url: string; qrDataUrl: string; until: number }
/** Oldest first. `more`: older ones are there; asked for with `before` = the id of the first one here. */
export interface FriendChat { lines: FriendLine[]; more?: true }

/**
 * The calls of the screen, each under `myId.` on a PC and through the page's My ID port in the Android app:
 *   friends {} → Friends                      friendAdd {number} | {url} → Friends      friendStop {} → Friends
 *   friendEnter {digits} → FriendEntered      friendNo {} → Friends                     friendTap {id, yes} → Friends
 *   friendCode {} → FriendCode                friendCodeOff {} → {}
 *   friendChat {id, before?} → FriendChat     friendSend {id, line, text} → FriendLine  friendRead {id} → {}
 *   friendRemove {id} → Friends               friendCall {id, call, do, sdp?, why?, to?} → {}
 * `line` and `call` are ids the screen makes (crypto.randomUUID), so a call made twice does nothing twice.
 * The events: `myId.friends` with Friends whenever they changed, `myId.friendLine` {id} when lines of that chat changed,
 * `myId.friendCall` with FriendCalled.
 */
export const FRIEND_CALLS = [
  'friends', 'friendAdd', 'friendStop', 'friendEnter', 'friendNo', 'friendTap', 'friendCode', 'friendCodeOff',
  'friendChat', 'friendSend', 'friendRead', 'friendRemove', 'friendCall',
] as const;
export type FriendCallName = (typeof FRIEND_CALLS)[number];

/** A step of a call that came from a friend's device. `device`: that device's key; an answer goes to it alone (`to`). */
export interface FriendCalled { id: string; name: string; device: string; call: string; do: FriendCallStep; sdp?: string; why?: FriendCallEnd }

// ---------------------------------------------------------------- what devices say to each other

/** ring: to every device of theirs. take: this device picked up. offer/answer: the sound, to that one device. end: over. */
export type FriendCallStep = 'ring' | 'take' | 'offer' | 'answer' | 'end';
export type FriendCallEnd = 'hung' | 'declined' | 'taken' | 'busy' | 'blocked';

/** A friend as the person's own devices pass it on. The higher `n` holds; at the same `n` a removal does. */
export interface FriendRow {
  id: string;
  n: number;
  name: string;
  at: number;
  gone?: true;
  /** The note one of their devices signed for this person, and the one a device of this person signed for them. `theirs` is missing
   * until it came back to the one who typed the digits; joining two rows of the same `n` keeps whichever note is there. */
  theirs?: FriendNote;
  mine?: FriendNote;
  /** Their My ID list as far as it is known here: from it come their devices' keys. */
  list: Entries;
}

export type FriendBody =
  | { w: 'line'; text: string } // a friend wrote it
  | { w: 'list'; list: Entries } // the friend's list, right after the adding and whenever it changed
  | { w: 'call'; call: string; do: FriendCallStep; sdp?: string; why?: FriendCallEnd }
  // from another device of the same person only:
  | { w: 'row'; row: FriendRow }
  | { w: 'copy'; friend: string; text: string }; // a line of this person, written on that device

/** One message, delivered at least once and in order per device. `id` is the line's id for 'line' and 'copy' ([A-Za-z0-9_-], up to 64).
 * For the others the sender makes it, any text up to 200 characters: the reader looks at its length and nothing else. */
export interface FriendSaid { kind: 'friend'; id: string; at: number; body: FriendBody }

declare module '../api/methods.ts' {
  /** The person's friends: only the app's own window on this PC, never a linked device, a guest or an agent (rpc/handlers/friends.ts). */
  interface Methods {
    'myId.friends': { params: void; result: Friends };
    /** Asks the person with this My ID, or the one whose code or copied link this is. */
    'myId.friendAdd': { params: { number?: string; url?: string }; result: Friends };
    /** Ends this device's own question. With nothing running it takes away `added` and an `adding` that carries a `stop`. */
    'myId.friendStop': { params: void; result: Friends };
    'myId.friendEnter': { params: { digits: string }; result: FriendEntered };
    'myId.friendNo': { params: void; result: Friends };
    'myId.friendTap': { params: { id: string; yes: boolean }; result: Friends };
    'myId.friendCode': { params: void; result: FriendCode };
    'myId.friendCodeOff': { params: void; result: Record<string, never> };
    'myId.friendChat': { params: { id: string; before?: string }; result: FriendChat };
    'myId.friendSend': { params: { id: string; line: string; text: string }; result: FriendLine };
    'myId.friendRead': { params: { id: string }; result: Record<string, never> };
    'myId.friendRemove': { params: { id: string }; result: Friends };
    'myId.friendCall': { params: { id: string; call: string; do: FriendCallStep; sdp?: string; why?: FriendCallEnd; to?: string }; result: Record<string, never> };
  }
}

declare module '../api/events.ts' {
  /** Each reaches the app's own window on this PC only (topic: system, person). */
  interface EventMap {
    'myId.friends': Friends;
    'myId.friendLine': { id: string };
    /** A ring that is still good comes once more after each answer to myId.friends: the page drops repeats by `call`. */
    'myId.friendCall': FriendCalled;
    /** The person clicked a notice: that friend's chat, or without `id` the one who asks. */
    'myId.friendShow': { id?: string };
  }
}
