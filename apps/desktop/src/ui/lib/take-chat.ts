// The destination of recorded sound. A field without a chat keeps the author's guard alone.
// Owns: re-resolving a take's original reference, and guarding each dispatch. Never: binds by number.
import { checkChatTarget, resolveChat } from './chat-target.ts';
import { checkAuthor, localAuthor } from './draft-author.ts';
import type { UploadTarget } from './files.ts';

/** While offline the phone can still hear its own author's recording. */
export function takeHere(author?: string, chatRef?: string): boolean {
  return (author === undefined || (!!author && author === localAuthor())) && (chatRef === undefined || (!!author && !!resolveChat(chatRef)));
}

/** A stored piece may move with its chat. One upload must keep the same target throughout. */
export function takeUpload(author?: string, chatRef?: string): UploadTarget | undefined {
  if (author === undefined && chatRef === undefined) return undefined;
  const target = resolveChat(chatRef);
  if (chatRef !== undefined && !target) throw new Error('Waiting for this chat to reconnect.');
  const beforeCall = () => {
    checkAuthor(author ?? '');
    if (target) checkChatTarget(target);
  };
  beforeCall();
  return { ...target, beforeCall };
}
