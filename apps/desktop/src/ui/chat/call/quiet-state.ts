// 3.1.86: which meetings this device is in without the sound (quiet-here.ts says when and why).
// Owns: that one fact, for the pages, the pictures and the people's sound. Never: anything of the call itself – this imports none of
// it, so whoever only asks does not pull the call in.

import { signal } from '@preact/signals';

/** The call of each chat this device is quietly in. */
export const quietCalls = signal<ReadonlyMap<string, string>>(new Map());

function put(conversationId: string, callId: string | undefined): void {
  if (quietCalls.peek().get(conversationId) === callId) return;
  const next = new Map(quietCalls.peek());
  if (callId) next.set(conversationId, callId); else next.delete(conversationId);
  quietCalls.value = next;
}

/** The meeting's call this device is in without the sound, else undefined. */
export const quietCall = (conversationId: string): string | undefined => quietCalls.value.get(conversationId);
export const quietHere = (conversationId: string): boolean => quietCall(conversationId) !== undefined;

/** It joined beside the person's device that has the sound, or that one took it over. */
export const sitQuiet = (conversationId: string, callId: string): void => put(conversationId, callId);
/** It has the sound now, or is out. */
export const notQuiet = (conversationId: string): void => put(conversationId, undefined);
