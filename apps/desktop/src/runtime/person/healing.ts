// What My ID does when missed notes come back while Autark runs (24.12.2026): the screen asks again and the lines look whom they
// miss. Notes that begin anew get what this device knows itself, and the other devices are asked to say the rest once more.
// Owns: that. Never: when a note is tried again or a file counts as lost (missed.ts), the file (notes.ts), who is in.

import { signedBy } from './line.ts';
import type { Links } from './links.ts';
import type { PersonMeeting } from './meeting.ts';
import type { Healing } from './missed.ts';
import { mending } from './notes.ts';
import type { MyIdDeps } from './deps.ts';

/** `speaking`: what this device speaks with right now, if it does. */
export function healing(
  { store, company, clock, timers }: Pick<MyIdDeps, 'store' | 'company' | 'clock' | 'timers'>,
  speaking: () => { links: Pick<Links, 'reach' | 'again'>; meeting: Pick<PersonMeeting, 'waits'> } | undefined,
  noted: () => void,
): Healing {
  return {
    clock, timers,
    written: () => { noted(); speaking()?.links.reach(); }, // whom it keeps in touch with stands there too
    fresh: () => {
      const { me, list, root } = store.look();
      const now = speaking();
      const signed = mending(signedBy(me, list));
      const number = now && now.meeting.waits === undefined ? root : undefined; // only once the server has said yes to it
      return (kept) => { kept.company = company; if (number) kept.number = number; signed(kept); };
    },
    begun: () => speaking()?.links.again(),
  };
}
