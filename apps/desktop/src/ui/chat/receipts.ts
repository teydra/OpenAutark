// The ticks of a stored own message: one tick – it is stored on the device this window talks to; two ticks – it reached
// every addressed recipient's device: an agent's where it runs (here, or a device whose version vector holds the line –
// identity-sync P6, line-receipts.ts), a person on one of their devices. In a group without a mention every member counts.
// Two bold ticks ('seen', main 38d4100a): the addressed agents that run here had the line in a model call – an agent's
// member cursor (Member.readSeq, the last seq delivered into its context) moves only when a turn ends done with the line
// in its input (agents/turn-finish.ts) or when it answers caught up, so a cursor at or past the line is the proof. Seqs
// are this device's: an agent on another device counts for nothing here (its line stays 'delivered'). No other cursor is
// read. A phone with its own store holds no cursor of an agent and numbers lines by their time, so it cannot compare: the
// device that runs the agent says per line which agents had it (sync.receipts `seen`, line-receipts.ts) and `seen(memberId)`
// carries that here. A line on its way (state 'sending') has no receipt: MessageItem draws it with the clock (Receipt.tsx) instead.
// Owns: interpreting confirmed messages for the UI. Never: guesses a delivery the vectors do not show.
import type { Member, Message } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';

export type Receipt = 'sent' | 'delivered' | 'seen';

/**
 * `reached(memberId)`: the member's device holds this line (its agent runs here, or that device's vector holds it);
 * `here(memberId)`: that agent runs on this device (its cursor counts in this device's seqs);
 * `seen(memberId)`: the device the window talks to says that agent had this line in a model call (its cursor there is at or past it).
 */
export function receiptFor(
  message: Message, members: readonly Member[], reached: (memberId: string) => boolean, here: (memberId: string) => boolean = () => false,
  seen: (memberId: string) => boolean = () => false,
): Receipt | undefined {
  if (message.authorId !== HUMAN_ID || message.authorKind !== 'human' || message.state !== 'final'
    || (message.kind !== 'text' && message.kind !== 'answer')) return undefined;
  const recipients = members.filter((member) => member.leftAt === undefined && member.memberId !== HUMAN_ID);
  const named = recipients.filter((member) => message.mentions.includes(member.memberId));
  const addressed = message.mentions.length ? named : recipients;
  if (!addressed.length || !addressed.every((member) => reached(member.memberId))) return 'sent';
  if (!addressed.every((member) => member.kind === 'agent' && here(member.memberId))) return 'delivered';
  // Named agents must each have had it; an open line in a group is answered by one pick, so one agent's call is enough.
  const had = (member: Member) => member.readSeq >= message.seq || seen(member.memberId);
  return (message.mentions.length ? addressed.every(had) : addressed.some(had)) ? 'seen' : 'delivered';
}
