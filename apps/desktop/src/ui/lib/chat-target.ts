// A chat number is an address for this view, not an identity to store across restarts.
// Owns: the unique match in this page's summaries and the live link check. Never: chooses an author or moves stored rows.
import { computed, effect } from '@preact/signals';
import { rpc } from './rpc.ts';
import { session, sessionConfirmed } from './session.ts';
import { conversations } from './chat-map.ts';

export interface ChatTarget { conversationId: string; chatRef: string }

// Mark collisions on either side, including a stale copy at a second address during a refresh.
const targets = computed(() => {
  const ids = new Map<string, ChatTarget | undefined>();
  const refs = new Map<string, ChatTarget | undefined>();
  for (const { id, chatRef } of conversations.value) {
    const target = id && chatRef ? { conversationId: id, chatRef } : undefined;
    ids.set(id, ids.has(id) ? undefined : target);
    if (chatRef) refs.set(chatRef, refs.has(chatRef) ? undefined : target);
  }
  return { ids, refs };
});

/** At capture only. Never use a number left by an earlier page to bind an unmarked draft. */
export function chatTarget(conversationId: string): ChatTarget | undefined {
  const { ids, refs } = targets.value;
  const target = ids.get(conversationId);
  return target && refs.get(target.chatRef) === target ? target : undefined;
}

/** For work already bound to this author: restore only by the original reference. */
export function resolveChat(chatRef: string | undefined): ChatTarget | undefined {
  const { ids, refs } = targets.value;
  const target = chatRef ? refs.get(chatRef) : undefined;
  return target && ids.get(target.conversationId) === target ? target : undefined;
}

/** Immediately before dispatch, alongside the author check. Never downgrade a retry to a number-only call. */
export function checkChatTarget(target: ChatTarget): void {
  if (!sessionConfirmed() || !session.peek()?.chatRefs || resolveChat(target.chatRef)?.conversationId !== target.conversationId) {
    throw new Error('Waiting for this chat to reconnect.');
  }
}

/** A voice retry wakes on socket open, before session.info. Wait for that answer, never dispatch on the cached session. */
export async function waitForChatTarget(target: ChatTarget, timeoutMs = 5000): Promise<void> {
  if (rpc.status.peek() !== 'open' || !sessionConfirmed()) {
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Waiting for this chat to reconnect.')), timeoutMs);
        stop = effect(() => { if (rpc.status.value === 'open' && session.value && sessionConfirmed()) resolve(); });
      });
    } finally { stop?.(); clearTimeout(timer); }
  }
  if (rpc.status.peek() !== 'open') throw new Error('Waiting for this chat to reconnect.');
  checkChatTarget(target);
}
