// How the page of a guest link and the meeting's window get one direct channel to each other, over public relays (29.12.2026).
//   const door = await guestDoor(rpc, hooks);        // the window: its runtime listens for the link (shared/model/guest-door.ts)
//   const look = await findHost(finder, link, hooks);  // the page: looks until the host is found, says what is in the way
// The relays pass on sealed introductions only. On the channel the host's word comes first, `{pub, box, boxSig}`: the link names
// this key, so nobody who merely knows the link can stand in for the host. Then the guest proves the link, sealed to that box.
// Where the direct try fails, the host's runtime invites the page once more, with a login at a PC of the company that passes on.
// Owns: the link's keys, one GuestWire per try, when to say that nobody answers or the network blocks. Never: who is let in.
import { b64url, fromB64url, random, same, utf8 } from '../../shared/bytes.ts';
import { newDeviceKey, sign } from '../../shared/link/crypto.ts';
import type { Finder } from '../../shared/link/find/finder.ts';
import { Knock } from '../../shared/link/find/knock.ts';
import { hostOf, linkText, type GuestLink } from '../../shared/link/find/links.ts';
import { linkRoot } from '../../shared/link/find/roots.ts';
import { Tries } from '../../shared/link/find/tries.ts';
import { boxSigned, boxText, newBox, type Box } from '../../shared/link/seal.ts';
import { GUEST_DOOR_AGAIN, type GuestOffer } from '../../shared/model/guest-door.ts';
import type { rpc } from '../lib/rpc.ts';
import { GuestWire } from './guest-direct.ts';

export const MAX_GUESTS = 8;
/** Connections at once with those still proving the link: a full meeting can answer one more guest and turn them away. */
const MOST_WIRES = 2 * MAX_GUESTS;
export type Json = Record<string, unknown>;
export type GuestRpc = Pick<typeof rpc, 'call' | 'on'>;

// ------------------------------------------------------------------ the host

export interface DoorHooks {
  /** The link's 33 characters: guests can find it now. */
  ready(text: string): void;
  allow(from: string): boolean;
  /** A guest's first word on their channel. False: turned away. `from`: the number of their page. */
  proof(from: string, wire: GuestWire, said: Json, box: Box): Promise<boolean>;
  left(from: string, wire: GuestWire): void;
  /** No guest can find this PC (once, and only before `ready`). */
  down(): void;
}

/** Fresh keys and a fresh link for one session. A lost relay or runtime costs nobody who is in their channel. */
export async function guestDoor({ call, on: hear }: GuestRpc, on: DoorHooks) {
  const device = await newDeviceKey();
  const box = await newBox();
  const word = { pub: b64url(device.pub), box: box.pub, boxSig: b64url(await sign(device.privateKey, utf8(boxText(box.pub)))) };
  const host = await hostOf(device.pub);
  const text = linkText(host, random(16));
  const meeting = await linkRoot(text, host);
  const door = b64url(random(16));
  const listens = { door, root: b64url(meeting.root), place: b64url(meeting.place) };
  const wires = new Set<GuestWire>();
  let open = false;
  let closed = false;

  async function meet({ id, f, sdp, pass }: GuestOffer): Promise<void> {
    const answer = (mine?: string) => call('guests.answer', { door, id, ...(mine ? { sdp: mine } : {}) }).catch(() => undefined);
    if (wires.size >= MOST_WIRES || !on.allow(f)) return void answer();
    let met = false;
    const wire = new GuestWire(() => {
      wires.delete(wire);
      if (met) void call('guests.left', { door, id }).catch(() => undefined);
      on.left(f, wire);
    }, pass);
    wires.add(wire);
    wire.asHost(word, async (said) => {
      if (!await on.proof(f, wire, said, box)) return wire.close();
      met = true;
      void call('guests.met', { door, id }).catch(() => undefined);
    });
    try {
      await wire.remote('offer', sdp);
      void answer(await wire.describe('answer'));
    } catch {
      wire.close();
      void answer();
    }
  }

  async function listen(): Promise<void> {
    const found = await call('guests.listen', listens).then((answer) => answer.on, () => false);
    if (closed) return;
    if (!open && !found) { close(); return on.down(); }
    timer = setTimeout(listen, GUEST_DOOR_AGAIN);
    if (open) return;
    open = true;
    on.ready(text);
  }
  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    off();
    for (const wire of [...wires]) wire.close();
    void call('guests.close', { door }).catch(() => undefined);
  }

  const off = hear('guests.offer', (offer) => { if (offer.door === door && !closed) void meet(offer); });
  let timer = setTimeout(listen); // after the caller has what this returns
  return { close };
}

// ------------------------------------------------------------------ the guest

/** `nobody`: the host is not to be found. `blocked`: this network lets no connection through. Undefined: neither, or no longer. */
export type GuestTrouble = 'nobody' | 'blocked' | undefined;
export interface LookHooks {
  trouble(what: GuestTrouble): void;
  /** The host is the one the link names: the sealed proof for this box, from the page with the number `me`. */
  prove(wire: GuestWire, box: string, me: string): Promise<object>;
  /** The channel that proved the link is gone (once). */
  lost(): void;
}
/** A knock nobody answered for so long is worth a word; with no relay reached yet it may be a slow start, so a little longer. */
const NOBODY_AFTER = 8_000;
const NO_RELAY_AFTER = 15_000;
/** The host's side of a direct try ends 10 s after its last step. Then its invitation through a PC comes, or it has none to give. */
const SECOND_BY = 16_000;
const SECOND_AFTER = 6_000;

/** Looks for the link's host until found or closed. The finder is this look's own and ends with it. */
export async function findHost(finder: Finder, link: GuestLink, on: LookHooks) {
  const { root, place } = await linkRoot(link.text, link.host);
  let shown: GuestTrouble;
  let found: GuestWire | undefined;
  let trying: GuestWire | undefined;
  let running = false;
  let reached = false; // the host answered this try, or this side has no way out at all: then it is the network
  let waiting: (() => void) | undefined; // ends the wait for an answer
  let second: (() => void) | undefined; // ends the wait for the host's invitation through a PC
  let began = 0;
  const show = (what: GuestTrouble) => { if (what !== shown) { shown = what; on.trouble(what); } };

  const way = finder.way({ root, mine: place, theirs: place, takes: ['hello', 'answer'], read: (message) => tries.read(message) });
  const say = (what: GuestTrouble) => { waiting = undefined; show(what); };
  const wait = () => {
    if (!running && !second) waiting ??= way.later(() => {
      if (way.stands()) say('nobody');
      else waiting = way.later(() => say(way.stands() ? 'nobody' : 'blocked'), NO_RELAY_AFTER - NOBODY_AFTER);
    }, NOBODY_AFTER);
  };
  const tries = new Tries(way, {
    role: 'guest',
    began(one) {
      running = true;
      if (!second) began = way.now();
      if (one.attempt === 2) { second?.(); second = undefined; }
      reached = false;
      waiting?.();
      waiting = undefined;
      if (shown === 'nobody') show(undefined);
      one.onEnd(() => { running = false; });
    },
    failed(one) {
      if (one.attempt === 2) show('blocked');
      else if (reached) second ??= way.later(() => { second = undefined; if (!found) show('blocked'); }, Math.max(SECOND_AFTER, began + SECOND_BY - way.now()));
      else if (!second) show('nobody');
    },
    answer: () => Promise.reject(new Error('a guest does not answer')),
    async dial(one, exchange) {
      const wire = trying = new GuestWire(() => { if (wire === found) on.lost(); }, one.pass);
      one.onEnd(() => { if (wire !== found) wire.close(); });
      wire.asGuest(async ({ pub, box, boxSig }) => {
        const key = fromB64url(String(pub));
        if (!same(await hostOf(key), link.host) || !await boxSigned(key, box, boxSig)) throw new Error('Not the host of this link');
        const proof = await on.prove(wire, box as string, way.f);
        if (wire.closed) throw new Error('Guest left');
        show(undefined);
        found = wire;
        one.done();
        knock.stop();
        finder.stop();
        return proof;
      });
      const mine = await wire.describe('offer').catch((error) => { reached = !wire.closed; throw error; });
      const theirs = await exchange(mine);
      reached = true;
      await wire.remote('answer', theirs);
    },
  });
  const knock = new Knock(way, () => { wait(); tries.ring(); });
  knock.look(true);
  knock.start();
  return {
    close(): void {
      const wire = found ?? trying;
      found = trying = undefined;
      knock.stop();
      finder.stop();
      wire?.close();
    },
  };
}
