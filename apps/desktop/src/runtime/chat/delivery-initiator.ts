// Owns: the persisted half of local run attribution. A qualifying row is not evidence on its own:
// only authenticated ingress and immediate delivery can bind it to a wake.
import type { Message } from '../../shared/model/chat.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { RuntimeServices, WakeInitiatorEvidence } from '../contracts.ts';
import { taskRoomState } from '../tasks/thread.ts';

export function plainInitiatorMessage(message: Message, memberId: string): boolean {
  return message.authorId === memberId && isPersonId(memberId) && message.authorKind === 'human'
    && message.kind === 'text' && message.state === 'final' && message.editedAt === undefined
    && !message.silent && message.priority === 'normal' && !message.attachments.length
    && !message.taskId && !message.runId && !message.replyTo
    && Object.keys(message.meta).every(key => key === 'marks' || key === 'modelHint');
}

export function verifyWakeInitiator(
  services: Pick<RuntimeServices, 'chats' | 'tasks'>, agentId: string, conversationId: string, source: WakeInitiatorEvidence,
): boolean {
  try {
    const message = services.chats.message(source.messageId);
    if (!message || message.id !== source.messageId || message.seq !== source.messageSeq || message.conversationId !== conversationId
      || !plainInitiatorMessage(message, source.memberId)) return false;
    const chat = services.chats.get(conversationId);
    if (!chat || chat.settings.system || taskRoomState(services, conversationId) !== false) return false;
    const members = services.chats.members(conversationId);
    const recipient = members.find(member => member.memberId === agentId && member.kind === 'agent' && member.leftAt === undefined);
    return !!recipient && message.seq > recipient.readSeq
      && members.some(member => member.memberId === source.memberId && member.kind === 'human' && member.leftAt === undefined);
  } catch {
    return false;
  }
}
