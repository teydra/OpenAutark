// A meeting opens without an agent, so its voice here is the chat's voice conversation: a live voice needs an agent to speak as.
// When the first agent comes into the call this device talks in, the live voice takes over (call-start.ts goLive) – once for each
// time the room gets its first agent, so a live voice that does not start, or that left by itself, is not tried again and again.
// It waits for a gap: a line being said, sent or read stays whole. A reply the conversation waits for holds it back only
// PATIENCE_MS, because in a room without agents most lines never get one.
// Owns: when. Never: how a voice starts or ends.

import { effect } from '@preact/signals';
import type { CallLiveState } from '../../../shared/model/call-live.ts';

export const LOOK_MS = 300;
export const AGAIN_MS = 3_000;
export const PATIENCE_MS = 12_000;

type Call = Pick<CallLiveState, 'callId' | 'conversationId' | 'state' | 'agents'>;

export interface LiveComesDeps {
  /** Every running call's live state (reactive). */
  states: () => readonly Call[];
  meeting: (conversationId: string) => boolean;
  /** This device talks in the chat's voice conversation. */
  talks: (conversationId: string) => boolean;
  /** A start of this chat is on its way: what it becomes is not known yet. */
  starts: (conversationId: string) => boolean;
  ready: (conversationId: string, patient: boolean) => boolean;
  /** False: not now, ask again. */
  go: (conversationId: string, patient: boolean) => Promise<boolean>;
  now: () => number;
  every: (ms: number, fn: () => void) => () => void;
}

const hasAgent = (call: Call): boolean => call.agents.some((agent) => agent.role === 'in' || agent.role === 'listening');

/** Watches every call of this page; returns the function that ends it. */
export function watchLiveComes(deps: LiveComesDeps): () => void {
  let before = new Map<string, boolean>(); // call → an agent was in it
  const waiting = new Map<string, number>(); // call → since when its first agent is in it
  let stop: (() => void) | undefined;
  let going = false;
  let nextTry = 0;
  const rest = (): void => { if (!waiting.size) { stop?.(); stop = undefined; } };

  const look = (): void => {
    for (const [callId, since] of waiting) {
      const call = deps.states().find((one) => one.callId === callId);
      const starting = call !== undefined && deps.starts(call.conversationId);
      if (!call || call.state !== 'running' || !hasAgent(call) || (!starting && !deps.talks(call.conversationId))) { waiting.delete(callId); continue; }
      const patient = deps.now() - since < PATIENCE_MS;
      if (going || starting || deps.now() < nextTry || !deps.ready(call.conversationId, patient)) continue;
      going = true;
      void deps.go(call.conversationId, patient).catch(() => true).then((done) => {
        going = false;
        if (done) waiting.delete(callId); else nextTry = deps.now() + AGAIN_MS;
        rest();
      });
    }
    rest();
  };

  const end = effect(() => {
    const now = new Map<string, boolean>();
    for (const call of deps.states()) {
      if (call.state !== 'running' || !deps.meeting(call.conversationId)) continue;
      const has = hasAgent(call);
      now.set(call.callId, has);
      if (has && before.get(call.callId) === false) waiting.set(call.callId, deps.now());
    }
    before = now;
    if (waiting.size) stop ??= deps.every(LOOK_MS, look);
  });
  return () => { end(); waiting.clear(); rest(); };
}
