// Which take of this page runs, and who waits for one (voice.ts runs them, held-takes.ts keeps what was not heard): the chat that records,
// starts or is still being transcribed, the wait for a stopped take and how it ended early, and the person at this page.
// Owns: these signals and waits, and `stay`. Never: a microphone, a draft, a toast; it does not notice a change of the person (voice.ts does).

import { signal, untracked } from '@preact/signals';
import { resolveChat } from '../../lib/chat-target.ts';
import { localAuthor } from '../../lib/draft-author.ts';
import type { TakeEnd } from './take-outcome.ts';

/** Conversation id whose composer is currently dictating (one microphone at a time). */
export const dictating = signal<string | null>(null);
/** D13: the chat whose dictation is starting (tap → microphone open): its mic button shows it at once; a second tap starts nothing. */
export const dictationStarting = signal<string | null>(null);
/** Chats whose stopped dictation is still being uploaded or transcribed (seconds on a phone). */
export const transcribing = signal<ReadonlySet<string>>(new Set());

/** Who is at this page, since when, and whether their held pieces are chips of their drafts again. */
export let stay = { author: untracked(localAuthor), since: Date.now(), restored: false };

/** `author` is at this page from now on (voice.ts leaveTakes ends the takes of whoever was here). */
export function settleIn(author: string): void {
  stay = { author, since: Date.now(), restored: false };
}

/** One wait for a stopped take or a retry: `left` – its author is not at this page any more; `done` – it was handed over. */
interface Ticket { left?: true; done?: true }
/** Feedback 08604667 (18.11.2026, "kein abbrechen button beim transkribiren"): the stopped take each chat waits for. */
export const awaited = new Map<string, Ticket>();

export function setTranscribing(conversationId: string, on: boolean): void {
  const next = new Set(transcribing.value);
  if (on) next.add(conversationId); else next.delete(conversationId);
  transcribing.value = next;
}

/** `key` waits for a take from now on, its spinner running. `ended`: how that ended early, if it did – the × (cancelTranscribing) or its author left; `end` stops the spinner, unless ended. */
export function waitFor(key: string, chatRef?: string): { ended: () => TakeEnd | undefined; end: () => void } {
  const ticket: Ticket = {};
  const { author } = stay;
  awaited.set(key, ticket);
  setTranscribing(key, true);
  return {
    ended: () => {
      if (ticket.left) return 'left';
      if (ticket.done) return undefined;
      if (awaited.get(key) !== ticket) return 'cancelled';
      if (author !== localAuthor() || (chatRef && resolveChat(chatRef)?.conversationId !== key)) return 'left';
      return undefined;
    },
    end: () => { if (awaited.get(key) === ticket) { ticket.done = true; awaited.delete(key); setTranscribing(key, false); } },
  };
}

/** Feedback FCMWNZ0H/FCMWNSOZ (20.11.2026): per chat, the take on its way into the draft (true: its words are in). */
export const takes = new Map<string, { done: Promise<boolean>; cut: () => void }>();

/** The take as a Send waits for it: `cut` (the cancel) ends the waiting as false, whenever the recognizer answers. */
export function track(conversationId: string, take: Promise<boolean>): Promise<boolean> {
  let cut = () => undefined as void;
  const done = new Promise<boolean>((resolve, reject) => { cut = () => resolve(false); take.then(resolve, reject); });
  const entry = { done, cut };
  takes.set(conversationId, entry);
  const forget = () => { if (takes.get(conversationId) === entry) takes.delete(conversationId); };
  done.then(forget, forget);
  return done;
}

/** A take of `key` records or is still being heard: it hands its own pieces over when it ends. */
export const busy = (key: string): boolean => dictating.peek() === key || transcribing.peek().has(key);
