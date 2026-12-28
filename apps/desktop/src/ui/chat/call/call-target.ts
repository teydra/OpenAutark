// A tap belongs to one chat and one author, even when starting a voice takes a new connection.
// Owns: the binding of the start, including retries. Never: chooses an engine or opens the microphone.

import { AUDIENCE_CHANGED } from '../../../shared/model/room-visibility.ts';
import { VoiceTargetChanged } from '../../../shared/voice/conversation-parts.ts';
import { conversationMap } from '../../lib/chat-map.ts';
import { RpcError } from '../../lib/rpc-error.ts';
import { effect } from '@preact/signals';
import { chatTarget, checkChatTarget, waitForChatTarget, type ChatTarget } from '../../lib/chat-target.ts';
import { localAuthor } from '../../lib/draft-author.ts';
import { rpc } from '../../lib/rpc.ts';
import { session, sessionConfirmed } from '../../lib/session.ts';
import { sameTurn, startLeft } from './start-turn.ts';

export interface CallTarget extends ChatTarget { author: string; roomPublished?: string }

/** A private meeting keeps its chat reference when made public. Never take a new audience on retry. */
export function checkAudience(target: { conversationId: string; roomPublished?: string }): void {
  if (conversationMap.peek().get(target.conversationId)?.settings?.roomPublished !== target.roomPublished) throw new VoiceTargetChanged('audience');
}

export function voiceRefusal(error: unknown): never {
  if (error instanceof RpcError && error.code === 'conflict' && error.message === AUDIENCE_CHANGED) throw new VoiceTargetChanged('audience');
  throw error;
}
const changed = () => new Error('Waiting for this chat to reconnect.');

/** Only for a tap. A continuation takes its original target, never a new lookup by number. */
export function callTarget(conversationId: string): CallTarget {
  const target = chatTarget(conversationId);
  const author = localAuthor();
  if (!target || !author) throw changed();
  const roomPublished = conversationMap.peek().get(conversationId)?.settings?.roomPublished;
  return { ...target, author, ...(roomPublished ? { roomPublished } : {}) };
}

export function checkCallTarget(target: CallTarget): void {
  if (!target.author || localAuthor() !== target.author) throw changed();
  checkChatTarget(target);
  checkAudience(target);
}

/** A system call or pick can originate outside any chat (the command palette). */
export function scopeOrigin(conversationId: string): { author: string; chatRef?: string; roomPublished?: string } {
  if (conversationId) {
    const target = callTarget(conversationId);
    checkCallTarget(target);
    return target;
  }
  const author = localAuthor();
  if (!author || !sessionConfirmed() || !session.peek()?.chatRefs) throw changed();
  return { author };
}

/** A pick may open a new Calls chat: wait briefly for the summary, never choose it by number. */
export async function openedTarget(conversationId: string, chatRef: string | undefined, author: string, roomPublished?: string): Promise<CallTarget> {
  if (!chatRef || !conversationId || localAuthor() !== author) throw changed();
  const target = { conversationId, chatRef, author, ...(roomPublished ? { roomPublished } : {}) };
  if (!chatTarget(conversationId)) {
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => reject(changed()), 3000);
        stop = effect(() => { if (chatTarget(conversationId)) resolve(); });
      });
    } finally { stop?.(); clearTimeout(timer); }
  }
  checkCallTarget(target);
  return target;
}

/** Inside staying(): even a retry without the stay must send the original chatRef and check the new link. */
export function forCall(target: CallTarget, call: typeof rpc.call): typeof rpc.call {
  return async (method, params) => {
    const start = method === 'calls.start' || method === 'calls.realtimeOpen';
    if (start || method === 'calls.engines' || method === 'calls.voiceMiss') {
      if (!params || typeof params !== 'object' || !('conversationId' in params) || params.conversationId !== target.conversationId) throw changed();
      if (method !== 'calls.voiceMiss' && (!sessionConfirmed() || rpc.status.peek() !== 'open')) {
        const still = sameTurn();
        await waitForChatTarget(target, startLeft());
        if (!still()) throw changed();
      }
      checkCallTarget(target);
      if (start) return call(method, Object.assign({}, params, { chatRef: target.chatRef }, target.roomPublished ? { roomPublished: target.roomPublished } : {})).catch(voiceRefusal);
    }
    return call(method, params);
  };
}
