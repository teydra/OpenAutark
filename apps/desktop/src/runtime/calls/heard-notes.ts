// Which call notes counted. A note that came by the sync counts by the word of its leg's own PC (call-peer.ts notedHere), and
// the same line can come through another PC first, or at the same moment: it is stored then and moves nothing. So a call
// remembers what counted, never what is still to come: the newest note of each leg. A line that comes again from the PC
// that may say it counts unless it, or a newer one of that leg, counted already – a join from before a leave joins nobody.
// A call that comes here from another PC starts with the notes the chat holds: they are the past, who is in it says its row.
// A leg can go out, or be in, without a note (a hang-up that hands the call on; a call taken), so a note the row does not show
// may have counted long ago, at any PC that held the call.
// Owns: that memory of one open call; it goes with the call (OpenCall.notes). Never: whose word counts, or the call's row.

import type { CallRecord } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import { parseStamp } from '../../shared/stamp.ts';
import type { RuntimeServices } from '../contracts.ts';
import { noteCounts, takesPart, type notedHere } from './call-peer.ts';
import { callNotes, notedDevice } from './call-row.ts';
import { phoneLegs } from './phone-legs.ts';
import { hungUp } from './stay.ts';

export { onAgain } from '../devices/sync/came-again.ts';

type Noted = NonNullable<ReturnType<typeof notedHere>>;
type Made = Pick<Message, 'id' | 'createdAt'>;

/** One PC made both, so its counter says which came first, whatever its clock said. */
function oneMaker(a: Made, b: Made): boolean {
  const [x, y] = [parseStamp(a.id), parseStamp(b.id)];
  return Boolean(x && y && x.user === y.user && x.device === y.device);
}
/** Whether `a` was made after `b`: by the counter of the PC that made both, else by the time. */
const after = (a: Made, b: Made): boolean => (oneMaker(a, b) ? parseStamp(a.id)!.counter > parseStamp(b.id)!.counter : a.createdAt > b.createdAt);
/** A leg of the call; its recording is told apart. */
const placeOf = ({ device, recording }: Noted): string => JSON.stringify([device.pc, device.participant, Boolean(recording)]);

/**
 * The row after a note that did not count. A hang-up can come here before the join of its stay, which another PC of the person
 * tells: that stay is over all the same (stay.ts), so the join that comes late joins nobody. Nobody leaves and no call ends by it.
 */
export function overtook(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, record: CallRecord, { device, left, recording }: Noted): CallRecord {
  return left && !recording && device.stay && takesPart(s, conversationId, device.pc) ? hungUp(record, [], device.stay).record : record;
}

export class HeardNotes {
  /** The newest note of each leg. */
  private readonly newest = new Map<string, Made>();

  /** The memory of the call `call` as it opens on this PC. */
  constructor(s: RuntimeServices, call: { id: string; conversationId: string }) {
    for (const message of callNotes(s, call.conversationId, call.id)) {
      const leg = placeOf(notedDevice(message)!), newest = this.newest.get(leg);
      if (!newest || after(message, newest)) this.newest.set(leg, { id: message.id, createdAt: message.createdAt });
    }
  }

  /** Whether `message`, which says `noted` of the call `record`, counts now; `again`: the line is known here and came from one more PC. */
  hear(s: RuntimeServices, record: CallRecord | undefined, noted: Noted, message: Message, again: boolean): boolean {
    const leg = placeOf(noted), newest = this.newest.get(leg);
    const late = newest !== undefined && !after(message, newest);
    if (newest && (newest.id === message.id || (late && (again || oneMaker(newest, message))))) return false;
    // a phone hung up on one PC leaves with every leg of it, also where the call names it on another PC only (phone-legs.ts)
    const phone = record !== undefined && noted.left && noted.hungUp && phoneLegs(s, record, noted.device).length > 0;
    const counts = phone || noteCounts(s, message.conversationId, record, noted);
    if ((counts || noted.left) && !late) this.newest.set(leg, { id: message.id, createdAt: message.createdAt });
    return counts;
  }
}
