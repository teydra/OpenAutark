// How this device comes to talk in a chat's call – one path for starting, answering and joining it: when Auto's engine runs on
// WebRTC the call starts on this device's media leg (realtime-call.ts startLive); else, with settings.voice.realtime 'auto',
// realtime voice; when either cannot start, or ends by itself, the chat's voice conversation takes over (composer/voice.ts).
// A part that ends because another device took the call (TAKEN_OVER) ends quietly; one whose PC is gone (CALL_LOST) says so,
// and no other voice opens the microphone again. When the call itself ended (its voice hung up), nothing goes on; when only the
// voice left a meeting (VOICE_LEFT), this device stays in it with the voice conversation, and nothing is shown.
// Join is the one way into a running call. It opens this device's microphone before it asks: the PC's answer brings the person's
// sound here and quiets the device that had it, so a device that cannot hear them asks for nothing, says why, and the other one talks
// on (7.1.16). In a meeting the person's second device comes in quietly instead, before any microphone opens (3.1.86, quiet-here.ts):
// Join there once more is what brings the sound. When this device now holds the call's audio (no `joined`), it talks like any start. Beside another person's device (`joined`) it talks
// with the voice conversation, never a second voice of the call; when that cannot start, it leaves again. A Call that finds the
// chat's call held by another person's device does the same (LiveFailed `beside`); while the person's own other device has their
// sound (`own`), nothing opens here: the call goes on there, and Join brings it.
// A hang-up or a newer start ends a start that is still on its way (start-turn.ts): no voice of it opens, and a call the PC
// opened or took for it is left; one that may have opened it, its answer lost with the connection, too. A ring it was to answer
// and nobody took is declined, or its card would come back.
// 7.1.13: a short break of the link under a start does not end it: its questions are asked again (lost-pc.ts startThroughBreak),
// for START_ASK_MS in all; into a call that rings or runs already for DROP_GRACE_MS, as long as a PC keeps a device whose link is down.
// A link that stays away ends it, and the person reads it; no other voice is tried, it would not get through either.
// 7.1.30: the voice conversation that goes on with a call whose live voice ended is a start of its own (goOn): a hang-up reaches it,
// the call stays shown and Mute as it is, and when no voice comes this device leaves the call.
// Owns: those paths. Never: the buttons (CallHeader.tsx), the voice loop (voice.ts) or realtime audio (realtime-call.ts).

import { CALL_ENDED, TAKEN_OVER } from '../../../shared/model/call.ts';
import { DROP_GRACE_MS } from '../../../shared/model/call-share.ts';
import { VOICE_LEFT } from '../../../shared/model/call-voice-keys.ts';
import { isMeeting } from '../../../shared/model/meeting.ts';
import { CALL_LOST, VoiceTargetChanged } from '../../../shared/voice/conversation-parts.ts';
import { atRingingPc } from '../../calls/accepted-call.ts';
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { microphoneProblem } from '../../lib/dictation-notes.ts';
import { openMicrophone } from '../../lib/microphone.ts';
import { localAuthor } from '../../lib/draft-author.ts';
import { rpc } from '../../lib/rpc.ts';
import { connectionFailure, RpcError } from '../../lib/rpc-error.ts';
import { nativeCan } from '../../pwa/native-port.ts';
import { conversationMap, settings } from '../../lib/store.ts';
import { clearCallEnded, toastError } from '../../lib/toasts.ts';
import { startVoice } from '../composer/voice.ts';
import { leaveCall, startError, startThroughBreak } from './lost-pc.ts';
import { callTarget, forCall, type CallTarget } from './call-target.ts';
import { stayIn } from './quiet-here.ts';
import { notQuiet, quietHere, sitQuiet } from './quiet-state.ts';
import { browserDeps, browserMediaDeps, discardRealtimeOutput, leaveLost, leaveUnheld, LiveFailed, liveEngine, liveMiss, prepareRealtimeOutput, reportMiss, startLive, startRealtime, talking, unmuteUnheld, type VoiceEnd } from './realtime-call.ts';
import { inTurn, START_ASK_MS, startingChat, startsNow, whileOpening, type Still } from './start-turn.ts';
import { staying } from './stay.ts';

/** What the paths reach for (the tests script it). */
export interface TalkDeps {
  chatRef?: string;
  call: typeof rpc.call;
  prepare: typeof prepareRealtimeOutput;
  discard: typeof discardRealtimeOutput;
  engine: (conversationId: string) => ReturnType<typeof liveEngine>;
  /** `there` (21.1.69): the start asks the PC that rang (calls.start / calls.realtimeOpen `there`); that PC may refuse it, naming the one that rang (details.rang). */
  live: (conversationId: string, onEnd: VoiceEnd, output: AudioContext | null, callId?: string, there?: boolean) => Promise<void>;
  realtime: (conversationId: string, onEnd: VoiceEnd, output: AudioContext | null, callId?: string, there?: boolean) => Promise<void>;
  realtimeOn: () => boolean;
  voice: typeof startVoice;
  /** Opens this device's microphone and does nothing with it; throws when it cannot. */
  microphone: () => Promise<{ close(): void }>;
  miss: typeof reportMiss;
  error: typeof toastError;
  /** The app puts the phone's page on the PC that rang (true: it rides it now). */
  move: typeof atRingingPc;
  pause: (ms: number) => Promise<void>;
}

function browserTalk(target: CallTarget): TalkDeps {
  const { chatRef, author } = target;
  const call = forCall(target, (...args) => rpc.call(...args));
  const held = staying(call);
  return {
    chatRef,
    call: held,
    prepare: prepareRealtimeOutput,
    discard: discardRealtimeOutput,
    engine: (conversationId) => liveEngine(conversationId, call),
    live: (id, onEnd, output, callId, there) => startLive(id, onEnd, output, callId, { ...browserMediaDeps(output), call: held }, there, target),
    realtime: (id, onEnd, output, callId, there) => startRealtime(id, onEnd, { ...browserDeps, call }, output, callId, there, target),
    realtimeOn: () => settings.peek()?.voice?.realtime === 'auto',
    voice: (id, callId, goesOn) => author === localAuthor() ? startVoice(id, callId, goesOn, chatRef, target.roomPublished) : Promise.resolve(false),
    microphone: async () => {
      const problem = microphoneProblem();
      if (problem) throw new Error(problem);
      return openMicrophone(undefined, { call: true });
    },
    miss: (id, miss, callId) => reportMiss(id, miss, callId, call),
    error: toastError,
    move: (pc) => atRingingPc(pc),
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** Capture before any meeting navigation or ring state change. All three paths keep this same target through retries. */
export function boundTalk(conversationId: string, chatRef: string): TalkDeps {
  const target = callTarget(conversationId);
  if (!chatRef || target.chatRef !== chatRef) throw new Error('The chosen chat changed. Please ask again.');
  return browserTalk(target);
}

/** Starts the chat's voice mode from the tap; `callId`: the call it takes (`there`: a ring, answered on the PC that rang). */
export async function startCall(conversationId: string, callId?: string, deps: TalkDeps = browserTalk(callTarget(conversationId)), there = false, taken?: string): Promise<void> {
  clearCallEnded();
  const output = deps.prepare(); // inside the tap: mobile browsers keep a later output suspended
  await begun(conversationId, callId, deps, (still) => talk(conversationId, callId, deps, output, still, there && callId !== undefined, taken));
}

/** Talks in the call this device has just opened (calls/call-live-store.ts startScoped). When no voice starts here it leaves that call again: nobody would hear the person in it (7.1.19). */
export function startOpened(conversationId: string, callId: string, from: TalkDeps | CallTarget): Promise<void> {
  const deps = 'author' in from ? browserTalk(from) : from;
  return startCall(conversationId, callId, deps, false, callId);
}

/** Runs a start in its turn; one the link stayed away from ends in words, and the PC's side of it is left once the link is back.
 *  B-085: a call starts unmuted, however the last one ended. While it starts Mute is the person's: the voice that takes over from one that did not connect leaves it (7.1.30). */
async function begun(conversationId: string, callId: string | undefined, deps: TalkDeps, run: (still: Still) => Promise<void>): Promise<void> {
  unmuteUnheld();
  try {
    await inTurn(conversationId, run, callId === undefined ? START_ASK_MS : DROP_GRACE_MS);
    if (talking(conversationId)) notQuiet(conversationId); // the sound is here now
  } catch (error) {
    if (connectionFailure(error)) { notQuiet(conversationId); void leaveLost(deps.call, conversationId, callId, false, deps.chatRef); }
    throw startError(error);
  } finally { unmuteUnheld(); }
}

/** How often one answer asks the PC that rang, in all (the app moves the page between the tries, or the link comes back), and the pause between them. */
export const RING_TRIES = 4;
export const RING_RETRY_MS = 1000;

/** B-081: answers the ring `callId` from the tap: on the PC that rang (below) when the app can take the page there, then like any start. */
export function answerRing(conversationId: string, callId: string, deps?: TalkDeps): Promise<void> {
  return startCall(conversationId, callId, deps, nativeCan('callPc'));
}

/**
 * 21.1.69: only the PC that rang holds the call live (its agent speaks there, its call.say reaches it), and the phone's page may
 * be on another PC of the person – or its link flaps just as the person accepts. With the phone app, which moves the page
 * (accepted-call.ts atRingingPc), the start that answers the ring – the real one (calls.start, calls.realtimeOpen), so the AI's
 * opening line stays with the voice that speaks it – asks the PC the page is on with `there`; a PC that did not ring refuses,
 * naming the one that did (details.rang), the app moves the page there – it keeps it there for a minute, across a link flap – and
 * the start is asked again; a connection that broke under the ask is asked again too. After RING_TRIES it is answered where the
 * page is, as before (a call that is answered still beats one that is not); any other refusal (the call ended …) is the start's
 * own. `asked` counts over all starts of one answer: the voice conversation that takes over from a failed one gets no second
 * round, the person has waited already. Once it is not `still` wanted, nothing more is asked. Without the app – a browser, an
 * older app – nothing is asked `there`.
 */
async function atTheRingingPc(deps: TalkDeps, asked: { times: number }, still: () => boolean, start: (there: boolean) => Promise<void>): Promise<void> {
  while (asked.times < RING_TRIES) {
    asked.times++;
    try { return await start(true); } catch (error) {
      const rang = error instanceof RpcError ? error.data.details?.['rang'] : undefined;
      if (!still() || (typeof rang !== 'string' && !connectionFailure(error))) throw error;
      if (asked.times >= RING_TRIES) break;
      if (typeof rang === 'string') await deps.move(rang);
      if (still()) await deps.pause(RING_RETRY_MS);
      if (!still()) throw error;
    }
  }
  return start(false);
}

/** startCall from the point where the audio output exists. `taken`: the call this device is in already; `kept`: by a Join, so it is not left when no voice starts here. */
async function talk(conversationId: string, callId: string | undefined, deps: TalkDeps, output: AudioContext | null, still: Still, there = false, taken?: string, kept = false): Promise<void> {
  liveMiss.value = null;
  const asked = { times: 0 };
  const ring = (start: (here: boolean) => Promise<void>) => there ? atTheRingingPc(deps, asked, still, start) : start(false);
  let opened = taken; // the call the PC opened or took for this start, with no voice in it yet
  const over = (error?: unknown) => {
    deps.discard(output);
    // refused when it rings no more: then somebody took it, or it is over
    if (!opened && callId && !startsNow(conversationId)) void deps.call('calls.decline', { callId }).catch(() => undefined);
    if (opened) leaveUnheld(deps.call, conversationId, opened, !still.hungUp());
    else if (connectionFailure(error)) void leaveLost(deps.call, conversationId, callId, still.hungUp(), deps.chatRef); // the last ask may not have gone out, but one before it
  };
  // The voice conversation takes the ring itself (without `there`): a ring no start answered yet is asked on the PC that rang first.
  // In the iPhone Store build no agent hears that voice (voice.ts startVoice): there the ring stays with the person's other devices.
  const askRing = async () => {
    if (!there || !callId || iosStoreTextOnly()) return;
    await ring(async (here) => { if (here) { await deps.call('calls.start', { conversationId, callId, there: true }); opened = callId; } });
  };
  // when the media leg cannot connect, the voice conversation takes the call it opened 
  let live: Awaited<ReturnType<TalkDeps['engine']>>;
  // A call that is there already – a ring, one opened for this start – is asked for once this device can hear the person: else the
  // ring would stop everywhere for a device that cannot talk (7.1.19). Closed again: the voice opens its own.
  const hears = callId !== undefined && !taken ? deps.microphone().then((microphone) => microphone.close()) : undefined;
  hears?.catch(() => undefined); // said below, after the engines' answer
  try { live = await deps.engine(conversationId); await hears; } catch (error) {
    over();
    if (still()) throw error;
    return;
  }
  if (!still()) { over(); return; }
  // Never in silence: a start with a call says the live voice's miss first. Without one it is said once the voice talks – this
  // person's sound may be on another device of theirs, then nothing opens here and no voice failed.
  let miss = live && 'miss' in live ? live.miss : undefined;
  const free = async (id?: string) => {
    const say = () => { if (miss) deps.miss(conversationId, miss, id); };
    if (id) say();
    if (await whileOpening(() => deps.voice(conversationId, id))) { if (!id) say(); return; }
    if (!still()) over();
    else if (opened && !kept) await leaveCall(deps.call, opened, true).catch(() => undefined); // no voice of this device: nobody would hear the person in it
  };
  const takeFree = async () => {
    try { await askRing(); } catch (error) { if (still()) throw error; over(error); return; }
    if (still()) await free(callId); else over(); // not `opened`: with an id it would take that call from the device that holds it by now
  };
  if (live && 'engine' in live) {
    try {
      await ring((here) => deps.live(conversationId, (reason) => {
        if (reason === TAKEN_OVER) stayIn(conversationId, callId);
        if (!reason || reason === TAKEN_OVER) return; // the call ended, or goes on on another device
        if (reason === CALL_LOST) { deps.error(new Error(reason), 'Call ended', true); return; }
        if (reason !== VOICE_LEFT) deps.error(new Error(reason), 'Live voice ended');
        return goOn(conversationId, deps, still);
      }, output, callId, here));
    } catch (error) {
      if (error instanceof LiveFailed) opened = error.callId;
      if (!still()) { over(error); return; }
      deps.discard(output);
      if (error instanceof VoiceTargetChanged) throw error;
      if (!(error instanceof LiveFailed) && connectionFailure(error)) throw error; // the link stayed away
      if (error instanceof LiveFailed && error.own) { deps.error(error, 'Conversation could not start'); return; } // still in the call, as before the tap
      if (error instanceof LiveFailed && error.beside) { await besideHolder(conversationId, error.callId, deps, still); return; }
      miss = { engine: live.engine, why: (error as Error)?.message || 'the live voice did not connect' };
      await free(opened ?? callId);
    }
    return;
  }
  if (!deps.realtimeOn()) { deps.discard(output); await takeFree(); return; }
  try {
    await ring((here) => deps.realtime(conversationId, (reason) => {
      if (reason === TAKEN_OVER) stayIn(conversationId, callId);
      if (reason === TAKEN_OVER || reason === CALL_ENDED) return; // the call goes on on another device, or is over
      if (reason && reason !== VOICE_LEFT) deps.error(new Error(reason), 'Realtime voice ended');
      return goOn(conversationId, deps, still);
    }, output, callId, here));
  } catch (error) {
    const own = error instanceof RpcError ? error.data.details?.['opened'] : undefined; // the call the PC opened for it (realtime/session.ts)
    if (typeof own === 'string') opened = own;
    if (!still()) { over(error); return; }
    deps.discard(output);
    if (error instanceof VoiceTargetChanged) throw error;
    await takeFree(); // no realtime model here (or it failed): the voice conversation
  }
}

/**
 * 7.1.30: the call goes on in the chat's voice conversation, its live voice (of the start `own`) ended. When none comes – it cannot
 * start, or the person ended it on its way – this device leaves the call: nobody would hear them in it. Another start on its way is
 * not overtaken: then the conversation starts beside it.
 */
function goOn(conversationId: string, deps: TalkDeps, own: Still): true {
  let hungUp = () => false;
  const voice = () => whileOpening(() => deps.voice(conversationId, undefined, true));
  const beside = startingChat.peek() !== null && !own();
  const talks = beside ? voice() : inTurn(conversationId, (still) => { hungUp = still.hungUp; return voice(); }, DROP_GRACE_MS, true);
  void talks.catch(() => false).then((here) => {
    if (here) return;
    unmuteUnheld();
    void leaveLost(deps.call, conversationId, undefined, hungUp(), deps.chatRef);
  });
  return true;
}

/**
 * The call goes on in a live voice, in place of the chat's voice conversation. A meeting opens without an agent, so nobody is there
 * a live voice could speak as; once one came in, it can. `handOver` ends the conversation here and names its call – nothing when a
 * line is under way. The engine is asked before that, so the person is without a voice only while the live one connects; Mute stays
 * as it is. When no live voice comes, the conversation takes the call back (talk). False: not now, ask again.
 */
export async function goLive(conversationId: string, handOver: () => string | undefined, deps: TalkDeps = browserTalk(callTarget(conversationId))): Promise<boolean> {
  if (startingChat.peek() !== null) return false;
  let live: Awaited<ReturnType<TalkDeps['engine']>>;
  try { live = await deps.engine(conversationId); } catch { return false; } // the link is away
  if (live && 'miss' in live) { deps.miss(conversationId, live.miss); return true; }
  if (!live && !deps.realtimeOn()) return true;
  const known: TalkDeps = { ...deps, engine: async () => live }; // one answer for the whole switch
  if (startingChat.peek() !== null) return false;
  const output = deps.prepare(); // while the microphone is open: a phone's browser lets sound start then, without a tap
  let callId: string | undefined;
  try {
    await inTurn(conversationId, async (still) => {
      callId = handOver();
      if (callId) await talk(conversationId, callId, known, output, still, false, callId); else deps.discard(output);
    }, DROP_GRACE_MS, true);
  } catch (error) {
    if (connectionFailure(error)) void leaveLost(deps.call, conversationId, callId, false, deps.chatRef);
    deps.error(startError(error), 'Conversation could not start');
  } finally { unmuteUnheld(); }
  return callId !== undefined;
}

/** Owner 19.11.2026 / 3.1.182: this device joins the running call, then talks in it – with the call's voice when it holds it now. */
export async function joinCall(conversationId: string, callId: string, deps: TalkDeps = browserTalk(callTarget(conversationId))): Promise<void> {
  clearCallEnded();
  const output = deps.prepare(); // inside the tap, before the runtime's answer
  await begun(conversationId, callId, deps, (still) => join(conversationId, callId, deps, output, still));
}

/** joinCall from the point where the audio output exists. */
async function join(conversationId: string, callId: string, deps: TalkDeps, output: AudioContext | null, still: Still): Promise<void> {
  let beside: Awaited<ReturnType<typeof besideOwn>>;
  try { beside = await besideOwn(conversationId, callId, deps, still); } catch (error) { deps.discard(output); throw error; }
  if (beside === 'quiet' || !still()) {
    deps.discard(output);
    if (beside === 'quiet' && still()) sitQuiet(conversationId, callId);
    else if (beside) leaveUnheld(deps.call, conversationId, callId, !still.hungUp());
    return;
  }
  let microphone: Awaited<ReturnType<TalkDeps['microphone']>>;
  try { microphone = await deps.microphone(); } catch (error) {
    deps.discard(output);
    if (beside) await leaveCall(deps.call, callId, true).catch(() => undefined); // nobody would hear the person in it
    if (still()) throw error; // the sound was not asked for: this person's other device still has it
    return;
  }
  if (!still()) { microphone.close(); deps.discard(output); return; }
  let started: Awaited<ReturnType<TalkDeps['call']>>;
  try { started = await startThroughBreak(() => deps.call('calls.start', { conversationId, callId }), () => !still()); } catch (error) {
    deps.discard(output);
    if (still()) throw error;
    if (connectionFailure(error)) void leaveLost(deps.call, conversationId, callId, still.hungUp(), deps.chatRef);
    return;
  } finally { microphone.close(); } // the voice opens its own: an old Android gives an app one at a time
  if (!still()) { deps.discard(output); leaveUnheld(deps.call, conversationId, callId, !still.hungUp()); return; }
  // It holds the call's audio and the runtime names a live or realtime voice: it talks like any start (talk() asks which
  // voice this device can open now, and says a miss). Else – beside another person's device, the voice conversation.
  if (!started.joined && started.voice && started.voice.transport !== 'device-speech') { await talk(conversationId, callId, deps, output, still, false, callId, true); return; }
  deps.discard(output);
  await besideHolder(conversationId, callId, deps, still, started.joined === true);
}

/**
 * 3.1.86: joins a meeting without asking for the person's sound. 'quiet': another device of theirs has it, and this one is in
 * beside it; 'in': none has, so this one goes on to talk. Undefined: not asked – no meeting, or this device is quietly in already
 * and the person wants the sound here – or a PC of an older Autark refused the word; the Join goes on as in a call.
 */
async function besideOwn(conversationId: string, callId: string, deps: TalkDeps, still: Still): Promise<'quiet' | 'in' | undefined> {
  const chat = conversationMap.peek().get(conversationId);
  if (!chat || !isMeeting(chat.settings) || quietHere(conversationId)) return undefined;
  try {
    const { own } = await startThroughBreak(() => deps.call('calls.start', { conversationId, callId, handoff: false }), () => !still());
    return own ? 'quiet' : 'in';
  } catch (error) {
    if (!connectionFailure(error)) return undefined;
    if (still()) throw error;
    void leaveLost(deps.call, conversationId, callId, still.hungUp(), deps.chatRef);
    return undefined;
  }
}

/**
 * Beside the device that holds the call this one talks with the voice conversation, started without the call's id: with it, it
 * would read out what that device says already. When it cannot start, this device leaves again, as one that dropped out (nobody hung
 * up: the other person talks on) – never one that holds the call itself (not `joined`).
 */
async function besideHolder(conversationId: string, callId: string, deps: TalkDeps, still: Still, joined = true): Promise<void> {
  if (await whileOpening(() => deps.voice(conversationId))) return;
  if (!still()) leaveUnheld(deps.call, conversationId, callId, !still.hungUp());
  else if (joined) { notQuiet(conversationId); await leaveCall(deps.call, callId, true).catch(() => undefined); }
}
