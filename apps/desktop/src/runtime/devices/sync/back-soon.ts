// Gone briefly and back is not a new PC (Einfach-Runde 2, point 7, 30.11.2026; live: a PC flapping every 101 s – 11 s
// gone, 90 s back – had every data and work folder rescanned, every login file read and the readings asked again each
// time, 447 "linked PC caught up" lines). identity-sync P6: the units need no such rule – a link-up sends only what the
// other's vector lacks, logins and readings are units – but two looks of a link-up stay heavy: every root of the data
// files scanned again before the units' link-up (engine.online `look`, kinds/files.ts refresh) and an agent's home
// projects' lists (share.ts catchUp, after the units). A link that comes up skips both when the last link-up with that PC
//  - went to its end: the units' link-up and what follows it (service.ts afterLinkUp `done`);
//  - ran in this process (what this PC's watchers missed while it was off is unknown);
//  - began less than BACK_SOON_MS ago;
//  - and that PC has not said goodbye since (device.bye: it quit, installed an update or its session ended – the only
//    way its own state changes). A crash without a goodbye counts as a short break; it keeps what it had.
// Otherwise both looks run, as at any link-up.
// Owns: that decision. Never: runs a link-up or a look.

import type { RuntimeServices } from '../../contracts.ts';

/** How long after the start of a complete link-up a link that comes up again counts as back soon. */
export const BACK_SOON_MS = 5 * 60_000;

export interface BackSoon {
  /** True: `peer`'s link that just came up needs neither look (asked once per link-up: it uses up a goodbye). */
  soon(peer: string): boolean;
  /** `peer`'s link-up that began at `at` went to its end. */
  done(peer: string, at: number): void;
  stop(): void;
}

export function backSoon(s: Pick<RuntimeServices, 'bus' | 'clock'>): BackSoon {
  const complete = new Map<string, number>(); // PC → the start of its last link-up that went to its end, in this process
  const byes = new Set<string>(); // PCs that said goodbye since their last link-up here
  const off = s.bus.on('device.upserted', (device) => { if (device.kind === 'pc' && !device.self && device.away) byes.add(device.id); });
  return {
    soon: (peer) => {
      const said = byes.delete(peer);
      const at = complete.get(peer);
      return !said && at !== undefined && s.clock.now() - at < BACK_SOON_MS;
    },
    done: (peer, at) => { complete.set(peer, at); },
    stop: off,
  };
}
