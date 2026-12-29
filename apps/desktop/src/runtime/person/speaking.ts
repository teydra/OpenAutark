// What this device speaks with while its process holds the lock (My ID, moved out of service.ts 25.12.2026): the lines to its
// others, the connection to the meeting server and the own network, each told what the others find out.
// Owns: how the three are put together. Never: when they begin and end, and who holds the lock (service.ts), what is said on a
// line (line.ts, talk.ts), how a new device comes in (joining.ts).

import { longOf } from '../../shared/person/index.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { PcRtc } from '../devices/rendezvous/pc-rtc.ts';
import type { MyIdDeps } from './deps.ts';
import { FoundOthers } from './found-others.ts';
import type { Joining } from './joining.ts';
import { Links, type Way } from './links.ts';
import { PersonMeeting } from './meeting.ts';
import type { Notes } from './notes.ts';
import type { Speaker } from './speaker.ts';

export interface Speaking { speaker: Speaker; links: Links; meeting: PersonMeeting; near?: ReturnType<NonNullable<MyIdDeps['near']>>; found?: FoundOthers }

/** Connections that may open at the same moment, as for a company (rendezvous/meet.ts). */
const RTC_TRIES = 40;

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
export function speakingOf(deps: MyIdDeps, { speaker, notes, joining, gone, noted: told, other }: SpeakingOf): Speaking {
  const { store, clock, timers, log, card, kinds, relay = {}, near, finding, relays } = deps;
  const ways: Way[] = [];
  let found: FoundOthers | undefined;
  const noted = () => { found?.look(); told(); };
  const listed = () => {
    if (!gone()) { links.tell(); meeting.refresh(); joining.listed(); deps.friends?.look(); }
    noted();
  };
  const links = new Links({
    store, speaker, notes, clock, timers, card, ways, noted, ...(deps.warn ? { warn: deps.warn } : {}), ...(kinds ? { kinds } : {}), sign: (data) => fromB64url(speaker.sign(data)),
    changed: listed,
    others: () => meeting.refresh(),
  });
  const meeting = new PersonMeeting({
    store, speaker, notes, clock, timers, log, ...relay, incoming: (wire) => { void links.answer(wire, 'meeting'); }, changed: noted,
    ask: (knock) => { joining.hear(knock); }, full: joining.full, reached: joining.reached,
    pins: () => links.pins(), presence: () => links.wake(), other,
  });
  const { me, root, is } = store.look();
  // Before the listener on the own number: from its first moment it hears people too.
  const friends = me && root && is === 'in' ? deps.friends?.open({ speaker, me, root, places: () => own?.places() ?? [] }) : undefined;
  if (friends) ways.push(Object.assign(() => undefined, { stopOpening: friends.close }));
  if (me && root && is === 'in') joining.open({ speaker, meeting, root, me });
  const own = me && root ? near?.({
    asks: { ...joining.asks, take: links.takeAsk }, long: longOf(root), self: fingerprintOf(fromB64url(me)), known: () => links.known(),
    incoming: (wire, address) => links.answer(wire, 'near', address), found: (fp) => links.found(fp),
    ...(deps.pairing ? { pairs: deps.pairing } : {}),
  }) : undefined;
  joining.near(own);
  if (own) ways.push(own.way);
  ways.push(meeting.way);
  // Beside the others, not in their turn: it dials by itself and gives Links the line that is ready.
  if (finding && me && root) {
    const rtc = relays?.rtc ?? new PcRtc({ log, stun: () => relays?.stun?.(), listed: RTC_TRIES });
    found = new FoundOthers({ finding, rtc, store, speaker, notes, links, clock, timers, log, me, listed, noted: told, ...(friends?.box ? { texts: friends.box } : {}) });
    ways.push(Object.assign(() => undefined, { needed: () => found?.look(), stopOpening: () => found?.close() }));
  }
  return { speaker, links, meeting, ...(own ? { near: own } : {}), ...(found ? { found } : {}) };
}
