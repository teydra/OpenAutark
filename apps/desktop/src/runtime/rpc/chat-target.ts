// A number can change while a line waits on a phone, or during an upload.
// Owns: checking an expected identity at the point of use. Never: grants access or redirects a write.
import { WorkforceError } from '../../shared/errors.ts';
import type { RuntimeServices } from '../contracts.ts';

/** Older, unbound callers keep their contract. A bound caller must refresh its view and retry, not discard its work. */
export function checkChatTarget(s: Pick<RuntimeServices, 'chats'>, conversationId: string, chatRef: unknown): void {
  if (chatRef === undefined) return;
  if (typeof chatRef !== 'string' || !chatRef || !conversationId || s.chats.get(conversationId)?.chatRef !== chatRef) {
    throw new WorkforceError('unavailable', 'Waiting for the chat list to refresh.');
  }
}
