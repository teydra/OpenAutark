// A number can change while a line waits on a phone, or during an upload.
// Owns: checking an expected identity at the point of use. Never: grants access or redirects a write.
import { WorkforceError } from '../../shared/errors.ts';
import type { EventName } from '../../shared/api/events.ts';
import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { MessageRepo, messageIdFor } from '../chat/message-repo.ts';
import { drivenBy } from '../chat/driven-input.ts';
import { KvRepo } from '../store/kv.ts';
import type { HandlerContext } from './table.ts';

const REFUSED = 'chat.driven';

/**
 * Unbound sends keep the original screen attribution. A queued send cannot change authors.
 * Remember only explicit refusals on this PC: a lost reply and an expired typing window must
 * not turn the same line into a human send. A fresh, reviewed line gets a fresh client id.
 */
export function screenAuthor(ctx: HandlerContext, chatRef: unknown, clientId: unknown): string | undefined {
  const agentId = rememberDriver(ctx, chatRef, clientId);
  if (chatRef === undefined) return agentId;
  if (agentId) throw new WorkforceError('forbidden', 'An agent typed on this screen. Check the message before sending it again.', { details: { agentId } });
  return undefined;
}

function rememberDriver(ctx: HandlerContext, chatRef: unknown, clientId: unknown): string | undefined {
  const now = Date.now();
  const driver = drivenBy(ctx.scope.kind === 'device' ? { phone: ctx.scope.deviceId } : 'pc', now);
  if (chatRef === undefined) return driver;
  let agentId = driver;
  if (typeof clientId === 'string' && clientId.length > 0 && clientId.length <= 100) {
    const kv = new KvRepo(ctx.services.db);
    const key = JSON.stringify([chatRef, clientId]);
    if (driver) kv.insert(REFUSED, key, driver, now);
    else agentId = kv.get<string>(REFUSED, key);
  }
  return agentId;
}

/** The owner's bound send, before any key capture. Only an exact final receipt can settle it
 * without typing a new line. Record a typing refusal even when this number has already moved. */
export function screenReceipt(ctx: HandlerContext, conversationId: string, chatRef: unknown, clientId: unknown) {
  if (typeof chatRef === 'string' && chatRef && chatRef.length <= 128) {
    if (ctx.services.chats.get(conversationId)?.chatRef !== chatRef) {
      // The client must refresh even during typing: the current address may already have the receipt.
      rememberDriver(ctx, chatRef, clientId);
      throw new WorkforceError('unavailable', 'Waiting for the chat list to refresh.');
    }
    if (typeof clientId === 'string' && clientId.length && clientId.length <= 100) {
      try {
        const message = new MessageRepo(ctx.services.db).retry(messageIdFor(conversationId, clientId, 0), conversationId, HUMAN_ID, 'human', chatRef);
        if (message) return message;
      } catch (error) {
        screenAuthor(ctx, chatRef, clientId); // a mismatched receipt is not an acceptance
        throw error;
      }
    }
    screenAuthor(ctx, chatRef, clientId);
  }
  checkChatTarget(ctx.services, conversationId, chatRef);
  return undefined;
}

/** Stamp a line once, while this PC forwards the event, not when another window receives it. */
export function chatEvent(s: Pick<RuntimeServices, 'db'>, event: EventName, data: unknown): unknown {
  if (event !== 'message.created' && event !== 'message.updated' && event !== 'message.removed') return data;
  const line = data as { id: string; conversationId: string; chatRef?: string };
  if (line.chatRef || !line.conversationId || !line.id) return data;
  const sql = event === 'message.removed'
    ? 'SELECT chat_ref FROM conversations WHERE id = ?'
    : 'SELECT c.chat_ref FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.id = ? AND m.id = ?';
  const chatRef = s.db.get<{ chat_ref: string }>(sql, event === 'message.removed' ? [line.conversationId] : [line.conversationId, line.id])?.chat_ref;
  return chatRef ? { ...line, chatRef } : data;
}

/** Older, unbound callers keep their contract. A bound caller must refresh its view and retry, not discard its work. */
export function checkChatTarget(s: Pick<RuntimeServices, 'chats'>, conversationId: string, chatRef: unknown): void {
  if (chatRef === undefined) return;
  if (typeof chatRef !== 'string' || !chatRef || !conversationId || s.chats.get(conversationId)?.chatRef !== chatRef) {
    throw new WorkforceError('unavailable', 'Waiting for the chat list to refresh.');
  }
}
