// Which call notes were heard. A note that came by the sync counts by the word of its leg's own PC (call-peer.ts notedHere),
// and the same line can come through another PC first: it is stored then and moves nothing. When the PC that may say it sends
// it too, it counts – once, and only while nothing newer of that leg was heard: a join from before a leave joins nobody.
// Owns: that memory, for the calls open on this PC (a restart ends it). Never: whose word counts, or the call's row.

import type { Message } from '../../shared/model/chat.ts';
import { parseStamp } from '../../shared/stamp.ts';
import type { RuntimeServices } from '../contracts.ts';
import { syncedFrom } from '../devices/sync/home.ts';
import { notedHere } from './call-peer.ts';

export { onAgain } from '../devices/sync/came-again.ts';

type Noted = NonNullable<ReturnType<typeof notedHere>>;
type Made = Pick<Message, 'id' | 'createdAt'>;
const KEPT = 500;

/** Whether `a` was made after `b`: by the counter of the PC that made both, else by the time. */
function after(a: Made, b: Made): boolean {
  const [x, y] = [parseStamp(a.id), parseStamp(b.id)];
  return x && y && x.user === y.user && x.device === y.device ? x.counter > y.counter : a.createdAt > b.createdAt;
}

export class HeardNotes {
  /** Lines stored here by the word of a PC that does not speak for them. */
  private readonly waiting = new Set<string>();
  /** The newest note heard of each leg of a call; its recording is told apart. */
  private readonly newest = new Map<string, Made>();

  /** What the note `message` says when it counts now; `again`: the line is known here and came from one more PC. */
  hear(s: Pick<RuntimeServices, 'db'>, message: Message, again: boolean): Noted | undefined {
    const noted = notedHere(s, message);
    if (!noted) {
      if (!again && syncedFrom.has(message)) { this.waiting.add(message.id); trim(this.waiting); }
      return undefined;
    }
    if (again && !this.waiting.delete(message.id)) return undefined;
    const leg = JSON.stringify([noted.callId, noted.device.pc, noted.device.participant, Boolean(noted.recording)]);
    const newest = this.newest.get(leg);
    if (newest && after(newest, message)) return again ? undefined : noted;
    this.newest.delete(leg);
    this.newest.set(leg, { id: message.id, createdAt: message.createdAt });
    trim(this.newest);
    return noted;
  }
}

/** The oldest goes. */
function trim(kept: Set<string> | Map<string, unknown>): void {
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
}
