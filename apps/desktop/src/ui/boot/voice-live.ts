// The page's "voice is live" (owner 19.11.2026: "wenn ich transkribiere anfange und dann zu einer anderen App switche,
// dass dann das Transkribieren weitergeht. Egal ob auf Handy oder PC"): true while a call (realtime voice), a voice
// conversation, a dictation/transcription take or a recording of this page holds the microphone. boot/desktop.ts feeds it the page's
// signals and reports it: the desktop window over the bridge (voiceLive – main keeps a hidden window's page at full
// speed), the Android app over the native port ({t:'voice.live', on, kind: 'call' | 'dictation', connected, starting, held} – the app keeps
// the page and the microphone running in the background; `connected` once a call's voice is up and the PC has answered its start, so a
// call from the phone bubble can step back behind the person's app; `held`: the chat of a live voice, whose session one PC holds – after a link
// break the app brings the page back to that PC, relay/PcLinks.java; sent on change, when a port arrives and when the page shows again).
// 7.1.13: the app hears of a call from its tap on, before any voice: its start may wait for a broken link, and a hang-up on the
// phone's bubble or its call notice must reach it. `starting` says that no voice is there yet: the app takes the phone's sound
// (other sound pauses, call mode, loudspeaker) only when the word goes, and it does not come back within that start. The desktop
// window and the floating bubble still follow the voice itself, the window also a stopped take until its words are there (boot/desktop.ts).
// Beside it the call the page holds, as the floating bubble shows it (bubbleCall).
// Owns: the rule what counts as live, which chat is the call, and reporting both on change. Never: starts or stops
// voice, or reads the page's stores itself (the sources come in).

import { computed, effect, type ReadonlySignal } from '@preact/signals';
import type { BubbleCall } from '../../shared/api/desktop.ts';

/** One chat talking on this page (lib/shell-state.ts VoiceChat). */
export interface TalkingChat { conversationId: string; listening?: boolean; phase?: string }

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
  /** The chat whose call starts now (chat/call/start-turn.ts startingChat). */
  starting?: ReadonlySignal<string | null>;
  /** 7.1.30: the chat whose call goes on while its next voice starts (start-turn.ts goesOnIn): still that call, only no live voice holds it (`held`). */
  goesOn?: ReadonlySignal<string | null>;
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

/** A call whose voice is up: the realtime call past its connecting, else a conversation whose start the PC has answered. The app
 *  steps back on it, and a page behind another app may ask slowly: the question for the call has to be through by then (7.1.13). */
export function callConnected(facts: VoiceFacts, phase?: CallPhase): boolean {
  return facts.realtime !== null ? phase !== 'connecting' : facts.chats.some((chat) => chat.phase !== 'starting');
}

/** The chat whose call the page holds: realtime voice's, else the listening conversation's, else the first one's. */
export function callChat(facts: VoiceFacts): string | null {
  return facts.realtime ?? facts.chats.find((chat) => chat.listening)?.conversationId ?? facts.chats[0]?.conversationId ?? null;
}

/** "Voice live", what the Android app hears of it (`kind`: a call from its tap on; `starting`: it has no voice yet), whether a call is connected, and the bubble's
 *  call (as JSON, 'null' without one – a string, so an equal call is no change). */
export function voiceSignals(sources: VoiceSources): { live: ReadonlySignal<boolean>; kind: ReadonlySignal<'call' | 'dictation' | null>; connected: ReadonlySignal<boolean>; starting: ReadonlySignal<boolean>; held: ReadonlySignal<string | null>; call: ReadonlySignal<string> } {
  const facts = (): VoiceFacts => ({ dictation: sources.dictation.value, chats: sources.chats.value, realtime: sources.realtime.value ?? sources.goesOn?.value ?? null });
  // 7.1.19: the chat that starts and already had a voice in this start. Its live voice failed and the voice conversation comes next: still
  // one call, so the phone keeps its sound and the earpiece the person chose. Another chat's start is another call.
  let spoke: string | null = null;
  return {
    live: computed(() => isVoiceLive(facts())),
    kind: computed(() => (sources.starting?.value ? 'call' : voiceKind(facts()))),
    connected: computed(() => callConnected(facts(), sources.phase?.value)),
    starting: computed(() => {
      const chat = sources.starting?.value ?? null;
      const now = facts();
      if (chat !== spoke) spoke = null;
      if (chat && (now.realtime === chat || now.chats.some((talk) => talk.conversationId === chat))) spoke = chat;
      return !!chat && !spoke && voiceKind(now) !== 'call';
    }),
    held: sources.realtime,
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

/** The app's message: {t:'voice.live', on} with the kind while live, `connected` for a call whose voice is up, `starting` for one that has none yet and `held` for a live voice (its chat). */
export function liveMessage(kind: 'call' | 'dictation' | null, connected = false, held: string | null = null, starting = false): { t: 'voice.live'; on: boolean; kind?: 'call' | 'dictation'; connected?: true; starting?: true; held?: string } {
  if (!kind) return { t: 'voice.live', on: false };
  return { t: 'voice.live', on: true, kind, ...(kind === 'call' && connected ? { connected } : {}), ...(kind === 'call' && starting ? { starting } : {}), ...(kind === 'call' && held ? { held } : {}) };
}

/** The Android app: voice.live on every change, and the state now whenever a (new) port arrives or the page shows again. */
export function reportToApp(
  kind: ReadonlySignal<'call' | 'dictation' | null>,
  native: { send(msg: ReturnType<typeof liveMessage>): boolean; onPort(fn: () => void): () => void; onVisible?(fn: () => void): () => void },
  connected?: ReadonlySignal<boolean>,
  held?: ReadonlySignal<string | null>,
  starting?: ReadonlySignal<boolean>,
): () => void {
  const tell = () => { native.send(liveMessage(kind.peek(), connected?.peek(), held?.peek(), starting?.peek())); };
  const off = native.onPort(tell);
  const offVisible = native.onVisible?.(tell) ?? (() => undefined);
  let first = true;
  const stop = effect(() => {
    void kind.value;
    void connected?.value;
    void held?.value;
    void starting?.value;
    if (first) { first = false; return; } // the port's arrival tells the first state
    tell();
  });
  return () => { off(); offVisible(); stop(); };
}
