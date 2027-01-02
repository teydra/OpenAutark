// The voice conversation of this page – ONE loop on the desktop window and the phone (shared/voice/conversation.ts
// VoiceSessions): the level detector cuts an utterance → it is uploaded → voice.transcribe (the device's language as
// the hint) → messages.send marked spoken live → the agent's reply is read aloud → listen again. Up to three chats
// talk over the one microphone; the chat started or focused last listens. The microphone opens once, inside the tap
// of the first chat; later chats just join the loop. While a reply is spoken (and its tail) nothing is taken (echo
// guard), unless the person talks over it (barge-in). The screen stays on (wake lock). Owner 19.11.2026 ("Call läuft
// weiter, wenn man die App verlässt"): in the Android app (native port) the call goes on when the page is hidden – the
// app keeps it running (boot/voice-live.ts tells it); a browser page without the app cannot record
// in the background, so there every conversation ends when the page is hidden (app switched, screen locked). It ends as well
// when the PC cannot be reached any more (call/lost-pc.ts), also while nobody says a word; a line said into a short break goes
// out once the link is back, and so does what a start asks (7.1.13).
// B-081: start with a callId takes that call (an agent's ring or a call on another device); agents' names for the
// reading voice come from the org store. Each call turn's times go out once as calls.turn (ui/chat/call/turn-meter.ts).
// Owns: the page side (capture, speaking, wake lock, hide, the chat topics it holds). Never: audio processing beyond
// the capture, API keys (the runtime transcribes), or messages the loop did not send.

import { DROP_GRACE_MS } from '../../../shared/model/call-share.ts';
import { newId } from '../../../shared/ids.ts';
import type { Topic } from '../../../shared/api/protocol.ts';
import { CALL_LOST, VoiceSessions, VoiceTargetChanged, type VoiceSource } from '../../../shared/voice/conversation.ts';
import type { ConversationRpc, GuestLine, VoiceSessionEntry, VoiceSessionView } from '../../../shared/voice/conversation.ts';
import { chatTarget, checkChatTarget, waitForChatTarget, type ChatTarget } from '../../lib/chat-target.ts';
import { checkAuthor, localAuthor } from '../../lib/draft-author.ts';
import { beginGuestReading } from '../call/guest-reading.ts';
import { speechTicket } from '../call/room-speech.ts';
import { checkAudience, checkCallTarget, voiceRefusal } from '../call/call-target.ts';
import { startLeft } from '../call/start-turn.ts';
import { recordingProblem } from '../../lib/dictation.ts';
import { microphoneProblem } from '../../lib/dictation-notes.ts';
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { platform } from '../../lib/platform.ts';
import { hasNativePort } from '../../pwa/native-port.ts';
import { rpc } from '../../lib/rpc.ts';
import { connectionFailure, RpcError } from '../../lib/rpc-error.ts';
import { agentMap } from '../../lib/store.ts';
import { leaveCall, linkedAgain, START_LOST, startError, startThroughBreak, throughBreak, watchLostPc } from '../call/lost-pc.ts';
import { leaveLost } from '../call/realtime-call.ts';
import { staying, type StartAttempt } from '../call/stay.ts';
import { TurnMeter } from '../call/turn-meter.ts';
import { browserCapture, ConversationCapture, peopleCapture } from './conversation-audio.ts';
import type { CaptureDeps } from './conversation-audio.ts';
import { browserSpeech, type SpeechOutput } from './device-speech.ts';
import { stayIn } from '../call/quiet-here.ts';
import { peerVoiced } from '../call/voice-out.ts';
import { shownWith } from '../call/call-view.ts';
import type { ResultOf } from '../../../shared/api/methods.ts';
import type { Attachment } from '../../../shared/model/chat.ts';

/** What the page conversation needs (browser defaults: createBrowserConversation). */
export interface PageConversationDeps {
  /** Browser: capture a unique chat identity inside the tap, before any asynchronous work. */
  target?(conversationId: string): ChatTarget | undefined;
  rpc: Pick<ConversationRpc, 'call' | 'on'> & {
    /** Calls `listener` after every (re)connect to the PC. */
    onOpen?(listener: () => void): () => void;
  };
  /** Keeps the chat's topic subscribed until the release is called. */
  holdTopic(topic: Topic): () => void;
  capture: CaptureDeps;
  speech: SpeechOutput;
  guestReading?: typeof beginGuestReading;
  /** Keeps the screen on; null when this browser cannot. */
  wakeLock(): Promise<{ release(): unknown } | null>;
  /** Calls `listener` once the page is hidden; returns the removal. */
  onHide(listener: () => void): () => void;
  /** Why this page cannot record (no microphone API, plain http), or undefined. */
  microphoneProblem(): string | undefined;
  /** The transcription's language hint: the device's language ("de", "en-US"). */
  language?(): string | undefined;
  /** An agent's name for the reading voice (B-081: said when the speaker changes). */
  nameOf?(agentId: string): string | undefined;
  /** Meetings v2: the chat call's live voice arrives here from another person's PC (call/voice-out.ts). */
  voicedElsewhere?(conversationId: string): boolean;
  /** Another device of the person took the call's sound, and this one is still in it (call/quiet-here.ts). */
  takenOver?(conversationId: string, callId: string): void;
  /** Owner 19.11.2026: the picture this device shows on the chat's call (call/call-view.ts shownWith). */
  shown?(conversationId: string, chatRef?: string): Promise<Attachment[]>;
  publish(mic: VoiceSessionView | null, error: string | undefined, chats: VoiceSessionEntry[]): void;
  after(ms: number, fn: () => void): () => void;
  newId(): string;
}

/** The conversation was ended while it was starting – nothing to report. */
export class ConversationCancelled extends Error {
  constructor() { super('Voice conversation was cancelled.'); this.name = 'ConversationCancelled'; }
}

/** A start on its way; `over`: the person hung its chat up meanwhile (`ended`), its microphone went (`dropped`: a dictation took it, the page hid), or the PC stayed away (`lost`) – nobody ended it then, so the person reads that it did not start. */
interface Start { conversationId: string; chatRef?: string; roomPublished?: string; over?: 'ended' | 'dropped' | 'lost' }

export class PageConversation {
  private readonly deps: PageConversationDeps;
  private readonly call: typeof rpc.call; // with the page's stay in a call (call/stay.ts)
  private readonly sessions: VoiceSessions;
  private readonly meter: TurnMeter;
  private playback?: { finish?: (interrupted: boolean) => void };
  private capture: ConversationCapture | null = null;
  private author = ''; // one microphone, one author, even across a break
  private opening: Promise<void> | null = null; // the microphone opening (a second tap meanwhile waits for it)
  private readonly starts = new Set<Start>(); // on their way: a start that a stop of its chat overtook gives up quietly
  private hangingUp = false; // the person's End runs now: every other end leaves the call as one nobody hung up (7.1.19)
  private readonly hungUp = new Set<string>(); // calls whose start the person hung up before the PC had named them
  private readonly callless = new Set<Start>(); // given up while their chat talks on: its call is asked for once the link is back
  private readonly attempts = new Map<string, StartAttempt>(); // voice session, not chat: a line cut before the call id can reach the PC before or after the retry
  private releases: Array<() => void> = [];

  constructor(deps: PageConversationDeps) {
    this.deps = deps;
    const meter = new TurnMeter(() => deps.capture.now(), (note) => { void deps.rpc.call('calls.turn', note).catch(() => undefined); });
    this.meter = meter;
    deps.rpc.on('message.created', (message) => meter.seen(message));
    deps.rpc.on('message.updated', (message) => meter.seen(message));
    this.call = staying(deps.rpc.call.bind(deps.rpc) as typeof rpc.call);
    this.sessions = new VoiceSessions({
      rpc: {
        call: (async (method: string, params?: unknown, timeoutMs?: number, source?: VoiceSource) => {
          const over = this.overSince(source?.id);
          const starting = method === 'chats.get' || method === 'calls.start';
          const line = method === 'messages.send' && source ? this.attempts.get(source.id) : undefined;
          const send = (attempt = line) => this.bound(source, over, (target) => {
            const call = this.checked(target, attempt) as (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;
            return call(method, params, timeoutMs);
          }, starting ? startLeft() : undefined);
          const result = await (method === 'calls.end' ? this.leaves((params as { callId: string }).callId)
            : method === 'voice.transcribe' || method === 'messages.send' ? throughBreak(send, over)
              : method === 'chats.get' ? startThroughBreak(send, over)
                : method === 'calls.start' ? this.opened(send, params as Start & { callId?: string }, over, source?.id) : send());
          meter.answered(method, params, result);
          return result;
        }) as ConversationRpc['call'],
        on: deps.rpc.on.bind(deps.rpc),
        subscribe: async (topic) => deps.holdTopic(topic),
      },
      publish: (mic, error, chats) => this.published(mic, error, chats),
      speak: (micId, text, guest) => this.speak(micId, text, guest),
      silence: () => this.silence(),
      newId: deps.newId,
      after: deps.after,
      language: () => deps.language?.(),
      nameOf: (agentId) => deps.nameOf?.(agentId),
      shown: (id, ref) => {
        if (ref !== undefined) { checkAuthor(this.author); checkChatTarget({ conversationId: id, chatRef: ref }); }
        return deps.shown?.(id, ref) ?? Promise.resolve([]);
      },
      voicedElsewhere: (conversationId) => deps.voicedElsewhere?.(conversationId) ?? false,
      takenOver: (conversationId, callId) => deps.takenOver?.(conversationId, callId),
    });
    deps.rpc.onOpen?.(() => { void this.sessions.resync(); }); // a call the PC ended while the connection was away
  }

  /** From the actual start on this device until this line ends or is cut. Late callbacks never touch a successor. */
  private speak(micId: string, text: string, guest?: () => GuestLine | undefined): void {
    this.meter.spoken();
    const playback: PageConversation['playback'] = {};
    this.playback = playback;
    this.deps.speech.speak(text, (interrupted = false) => {
      if (this.playback !== playback) return;
      this.playback = undefined;
      playback.finish?.(interrupted);
      this.sessions.spokenDone(micId);
    }, () => {
      if (this.playback !== playback || playback.finish || !this.deps.guestReading) return;
      const line = guest?.();
      if (!line) return;
      try { checkCallTarget({ ...line, author: this.author }); } catch { return; }
      const { conversationId, callId, row, text } = line;
      playback.finish = this.deps.guestReading({ conversationId, callId, row, text });
    });
  }

  private silence(): void {
    const playback = this.playback;
    this.playback = undefined;
    playback?.finish?.(true);
    this.deps.speech.cancel();
  }

  /** staying may repeat a request without a stay. Check again at the actual dispatch, inside that retry too. */
  private checked(target?: { beforeCall(): void }, attempt?: StartAttempt): typeof rpc.call {
    if (!target && !attempt) return this.call;
    return staying((method, params, timeoutMs?: number) => {
      target?.beforeCall();
      return this.deps.rpc.call(method, params, timeoutMs).catch(voiceRefusal);
    }, attempt);
  }

  /** Every attempt, including the first after a break. Keep the same check for the bytes read before each upload chunk. */
  private async bound<T>(source: { conversationId: string; chatRef?: string; roomPublished?: string } | undefined, over: () => boolean,
    send: (target?: ChatTarget & { beforeCall(): void }) => Promise<T>, timeoutMs = DROP_GRACE_MS): Promise<T> {
    if (source?.chatRef === undefined) {
      if (source && this.deps.target) throw new VoiceTargetChanged();
      return send();
    }
    const target = { conversationId: source.conversationId, chatRef: source.chatRef };
    const author = this.author;
    const beforeCall = () => {
      if (over()) throw new VoiceTargetChanged();
      try { checkAuthor(author); checkChatTarget(target); } catch { throw new VoiceTargetChanged(); }
      checkAudience(source);
    };
    try { await waitForChatTarget(target, timeoutMs); } catch { throw new VoiceTargetChanged(); }
    beforeCall();
    return send({ ...target, beforeCall });
  }

  /** The call of a start: with a call's id the start fails when the link stays away (start()). Without one a page talks without a call too, so it goes on (calledLate). */
  private async opened(send: (attempt: StartAttempt) => Promise<unknown>, { conversationId, callId, chatRef, roomPublished }: Start & { callId?: string }, over: () => boolean, session?: string): Promise<unknown> {
    const start = [...this.starts].find((one) => one.conversationId === conversationId && one.chatRef === chatRef && !one.over);
    const attempt: StartAttempt = {}; // without a call id even the quiet retry is the same tap, not a new Join
    try {
      const call = await startThroughBreak(() => send(attempt), over) as ResultOf<'calls.start'>;
      if (start?.over === 'ended' && !this.sessions.sessions().some((chat) => chat.conversationId === conversationId)) this.hungUp.add(call.callId);
      return call;
    } catch (error) {
      // A server-side target refusal isn't permission to carry on without a call.
      if (chatRef && error instanceof RpcError && error.code === 'unavailable' && !connectionFailure(error)) throw new VoiceTargetChanged();
      if (connectionFailure(error) && callId === undefined) void this.calledLate(error, start ?? { conversationId, chatRef, roomPublished }, over, attempt, session);
      throw error;
    }
  }

  /** Leaves a call: as a hang-up only when the person ended this chat; a call of two is over for both then (lost-pc.ts leaveCall). */
  private leaves(callId: string): Promise<unknown> {
    const asked = this.hungUp.delete(callId);
    return leaveCall(this.call, callId, !this.hangingUp && !asked);
  }

  /** 7.1.19: once the link is back, a chat that talks since such a start asks for its call again – the PC gives the one it opened –, so that its End is one there too. Another device of the person may be in it by now: it keeps the sound (`handoff`). When the chat is over by then, that call is left. */
  private async calledLate(error: unknown, start: Start, over: () => boolean, attempt: StartAttempt, session?: string): Promise<void> {
    const { conversationId, chatRef } = start;
    if (session !== undefined && !over()) this.attempts.set(session, attempt);
    this.callless.add(start);
    try {
      if (!over()) await linkedAgain(error);
      const send = () => this.bound(start, over, (target) => this.checked(target, attempt)('calls.start', { conversationId, ...(chatRef ? { chatRef } : {}), ...(start.roomPublished ? { roomPublished: start.roomPublished } : {}), handoff: false }));
      const call = over() ? undefined : await throughBreak(send, over).catch((error: unknown) => {
        if (error instanceof VoiceTargetChanged && this.chats().some(chat => chat.id === session)) this.stop(conversationId, chatRef);
        return undefined;
      });
      if (!call || !this.sessions.called(session, call)) void leaveLost(this.call, conversationId, call?.callId, start.over === 'ended', chatRef);
    } finally { this.callless.delete(start); }
  }

  get active(): boolean { return this.capture !== null || this.sessions.active; }

  /** The chats talking now, the listening one first. */
  chats(): VoiceSessionEntry[] { return this.sessions.sessions(); }

  /** Talks in `conversationId` (call from the tap: the first chat opens the microphone); a running chat listens now; `callId` takes that call. */
  async start(conversationId: string, callId?: string, chatRef?: string, roomPublished?: string): Promise<VoiceSessionView> {
    chatRef ??= this.deps.target?.(conversationId)?.chatRef;
    if (this.deps.target && !chatRef) throw new VoiceTargetChanged();
    if (chatRef !== undefined) {
      if (!this.capture) this.author = localAuthor();
      try { checkAuthor(this.author); checkChatTarget({ conversationId, chatRef }); } catch { throw new VoiceTargetChanged(); }
    }
    const start: Start = { conversationId, chatRef, roomPublished };
    if (chatRef !== undefined) checkAudience(start);
    this.starts.add(start);
    try {
      if (!this.capture) this.opening = this.openCapture().finally(() => { this.opening = null; });
      if (this.opening) await this.opening;
      if (start.over) throw new ConversationCancelled();
      return await this.sessions.start(conversationId, callId, chatRef, roomPublished);
    } catch (error) {
      // The link stayed away: the start this one took over from may have a call on the PC that no voice is in (call-start.ts free)
      if (connectionFailure(error)) void leaveLost(this.call, conversationId, callId, start.over === 'ended', chatRef);
      throw start.over === 'lost' ? new Error(START_LOST) : start.over ? new ConversationCancelled() : startError(error);
    } finally {
      this.starts.delete(start);
      if (this.capture) this.rest();
    }
  }

  /** B-081: a pin as a line of the call in `conversationId`; false when that chat does not talk here. */
  add(conversationId: string, text: string, chatRef?: string): boolean {
    if (this.deps.target && !chatRef) return false;
    if (chatRef !== undefined) {
      try { checkAuthor(this.author); checkChatTarget({ conversationId, chatRef }); } catch { return false; }
    }
    return this.sessions.add(conversationId, text, chatRef);
  }

  /** The person hangs up the chat's conversation (without one: the listening chat's). */
  stop(conversationId?: string, chatRef?: string): void {
    if (conversationId !== undefined) {
      chatRef ??= this.deps.target?.(conversationId)?.chatRef;
      if (this.deps.target && !chatRef) return;
      this.overtake(conversationId, 'ended', chatRef);
      if (!this.chats().some((chat) => chat.conversationId === conversationId && chat.chatRef === chatRef)) { this.rest(); return; }
    } else this.overtake();
    this.hangingUp = true;
    try { this.sessions.stop(conversationId); } finally { this.hangingUp = false; }
    this.rest();
  }

  /** Whether handOver gives the chat's call now: this device holds it, no other chat talks over this microphone, no line is said, sent or read. */
  canHandOver(conversationId: string, patient: boolean): boolean {
    return !this.starts.size && this.chats().length === 1 && !this.capture?.busy && this.sessions.canHandOver(conversationId, patient);
  }

  /** The chat's call goes on here in a live voice (call/live-comes.ts): the conversation ends and its microphone closes, the call stays. */
  handOver(conversationId: string, patient: boolean): string | undefined {
    if (!this.canHandOver(conversationId, patient)) return undefined;
    const callId = this.sessions.handOver(conversationId, patient);
    this.rest();
    return callId;
  }

  /** Ends every conversation without a hang-up (a dictation takes the microphone, the page hid, the microphone failed; `lost`: the PC stays away). */
  stopAll(error?: string, why: Start['over'] = 'dropped'): void {
    this.overtake(undefined, why);
    this.sessions.stopAll(error);
    this.teardown();
  }

  /** The starts still on their way in this chat (without one: in every chat) are over. */
  private overtake(conversationId?: string, why: Start['over'] = 'ended', chatRef?: string): void {
    for (const start of [...this.starts, ...this.callless]) if (conversationId === undefined || (start.conversationId === conversationId && start.chatRef === chatRef)) start.over ??= why;
  }

  /** Closes the microphone once no chat talks and none is about to: ending one chat never takes it from another's start. */
  private rest(): void {
    if (!this.sessions.active && ![...this.starts].some((start) => !start.over)) this.teardown();
  }

  private async openCapture(): Promise<void> {
    const problem = this.deps.microphoneProblem();
    if (problem) throw new Error(problem);
    const capture = new ConversationCapture(
      {
        utterance: (micId, fileId, session, ticket) => this.sessions.utterance(micId, fileId, session, ticket),
        roomTicket: () => speechTicket(() => this.chats()[0]),
        listening: () => this.sessions.sessions()[0]?.id,
        bargeIn: (micId) => this.sessions.bargeIn(micId), spoke: (_micId, at) => this.meter.spoke(at),
      },
      (error, session) => { if (this.capture === capture) this.takeLost(error instanceof Error ? error.message : 'The utterance could not be sent.', session); },
      { ...this.deps.capture, upload: (blob, name) => {
        const chat = this.chats()[0]; // the same synchronous cut as listening() above, not the listener at retry
        if (!chat) return Promise.reject(new VoiceTargetChanged());
        const over = this.overSince(chat.id);
        return throughBreak(() => this.bound(chat, over, (target) => this.deps.capture.upload(blob, name, target)), over);
      } },
    );
    this.capture = capture;
    try {
      await capture.open();
    } catch (error) {
      if (this.capture === capture) { this.sessions.stopAll(); this.teardown(); }
      throw error;
    }
    if (this.capture !== capture) throw new ConversationCancelled(); // ended while the microphone opened
    this.releases.push(this.deps.onHide(() => { if (this.capture === capture) this.stopAll(); }));
    const talks = () => this.sessions.sessions().some((chat) => chat.status !== 'starting'); // one that only starts says it itself (start())
    this.releases.push(watchLostPc(() => { if (this.capture === capture) this.stopAll(talks() ? CALL_LOST : undefined, 'lost'); }));
    this.keepAwake(capture);
  }

  /** A take that cannot be uploaded ends the conversation it was said to, never another one (7.1.9); one that is over already: nothing. */
  private takeLost(error: string, session: string | undefined): void {
    if (session === undefined) { this.stopAll(error); return; }
    const chat = this.sessions.sessions().find((entry) => entry.id === session);
    if (chat) this.sessions.stop(chat.conversationId, error);
  }

  /** Tells later whether the talk of now is over: this microphone closed or, with a chat, that chat's conversation ended. */
  private overSince(chat?: string): () => boolean {
    const capture = this.capture;
    return () => this.capture !== capture || (chat !== undefined && !this.sessions.sessions().some((entry) => entry.id === chat));
  }

  private published(mic: VoiceSessionView | null, error: string | undefined, chats: VoiceSessionEntry[]): void {
    for (const id of this.attempts.keys()) if (!chats.some((chat) => chat.id === id)) this.attempts.delete(id);
    if (mic) this.capture?.follow(mic);
    else this.rest();
    // A line the connection lost again and again ends its call: the toast layer keeps quiet about the connection's own
    // errors (rpc-error.ts), so the call says it in its own words.
    this.deps.publish(mic, error !== undefined && connectionFailure(error) ? CALL_LOST : error, chats);
  }

  private keepAwake(capture: ConversationCapture): void {
    void this.deps.wakeLock().then((lock) => {
      if (!lock) return;
      const release = () => { try { void Promise.resolve(lock.release()).catch(() => undefined); } catch { /* already released */ } };
      if (this.capture === capture) this.releases.push(release);
      else release();
    }, () => undefined); // no wake lock (battery saver, policy): the conversation still works
  }

  private teardown(): void {
    const capture = this.capture;
    this.capture = null;
    capture?.close();
    this.silence();
    for (const release of this.releases.splice(0)) { try { release(); } catch { /* ignore */ } }
  }
}

// ------------------------------------------------------------------ browser defaults

/** Holds `chat:<id>` while talking (rpc counts the holders: the chat list's hold and this one never drop each other). */
function holdChatTopic(topic: Topic): () => void {
  let held = true;
  rpc.subscribe([topic]);
  return () => {
    if (!held) return;
    held = false;
    rpc.unsubscribe([topic]);
  };
}

interface WakeLockApi { request(type: 'screen'): Promise<{ release(): Promise<void> }> }

function screenWakeLock(): Promise<{ release(): unknown } | null> {
  const api = (typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock);
  return api ? api.request('screen') : Promise.resolve(null);
}

/** Hiding the page ends the talk: a browser page on the phone without the Android app's port; the desktop window and
 *  the Android app keep talking hidden (checked at the moment it hides – the app's port may come after the start). */
export function hideEndsTalk(kind: string, nativePort: boolean): boolean {
  return kind === 'pwa' && !nativePort;
}

/** The phone page hidden (app switched, screen locked) where that ends the talk (hideEndsTalk). */
function onPageHidden(listener: () => void): () => void {
  if (platform !== 'pwa' || typeof document === 'undefined') return () => {};
  const ends = () => hideEndsTalk(platform, hasNativePort());
  const changed = () => { if (document.visibilityState === 'hidden' && ends()) listener(); };
  const left = () => { if (ends()) listener(); };
  document.addEventListener('visibilitychange', changed);
  window.addEventListener('pagehide', left);
  return () => {
    document.removeEventListener('visibilitychange', changed);
    window.removeEventListener('pagehide', left);
  };
}

/** The page conversation with the browser's microphone, speech, wake lock and the app's rpc. */
export function createBrowserConversation(publish: PageConversationDeps['publish']): PageConversation {
  return new PageConversation({
    rpc,
    target: chatTarget,
    holdTopic: holdChatTopic,
    capture: iosStoreTextOnly() ? peopleCapture : browserCapture,
    speech: browserSpeech(),
    guestReading: beginGuestReading,
    wakeLock: screenWakeLock,
    onHide: onPageHidden,
    microphoneProblem: () => iosStoreTextOnly() ? microphoneProblem() : recordingProblem(), // one recording path (lib/microphone.ts PCM), no MediaRecorder needed
    language: () => navigator.language,
    nameOf: (agentId) => agentMap.peek().get(agentId)?.name,
    shown: shownWith,
    voicedElsewhere: (conversationId) => peerVoiced.peek().has(conversationId),
    takenOver: stayIn,
    publish,
    after: (ms, fn) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
    newId: () => newId('msg'),
  });
}
