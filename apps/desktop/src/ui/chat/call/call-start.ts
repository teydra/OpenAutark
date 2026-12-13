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

import { TAKEN_OVER, type CallStart } from '../../../shared/model/call.ts';
import { atRingingPc } from '../../calls/accepted-call.ts';
import { MicrophoneFailure } from '../../lib/microphone.ts';
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { rpc } from '../../lib/rpc.ts';
import { connectionFailure, RpcError } from '../../lib/rpc-error.ts';
import { nativeCan } from '../../pwa/native-port.ts';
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
  /** `there` (21.1.69): the start asks the PC that rang (calls.start / calls.realtimeOpen `there`); that PC may refuse it, naming the one that rang (details.rang). */
  live: (conversationId: string, onEnd: (reason?: string) => void, output: AudioContext | null, target?: string | CallStart, there?: boolean) => Promise<void>;
  realtime: TalkDeps['live'];
  realtimeOn: () => boolean;
  voice: typeof startVoice;
  miss: typeof reportMiss;
  error: typeof toastError;
  /** The app puts the phone's page on the PC that rang (true: it rides it now). */
  move: typeof atRingingPc;
  pause: (ms: number) => Promise<void>;
}

const DEPS: TalkDeps = {
  call: (...args) => rpc.call(...args),
  prepare: prepareRealtimeOutput,
  discard: discardRealtimeOutput,
  engine: (conversationId) => liveEngine(conversationId),
  live: (conversationId, onEnd, output, target, there) => startLive(conversationId, onEnd, output, target, undefined, there),
  realtime: (conversationId, onEnd, output, target, there) => startRealtime(conversationId, onEnd, undefined, output, target, there),
  realtimeOn: () => settings.peek()?.voice?.realtime === 'auto',
  voice: startVoice,
  miss: reportMiss,
  error: toastError,
  move: (pc) => atRingingPc(pc),
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Starts the chat's voice mode from the tap; `callId`: the call it takes (`there`: a ring, answered on the PC that rang). */
export async function startCall(conversationId: string, callId?: string, deps: TalkDeps = DEPS, there = false): Promise<void> {
  if (iosStoreTextOnly()) throw new Error('Voice calls are unavailable in this app.');
  await talk(conversationId, callId, deps, deps.prepare(), there && callId !== undefined); // inside the tap: mobile browsers keep a later output suspended
}

/** How often the page asks the PC that rang (the app moves it between the tries, or the link comes back), and the pause between them. */
export const RING_TRIES = 4;
export const RING_RETRY_MS = 1000;

/** B-081: answers the ring `callId` from the tap: on the PC that rang (below) when the app can take the page there, then like any start. */
export function answerRing(conversationId: string, callId: string, deps: TalkDeps = DEPS): Promise<void> {
  return startCall(conversationId, callId, deps, nativeCan('callPc'));
}

/**
 * 21.1.69: only the PC that rang holds the call live (its agent speaks there, its call.say reaches it), and the phone's page may
 * be on another PC of the person – or its link flaps just as the person accepts. With the Android app, which moves the page
 * (accepted-call.ts atRingingPc), the start that answers the ring – the real one (calls.start, calls.realtimeOpen), so the AI's
 * opening line stays with the voice that speaks it – asks the PC the page is on with `there`; a PC that did not ring refuses,
 * naming the one that did (details.rang), the app moves the page there – it keeps it there for a minute, across a link flap – and
 * the start is asked again; a connection that broke under the ask is asked again too. After RING_TRIES it is answered where the
 * page is, as before (a call that is answered still beats one that is not); any other refusal (the call ended …) is the start's
 * own. Without the app – a browser, an older app, the iPhone – nothing is asked `there`.
 */
async function atTheRingingPc(deps: TalkDeps, start: (there: boolean) => Promise<void>): Promise<void> {
  for (let tried = 1; ; tried++) {
    try { return await start(true); } catch (error) {
      const rang = error instanceof RpcError ? error.data.details?.['rang'] : undefined;
      if (typeof rang !== 'string' && !connectionFailure(error)) throw error;
      if (tried >= RING_TRIES) return start(false);
      if (typeof rang === 'string') await deps.move(rang);
      await deps.pause(RING_RETRY_MS);
    }
  }
}

/** Only a new call or an explicit join beside its holder needs undoing when the conversation cannot start. */
async function conversation(deps: TalkDeps, conversationId: string, answerId?: string, started?: CallStart, leaveJoined = false): Promise<void> {
  let active = false;
  try { active = await deps.voice(conversationId, answerId, started); }
  finally {
    if (!active && started && (started.opened || (leaveJoined && started.joined))) {
      await deps.call('calls.end', { callId: started.callId }).catch(() => undefined);
    }
  }
}

/** A ring still needs an answer. Join already has the attachment that every engine must use. */
async function talk(conversationId: string, target: string | CallStart | undefined, deps: TalkDeps, output: AudioContext | null, there = false): Promise<void> {
  liveMiss.value = null;
  const answerId = typeof target === 'string' ? target : undefined;
  let started = typeof target === 'object' ? target : undefined;
  const ring = (start: (here: boolean) => Promise<void>) => there ? atTheRingingPc(deps, start) : start(false);
  // Keep the ringing PC's answer. Only an unanswered ring still needs a start in the conversation.
  const askRing = async () => {
    if (!there || !answerId) return;
    await ring(async (here) => { if (here) started = await deps.call('calls.start', { conversationId, callId: answerId, there: true }); });
  };
  // when the media leg cannot connect, the voice conversation takes the call it opened (the runtime started the free voice for it)
  const live = await deps.engine(conversationId);
  // 3.1.100: the free voice never takes over in silence – the live voice's miss is said in the call first
  let miss = live && 'miss' in live ? live.miss : undefined;
  const free = () => {
    if (miss) deps.miss(conversationId, miss, started?.callId ?? answerId);
    return conversation(deps, conversationId, answerId, started);
  };
  if (live && 'engine' in live) {
    try {
      await ring((here) => deps.live(conversationId, (reason) => {
        if (!reason || reason === TAKEN_OVER) return; // the call ended, or goes on on another device
        deps.error(new Error(reason), 'Live voice ended');
        void deps.voice(conversationId, undefined, started);
      }, output, target, here));
    } catch (error) {
      deps.discard(output);
      if (error instanceof MicrophoneFailure) throw error.cause;
      miss = { engine: live.engine, why: (error as Error)?.message || 'the live voice did not connect' };
      if (error instanceof LiveFailed) started = error.started;
      await free();
    }
    return;
  }
  if (!deps.realtimeOn()) { deps.discard(output); await askRing(); await free(); return; }
  try {
    await ring((here) => deps.realtime(conversationId, (reason) => {
      if (reason === TAKEN_OVER) return; // B-081: the call goes on on another device
      if (reason) deps.error(new Error(reason), 'Realtime voice ended');
      void deps.voice(conversationId, undefined, started);
    }, output, target, here));
  } catch (error) {
    deps.discard(output);
    if (error instanceof MicrophoneFailure) throw error.cause;
    if (error instanceof RpcError && error.code === 'conflict' && error.message === TAKEN_OVER) return;
    await askRing();
    await free(); // no realtime model here (or it failed): the voice conversation
  }
}

/** Owner 19.11.2026 / 3.1.182: this device joins the running call, then talks in it – with the call's voice when it holds it now. */
export async function joinCall(conversationId: string, callId: string, deps: TalkDeps = DEPS): Promise<void> {
  if (iosStoreTextOnly()) throw new Error('Voice calls are unavailable in this app.');
  const output = deps.prepare(); // inside the tap, before the runtime's answer
  let started: CallStart;
  try { started = await deps.call('calls.start', { conversationId, callId }); } catch (error) { deps.discard(output); throw error; }
  // It holds the call's audio and the runtime names a live or realtime voice: it talks like any start (talk() asks which
  // voice this device can open now, and says a miss). Else – beside another person's device, or the free voice named (a
  // free-voice call never gets a live leg) – the voice conversation.
  if (!started.joined && started.voice && started.voice.transport !== 'device-speech') { await talk(conversationId, started, deps, output); return; }
  deps.discard(output);
  await conversation(deps, conversationId, undefined, started, true);
}
