// What an agent reads where a chat line it asks for went, because its chat removes old messages (chat/old-lines.ts). Without
// it "No message #57" reads like a wrong number, and the agent goes on looking for a line no tool can bring back.
// The numbers of a chat start at 1 and only grow, so a number below the first line left is one that was there.
// Owns: those words. Never: a chat the agent is not in, or one that keeps no time (a line missing there was deleted).

import type { RuntimeServices } from '../contracts.ts';
import type { KeepTime, Message } from '../../shared/model/chat.ts';
import { parseMessageRef } from './message-ref.ts';
import { dayName, profileZone } from './time.ts';

type Services = Pick<RuntimeServices, 'chats' | 'settings' | 'clock'>;

/** Why, as the end of a sentence; a chat that keeps all of them now removed them before. */
const WHY: Record<KeepTime, string> = {
  week: ': this chat removes messages after a week', month: ': this chat removes messages after a month', year: ': this chat removes messages after a year', always: '',
};

/** The first line left in a chat that lost the ones before it, and why. */
function firstLeft(services: Services, chatId: string): { line: Message; why: string } | undefined {
  const keep = services.chats.get(chatId)?.settings.keep;
  const line = keep && services.chats.messages(chatId, { afterSeq: 0, limit: 1 })[0];
  return line && line.seq > 1 ? { line, why: WHY[keep] } : undefined;
}

/** For a message named by its number ("1.1.2 #57", or "#57" in `chat`) that is not there: says so when it went as an old one. */
export function goneLine(services: Services, agentId: string, given: string | number, chat?: string): string | undefined {
  const ref = parseMessageRef(given);
  const where = ref?.chat ?? chat;
  if (!ref || !where || !services.chats.members(where).some((member) => member.memberId === agentId && !member.leftAt)) return undefined;
  const left = firstLeft(services, where);
  if (!left || ref.seq >= left.line.seq) return undefined;
  return `${where} #${ref.seq} is gone for good${left.why}. The number is right; no tool brings the line back. What I noted then still stands in my notes and runs.`;
}

/** For a look back that ends where the chat's lines begin (`oldest`: the oldest line it found, if any): what was there before. */
export function goneBefore(services: Services, chatId: string, oldest?: Message): string | undefined {
  const left = firstLeft(services, chatId);
  if (!left || (oldest && oldest.seq > left.line.seq)) return undefined;
  return `(Messages before ${dayName(left.line.createdAt, profileZone(services), services.clock.now())} are gone for good${left.why}.)`;
}
