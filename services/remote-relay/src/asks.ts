// Requests to join a person's devices ("My ID", 23.12.2026). A new device asks each device that answers for a number
// (numbers.ts); what the two say to each other is sealed between them and only passed on here. The person lets a device in by
// typing its two digits, so every open request is a guess at them, and this server is the only one that sees who asks from
// where: it holds few requests per device and one per address.
//   ask  -> {ref, to, scanned?, e, c}   the device hears {t:'ask', id, from, scanned?, e, c}, the asker {t:'asked', ref, id}
//   say  <-> {id, c}                    passed on as it is, both ways; the asker waits for the device's first word after a few
//   end  <-> {id, code?}                from either side, when the time is over, and when one of the two is gone
// No request is pushed out by another. One that finds both places taken is refused (`full`), whatever its address, and the device
// hears {t:'full'} every time, without who or where: the refused one may be the person's own, so it takes no digits for five
// minutes after the last of these. A second request from an address that holds one place while the other is free is refused with a
// code of its own (`same_address`): the device hears nothing, or one address could keep a person from typing for good, and the
// asker shows no digits, for they would only be tried against the request that holds the place.
// A scanned request takes no place: the device itself checks the value from its code and drops a wrong one.
// Owns: open requests, their places, limits and time. Never: who answers for a number, sockets, reading what is passed on.

import { Recent, type Limits } from './limits.ts';
import { isFingerprint, isRef, opaque, type Frame } from './protocol.ts';

/** Words per request and direction, and how many of them the asker has before the device said anything. */
const MAX_WORDS = 64;
const MAX_WORDS_UNANSWERED = 4;
/** Open requests of one connection. */
const MAX_OPEN = 16;
/** Longest sealed text of one word (a control frame holds 16 KB). */
const MAX_TEXT = 15_000;
const CODE = /^[a-z_]{1,20}$/;

/** What a connection must tell about itself: its key, the address it counts under, whether it answers for a number, and is listed for it. */
export interface Party { fp?: string; wide: string; person?: unknown; findable: boolean }

interface Ask<P> { id: number; from: P; to: P; scanned: boolean; words: [asker: number, device: number]; timer: ReturnType<typeof setTimeout> }

export interface Asks<P> {
  ask(from: P, frame: Frame): void;
  say(from: P, frame: Frame): void;
  end(from: P, frame: Frame): void;
  /** `party` is gone, or no longer answers for its number: its requests end. */
  drop(party: P): void;
  sweep(): void;
  readonly open: number;
}

export function createAsks<P extends Party>(options: {
  limits: Limits; now: () => number; device: (fp: string) => P | undefined;
  send: (to: P, frame: Frame) => void; fail: (to: P, code: string, ref?: number, wait?: number) => void;
}): Asks<P> {
  const { limits, now, device, send, fail } = options;
  const asks = new Map<number, Ask<P>>();
  const sent = new Recent(60_000, now);
  let next = 1;

  const placed = (to: P) => [...asks.values()].filter((ask) => ask.to === to && !ask.scanned);

  function close(ask: Ask<P>, tell: P[], code: string | undefined): void {
    if (!asks.delete(ask.id)) return;
    clearTimeout(ask.timer);
    for (const party of tell) send(party, { t: 'end', id: ask.id, ...(code ? { code } : {}) });
  }

  function ask(from: P, frame: Frame): void {
    if (!isRef(frame.ref)) return fail(from, 'bad_request');
    const ref = frame.ref;
    if (!isFingerprint(frame.to) || !opaque(frame.e, 64) || !opaque(frame.c, MAX_TEXT)) return fail(from, 'bad_request', ref);
    const wait = sent.wait(from.wide, limits.asksPerMinute);
    if (wait) return fail(from, 'blocked', ref, Math.ceil(wait / 1000));
    sent.add(from.wide);
    const scanned = frame.scanned === true;
    const to = device(frame.to);
    if (!to || to === from || !to.person || !(scanned || to.findable)) return fail(from, 'unavailable', ref);
    // "New numbers" on the new device: its new request takes the place of its own old one, never that of another.
    for (const old of [...asks.values()]) if (old.from === from && old.to === to && old.scanned === scanned) close(old, [to], 'replaced');
    if ([...asks.values()].filter((open) => open.from === from).length >= MAX_OPEN) return fail(from, 'rate_limited', ref);
    if (!scanned) {
      const held = placed(to);
      if (held.length >= limits.asksPerDevice) {
        send(to, { t: 'full' });
        return fail(from, 'full', ref);
      }
      if (held.some((open) => open.from.wide === from.wide)) return fail(from, 'same_address', ref);
    }
    const id = next;
    next = next >= 2 ** 31 - 1 ? 1 : next + 1;
    const timer = setTimeout(() => { const open = asks.get(id); if (open) close(open, [open.from, open.to], 'timeout'); }, limits.askMs);
    timer.unref?.();
    asks.set(id, { id, from, to, scanned, words: [0, 0], timer });
    send(from, { t: 'asked', ref, id });
    send(to, { t: 'ask', id, from: from.fp, ...(scanned ? { scanned } : {}), e: frame.e, c: frame.c });
  }

  /** The open request `frame` names, when `party` is one of its two; one that ended a moment ago is no error. */
  const mine = (party: P, frame: Frame): Ask<P> | undefined => {
    const open = isRef(frame.id) ? asks.get(frame.id) : undefined;
    return open && (open.from === party || open.to === party) ? open : undefined;
  };

  function say(from: P, frame: Frame): void {
    const open = mine(from, frame);
    if (!open) return;
    if (!opaque(frame.c, MAX_TEXT)) return fail(from, 'bad_request');
    const side = open.from === from ? 0 : 1;
    if (++open.words[side] > (side === 0 && !open.words[1] ? MAX_WORDS_UNANSWERED : MAX_WORDS)) return close(open, [open.from, open.to], 'limit');
    send(side === 0 ? open.to : open.from, { t: 'say', id: open.id, c: frame.c });
  }

  function end(from: P, frame: Frame): void {
    const open = mine(from, frame);
    if (open) close(open, [open.from === from ? open.to : open.from], typeof frame.code === 'string' && CODE.test(frame.code) ? frame.code : undefined);
  }

  function drop(party: P): void {
    for (const open of [...asks.values()]) if (open.from === party || open.to === party) close(open, [open.from === party ? open.to : open.from], 'unavailable');
  }

  return { ask, say, end, drop, sweep: () => sent.sweep(), get open() { return asks.size; } };
}
