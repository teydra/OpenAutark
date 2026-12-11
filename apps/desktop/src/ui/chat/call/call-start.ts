// How this device comes to talk in a chat's call – one path for starting and answering it, and joining it:
// Calls rebuilt P4b: when Auto's engine runs on WebRTC (calls.engines) the call starts on this device's media leg
// (realtime-call.ts startLive); else, with settings.voice.realtime 'auto', realtime voice; when either cannot start, or ends
// by itself, the chat's voice conversation takes over (composer/voice.ts startVoice). A part that ends because another
// device took the call (TAKEN_OVER) ends quietly: no fallback, no error.
// 3.1.182 (owner 10.12.2026: no "Move call here" – every device just joins): Join is the one way into a running call. The
// runtime's answer says what this device carries: it holds the call's audio (no `joined` – the person's own call came here
// with its voice, runtime/calls/call-attach.ts, or this device held it already) → it talks like any start, so a live voice
// stays live; a microphone that fails here shows its error and the call stays – the device it came from is out already, so
// ending it would end it for everyone. Beside another person's device (`joined`) it talks with the voice conversation, never
// a second voice of the call; when that cannot start, it leaves again. The same rule in a 1:1, a group and a room.
// Owns: those paths. Never: the buttons (CallHeader.tsx), the voice loop (voice.ts) or realtime audio (realtime-call.ts).

import { TAKEN_OVER } from '../../../shared/model/call.ts';
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { rpc } from '../../lib/rpc.ts';
import { settings } from '../../lib/store.ts';
import { toastError } from '../../lib/toasts.ts';
import { startVoice } from '../composer/voice.ts';
import { discardRealtimeOutput, LiveFailed, liveEngine, liveMiss, prepareRealtimeOutput, reportMiss, startLive, startRealtime } from './realtime-call.ts';

/** What the paths reach for (the tests script it). */
export interface TalkDeps {
  call: typeof rpc.call;
  prepare: typeof prepareRealtimeOutput;
  discard: typeof discardRealtimeOutput;
  engine: (conversationId: string) => ReturnType<typeof liveEngine>;
  live: (conversationId: string, onEnd: (reason?: string) => void, output: AudioContext | null, callId?: string) => Promise<void>;
  realtime: (conversationId: string, onEnd: (reason?: string) => void, output: AudioContext | null, callId?: string) => Promise<void>;
  realtimeOn: () => boolean;
  voice: typeof startVoice;
  miss: typeof reportMiss;
  error: typeof toastError;
}

const DEPS: TalkDeps = {
  call: (...args) => rpc.call(...args),
  prepare: prepareRealtimeOutput,
  discard: discardRealtimeOutput,
  engine: (conversationId) => liveEngine(conversationId),
  live: (conversationId, onEnd, output, callId) => startLive(conversationId, onEnd, output, callId),
  realtime: (conversationId, onEnd, output, callId) => startRealtime(conversationId, onEnd, undefined, output, callId),
  realtimeOn: () => settings.peek()?.voice?.realtime === 'auto',
  voice: startVoice,
  miss: reportMiss,
  error: toastError,
};

/** Starts the chat's voice mode from the tap; `callId`: the call it takes; `first` runs once the audio output exists. */
export async function startCall(conversationId: string, callId?: string, deps: TalkDeps = DEPS, first?: () => Promise<unknown>): Promise<void> {
  if (iosStoreTextOnly()) throw new Error('Voice calls are unavailable in this app.');
  await talk(conversationId, callId, deps, deps.prepare(), first); // inside the tap: mobile browsers keep a later output suspended
}

/** startCall from the point where the audio output exists. */
async function talk(conversationId: string, callId: string | undefined, deps: TalkDeps, output: AudioContext | null, first?: () => Promise<unknown>): Promise<void> {
  liveMiss.value = null;
  if (first) {
    try { await first(); } catch (error) { deps.discard(output); throw error; }
  }
  // when the media leg cannot connect, the voice conversation takes the call it opened (the runtime started the free voice for it)
  const live = await deps.engine(conversationId);
  // 3.1.100: the free voice never takes over in silence – the live voice's miss is said in the call first
  let miss = live && 'miss' in live ? live.miss : undefined;
  const free = (id?: string) => { if (miss) deps.miss(conversationId, miss, id); return deps.voice(conversationId, id); };
  if (live && 'engine' in live) {
    try {
      await deps.live(conversationId, (reason) => {
        if (!reason || reason === TAKEN_OVER) return; // the call ended, or goes on on another device
        deps.error(new Error(reason), 'Live voice ended');
        void deps.voice(conversationId); // the call goes on in the chat's voice conversation
      }, output, callId);
    } catch (error) {
      deps.discard(output);
      miss = { engine: live.engine, why: (error as Error)?.message || 'the live voice did not connect' };
      await free(error instanceof LiveFailed ? error.callId : callId);
    }
    return;
  }
  if (!deps.realtimeOn()) { deps.discard(output); await free(callId); return; }
  try {
    await deps.realtime(conversationId, (reason) => {
      if (reason === TAKEN_OVER) return; // B-081: the call goes on on another device
      if (reason) deps.error(new Error(reason), 'Realtime voice ended');
      void deps.voice(conversationId); // the call goes on in the chat's voice conversation
    }, output, callId);
  } catch {
    deps.discard(output);
    await free(callId); // no realtime model here (or it failed): the voice conversation
  }
}

/** Owner 19.11.2026 / 3.1.182: this device joins the running call, then talks in it – with the call's voice when it holds it now. */
export async function joinCall(conversationId: string, callId: string, deps: TalkDeps = DEPS): Promise<void> {
  if (iosStoreTextOnly()) throw new Error('Voice calls are unavailable in this app.');
  const output = deps.prepare(); // inside the tap, before the runtime's answer
  let started: Awaited<ReturnType<TalkDeps['call']>>;
  try { started = await deps.call('calls.start', { conversationId, callId }); } catch (error) { deps.discard(output); throw error; }
  // It holds the call's audio and the runtime names a live or realtime voice: it talks like any start (talk() asks which
  // voice this device can open now, and says a miss). Else – beside another person's device, or the free voice named (a
  // free-voice call never gets a live leg) – the voice conversation.
  if (!started.joined && started.voice && started.voice.transport !== 'device-speech') { await talk(conversationId, callId, deps, output); return; }
  deps.discard(output);
  // a device that holds the call is not "joined": it never ends the call from here (that would end it for everyone)
  if (!(await deps.voice(conversationId)) && started.joined) await deps.call('calls.end', { callId }).catch(() => undefined);
}
