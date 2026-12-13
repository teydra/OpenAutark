// The page's "voice is live" (owner 19.11.2026: "wenn ich transkribiere anfange und dann zu einer anderen App switche,
// dass dann das Transkribieren weitergeht. Egal ob auf Handy oder PC"): true while a call (realtime voice), a voice
// conversation, a dictation/transcription take or a recording of this page holds the microphone. boot/desktop.ts feeds it the page's
// signals and reports it: the desktop window over the bridge (voiceLive – main keeps a hidden window's page at full
// speed), the Android app over the native port ({t:'voice.live', on, kind: 'call' | 'dictation', connected} – the app keeps
// the page and the microphone running in the background; `connected` once a call's voice is up, so a call from the phone
// bubble can step back behind the person's app; sent on change, when a port arrives and when the page shows again).
// Beside it the call the page holds, as the floating bubble shows it (bubbleCall).
// Owns: the rule what counts as live, which chat is the call, and reporting both on change. Never: starts or stops
// voice, or reads the page's stores itself (the sources come in).

import { computed, effect, type ReadonlySignal } from '@preact/signals';
import type { BubbleCall } from '../../shared/api/desktop.ts';

/** One chat talking on this page (lib/shell-state.ts VoiceChat). */
export interface TalkingChat { callId?: string; conversationId: string; listening?: boolean }

/** What the page's voice is made of right now (`dictation`: a dictated or recorded take). */
export interface VoiceFacts { dictation: boolean; chats: readonly TalkingChat[]; realtime: string | null }

/** The realtime call's phase (chat/call/realtime-call.ts realtimePhase). */
export type CallPhase = 'connecting' | 'listening' | 'speaking';

/** The page's signals behind the facts, and a chat's title for the bubble. */
export interface VoiceSources {
  dictation: ReadonlySignal<boolean>;
  chats: ReadonlySignal<readonly TalkingChat[]>;
  realtime: ReadonlySignal<string | null>;
  phase?: ReadonlySignal<CallPhase>;
  realtimeCallId?: ReadonlySignal<string | null>;
  title(conversationId: string): string;
}

/** Any take, conversation or realtime call holds the microphone. */
export function isVoiceLive(facts: VoiceFacts): boolean {
  return facts.dictation || facts.chats.length > 0 || facts.realtime !== null;
}

/** What is live: a call (realtime voice or a conversation) before a dictation; null when nothing is. */
export function voiceKind(facts: VoiceFacts): 'call' | 'dictation' | null {
  if (facts.realtime !== null || facts.chats.length > 0) return 'call';
  return facts.dictation ? 'dictation' : null;
}

/** A call whose voice is up: the realtime call past its connecting, else a running conversation. */
export function callConnected(facts: VoiceFacts, phase?: CallPhase): boolean {
  return facts.realtime !== null ? phase !== 'connecting' : facts.chats.length > 0;
}

/** The chat whose call the page holds: realtime voice's, else the listening conversation's, else the first one's. */
export function callChat(facts: VoiceFacts): string | null {
  return facts.realtime ?? facts.chats.find((chat) => chat.listening)?.conversationId ?? facts.chats[0]?.conversationId ?? null;
}

/** "Voice live", what kind, whether a call is connected, and the bubble's call (as JSON, 'null' without one – a string,
 *  so an equal call is no change). */
export function voiceSignals(sources: VoiceSources): { live: ReadonlySignal<boolean>; kind: ReadonlySignal<'call' | 'dictation' | null>; connected: ReadonlySignal<boolean>; call: ReadonlySignal<string>; callIds: ReadonlySignal<string> } {
  const facts = (): VoiceFacts => ({ dictation: sources.dictation.value, chats: sources.chats.value, realtime: sources.realtime.value });
  return {
    live: computed(() => isVoiceLive(facts())),
    kind: computed(() => voiceKind(facts())),
    connected: computed(() => callConnected(facts(), sources.phase?.value)),
    // Focus and phase changes leave the same set. A call ending during another must reach the app.
    callIds: computed(() => {
      const ids = sources.chats.value.flatMap((chat) => chat.callId ? [chat.callId] : []);
      const realtime = sources.realtimeCallId?.value;
      if (realtime) ids.push(realtime);
      return JSON.stringify(ids.sort());
    }),
    call: computed(() => {
      const id = callChat(facts());
      return id ? JSON.stringify({ conversationId: id, title: sources.title(id) } satisfies BubbleCall) : 'null';
    }),
  };
}

/** Reports `value` now and on every change; returns the stop. */
export function follow<T>(value: ReadonlySignal<T>, report: (value: T) => void): () => void {
  return effect(() => {
    const now = value.value;
    try { report(now); } catch { /* the other side is gone: the next change tries again */ }
  });
}

/** The app's message: {t:'voice.live', on} with the kind while live, and `connected` for a call whose voice is up. */
export function liveMessage(kind: 'call' | 'dictation' | null, connected = false): { t: 'voice.live'; on: boolean; kind?: 'call' | 'dictation'; connected?: true; callIds?: string[] } {
  if (!kind) return { t: 'voice.live', on: false };
  return kind === 'call' && connected ? { t: 'voice.live', on: true, kind, connected: true } : { t: 'voice.live', on: true, kind };
}

/** The Android app: voice.live on every change, and the state now whenever a (new) port arrives or the page shows again. */
export function reportToApp(
  kind: ReadonlySignal<'call' | 'dictation' | null>,
  native: { send(msg: ReturnType<typeof liveMessage>): boolean; onPort(fn: () => void): () => void; onVisible?(fn: () => void): () => void },
  connected?: ReadonlySignal<boolean>,
  callIds?: ReadonlySignal<string>,
): () => void {
  const tell = () => {
    const message = liveMessage(kind.peek(), connected?.peek());
    if (message.kind === 'call' && callIds) message.callIds = JSON.parse(callIds.peek()) as string[];
    native.send(message);
  };
  const off = native.onPort(tell);
  const offVisible = native.onVisible?.(tell) ?? (() => undefined);
  let first = true;
  const stop = effect(() => {
    void kind.value;
    void connected?.value;
    void callIds?.value;
    if (first) { first = false; return; } // the port's arrival tells the first state
    tell();
  });
  return () => { off(); offVisible(); stop(); };
}
