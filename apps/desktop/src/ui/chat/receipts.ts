// The ticks of a stored own message: one tick – it is stored on the device this window talks to; two ticks – it reached
// every addressed recipient's device: an agent's where it runs (here, or a device whose version vector holds the line –
// identity-sync P6, line-receipts.ts), a person on one of their devices. Chat cursors are no proof of anything and are
// not read. In a group without a mention every member counts. A line on its way (state 'sending') has no receipt:
// MessageItem draws it with the clock (Receipt.tsx) instead.
// Owns: interpreting confirmed messages for the UI. Never: guesses a delivery the vectors do not show.
import type { Member, Message } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';

export type Receipt = 'sent' | 'delivered';

/** `reached(memberId)`: the member's device holds this line (its agent runs here, or that device's vector holds it). */
export function receiptFor(message: Message, members: readonly Member[], reached: (memberId: string) => boolean): Receipt | undefined {
  if (message.authorId !== HUMAN_ID || message.authorKind !== 'human' || message.state !== 'final'
    || (message.kind !== 'text' && message.kind !== 'answer')) return undefined;
  const recipients = members.filter((member) => member.leftAt === undefined && member.memberId !== HUMAN_ID);
  const named = recipients.filter((member) => message.mentions.includes(member.memberId));
  const addressed = message.mentions.length ? named : recipients;
  return addressed.length && addressed.every((member) => reached(member.memberId)) ? 'delivered' : 'sent';
}
