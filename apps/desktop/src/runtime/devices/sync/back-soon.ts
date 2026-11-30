// Gone briefly and back is not a new PC (Einfach-Runde 2, point 7, 30.11.2026; live: a PC flapping every 101 s – 11 s
// gone, 90 s back – had every data and work folder rescanned, every login file read and the readings asked again each
// time, 447 "linked PC caught up" lines). A link that comes up runs the catch-up of a link that stays up (service.ts
// linkUps `again`: rows, secrets and files only since the cursors, the logins and readings that PC has not taken) when
// the last catch-up with that PC
//  - was complete: both cursors (stamps.ts 'rows' and 'files') stand at the start of the same run – a part that did not
//    arrive leaves its cursor behind;
//  - ran in this process (a cursor from before this start: what this PC's watchers missed while it was off is unknown);
//  - started less than BACK_SOON_MS ago (two rounds of the rhythm);
//  - and that PC has not said goodbye since (device.bye: it quit, installed an update or its session ended – the only
//    way its version or its own state changes). There is no start id in device.caps, and one would come too late: a
//    link's caps arrive after its 'online'. A crash without a goodbye counts as a short break; it keeps what it had.
// Otherwise the full catch-up of a new link runs, as before.
// Owns: that decision. Never: runs a catch-up or moves a cursor.

import type { RuntimeServices } from '../../contracts.ts';
import type { Stamps } from './stamps.ts';

/** How long after the start of a complete catch-up a link that comes up again counts as back soon. */
export const BACK_SOON_MS = 5 * 60_000;

export interface BackSoon {
  /** True: `peer`'s link that just came up needs only the catch-up of a link that stays up. */
  soon(peer: string): boolean;
  stop(): void;
}

export function backSoon(s: Pick<RuntimeServices, 'bus' | 'clock'>, stamps: Pick<Stamps, 'pair' | 'cursor'>): BackSoon {
  const born = s.clock.now();
  const byes = new Set<string>(); // PCs that said goodbye since their last link-up here
  const off = s.bus.on('device.upserted', (device) => { if (device.kind === 'pc' && !device.self && device.away) byes.add(device.id); });
  return {
    soon: (peer) => {
      const said = byes.delete(peer);
      const pair = stamps.pair(peer);
      const rows = stamps.cursor(peer, 'rows', pair);
      return !said && rows !== undefined && rows === stamps.cursor(peer, 'files', pair) && rows >= born && s.clock.now() - rows < BACK_SOON_MS;
    },
    stop: off,
  };
}
