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
import { atRingingPc } from '../../calls/accepted-call.ts';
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
  live: (conversationId: string, onEnd: (reason?: string) => void, output: AudioContext | null, callId?: string, there?: boolean) => Promise<void>;
  realtime: (conversationId: string, onEnd: (reason?: string) => void, output: AudioContext | null, callId?: string, there?: boolean) => Promise<void>;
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
  live: (conversationId, onEnd, output, callId, there) => startLive(conversationId, onEnd, output, callId, undefined, there),
  realtime: (conversationId, onEnd, output, callId, there) => startRealtime(conversationId, onEnd, undefined, output, callId, there),
  realtimeOn: () => settings.peek()?.voice?.realtime === 'auto',
  voice: startVoice,
  miss: reportMiss,
  error: toastError,
  move: atRingingPc,
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Starts the chat's voice mode from the tap; `callId`: the call it takes (`there`: a ring, answered on the PC that rang). */
export async function startCall(conversationId: string, callId?: string, deps: TalkDeps = DEPS, there = false): Promise<void> {
  if (iosStoreTextOnly()) throw new Error('Voice calls are unavailable in this app.');
  await talk(conversationId, callId, deps, deps.prepare(), there && callId !== undefined); // inside the tap: mobile browsers keep a later output suspended
}

/** How often one answer asks the PC that rang, in all (the app moves the page between the tries, or the link comes back), and the pause between them. */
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
 * the start is asked again; a connection that broke under the ask is asked again too. `asked` counts the asks of this one answer
 * over all its starts – the voice conversation that takes over after a failed live or realtime start gets no second round. After
 * RING_TRIES it is answered where the page is, as before (a call that is answered still beats one that is not); any other refusal (the call ended …) is the start's
 * own. Without the app – a browser, an older app, the iPhone – nothing is asked `there`.
 */
async function atTheRingingPc(deps: TalkDeps, callId: string, asked: { times: number }, start: (there: boolean) => Promise<void>): Promise<void> {
  while (asked.times < RING_TRIES) {
    asked.times++;
    try { return await start(true); } catch (error) {
      const rang = error instanceof RpcError ? error.data.details?.['rang'] : undefined;
      if (typeof rang !== 'string' && !connectionFailure(error)) throw error;
      if (asked.times >= RING_TRIES) break;
      if (typeof rang === 'string') await deps.move(rang, callId);
      await deps.pause(RING_RETRY_MS);
    }
  }
  return start(false);
}

/** startCall from the point where the audio output exists. */
async function talk(conversationId: string, callId: string | undefined, deps: TalkDeps, output: AudioContext | null, there = false): Promise<void> {
  liveMiss.value = null;
  const asked = { times: 0 };
  const ring = (start: (here: boolean) => Promise<void>) => there && callId !== undefined ? atTheRingingPc(deps, callId, asked, start) : start(false);
  // The voice conversation takes the ring itself (without `there`): a ring no start answered yet is asked on the PC that rang first.
  const askRing = async () => {
    if (!there || !callId) return;
    await ring(async (here) => { if (here) await deps.call('calls.start', { conversationId, callId, there: true }); });
  };
  // when the media leg cannot connect, the voice conversation takes the call it opened (the runtime started the free voice for it)
  const live = await deps.engine(conversationId);
  // 3.1.100: the free voice never takes over in silence – the live voice's miss is said in the call first
  let miss = live && 'miss' in live ? live.miss : undefined;
  const free = (id?: string) => { if (miss) deps.miss(conversationId, miss, id); return deps.voice(conversationId, id); };
  if (live && 'engine' in live) {
    try {
      await ring((here) => deps.live(conversationId, (reason) => {
        if (!reason || reason === TAKEN_OVER) return; // the call ended, or goes on on another device
        deps.error(new Error(reason), 'Live voice ended');
        void deps.voice(conversationId); // the call goes on in the chat's voice conversation
      }, output, callId, here));
    } catch (error) {
      deps.discard(output);
      miss = { engine: live.engine, why: (error as Error)?.message || 'the live voice did not connect' };
      await free(error instanceof LiveFailed ? error.callId : callId);
    }
    return;
  }
  if (!deps.realtimeOn()) { deps.discard(output); await askRing(); await free(callId); return; }
  try {
    await ring((here) => deps.realtime(conversationId, (reason) => {
      if (reason === TAKEN_OVER) return; // B-081: the call goes on on another device
      if (reason) deps.error(new Error(reason), 'Realtime voice ended');
      void deps.voice(conversationId); // the call goes on in the chat's voice conversation
    }, output, callId, here));
  } catch {
    deps.discard(output);
    await askRing();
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
