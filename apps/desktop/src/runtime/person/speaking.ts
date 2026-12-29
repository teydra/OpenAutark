// What this device speaks with while its process holds the lock (My ID, moved out of service.ts 25.12.2026): the lines to its
// others, the connection to the meeting server and the own network, each told what the others find out.
// Owns: how the three are put together. Never: when they begin and end, and who holds the lock (service.ts), what is said on a
// line (line.ts, talk.ts), how a new device comes in (joining.ts).

import { longOf } from '../../shared/person/index.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import type { MyIdDeps } from './deps.ts';
import type { Joining } from './joining.ts';
import { Links, type Way } from './links.ts';
import { PersonMeeting } from './meeting.ts';
import type { Notes } from './notes.ts';
import type { Speaker } from './speaker.ts';

export interface Speaking { speaker: Speaker; links: Links; meeting: PersonMeeting; near?: ReturnType<NonNullable<MyIdDeps['near']>> }

/** What of it goes back to the service. */
export interface SpeakingOf {
  speaker: Speaker;
  notes: Notes;
  joining: Joining;
  /** The list changed: true when this device is no longer in it. Then there is nothing left to tell. */
  gone(): boolean;
  /** Only names, times or who has heard what. */
  noted(): void;
  /** Another number or another list now: everything begins anew. */
  other(): void;
}

/** Nothing goes out yet: the caller starts the meeting and reaches for the lines. */
export function speakingOf(deps: MyIdDeps, { speaker, notes, joining, gone, noted, other }: SpeakingOf): Speaking {
  const { store, clock, timers, log, card, kinds, relay = {}, near } = deps;
  const ways: Way[] = [];
  const links = new Links({
    store, speaker, notes, clock, timers, card, ways, noted, ...(deps.warn ? { warn: deps.warn } : {}), ...(kinds ? { kinds } : {}), sign: (data) => fromB64url(speaker.sign(data)),
    changed: () => {
      if (!gone()) { links.tell(); meeting.refresh(); joining.listed(); }
      noted();
    },
    others: () => meeting.refresh(),
  });
  const meeting = new PersonMeeting({
    store, speaker, notes, clock, timers, log, ...relay, incoming: (wire) => { void links.answer(wire, 'meeting'); }, changed: noted,
    ask: (knock) => { joining.hear(knock); }, full: joining.full, reached: joining.reached,
    pins: () => links.pins(), presence: () => links.wake(), other,
  });
  const { me, root, is } = store.look();
  if (me && root && is === 'in') joining.open({ speaker, meeting, root, me });
  const own = me && root ? near?.({
    asks: { ...joining.asks, take: links.takeAsk }, long: longOf(root), self: fingerprintOf(fromB64url(me)), known: () => links.known(),
    incoming: (wire, address) => links.answer(wire, 'near', address), found: (fp) => links.found(fp),
    ...(deps.pairing ? { pairs: deps.pairing } : {}),
  }) : undefined;
  joining.near(own);
  if (own) ways.push(own.way);
  ways.push(meeting.way);
  return { speaker, links, meeting, ...(own ? { near: own } : {}) };
}
