// What VoiceCalls (voice-calls.ts) is built with and holds for each voice of a call – the shared voice or an agent's own mouth (M-1) – and the
// shapes a device's socket call opens with. Split out of voice-calls.ts (its size limit), together with voice-renew.ts.
// Owns: these types and their empty values. Never: what is done with them (voice-calls.ts).

import type { StopSignal } from '../../../shared/flow/pending.ts';
import type { AudioSource, CallLiveHub, LiveVoiceConfig, LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession, VoiceEngineId, VoiceMouth } from '../../../shared/model/call-live.ts';
import type { MeetingSeat } from './call-limits.ts';
import type { EngineCandidate } from './engine-choice.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { CallLog } from '../call-log.ts';
import type { SocketFactory, VoiceEngine } from '../realtime/engine.ts';
import type { Arrival } from './arrival.ts';
import type { Goodbye, Speaking } from './hang-up.ts';
import type { Level } from './mic-level.ts';
import type { LiveFetch } from './live-webrtc.ts';
import type { GuardedSession } from './outside-leg.ts';
import type { EngineLegs } from './voice-engines.ts';
import type { Talk, Unanswered } from './voice-renew.ts';
import type { Route } from './voice-route.ts';

export interface VoiceCallsDeps {
  services: () => RuntimeServices;
  log: CallLog;
  fetch: LiveFetch;
  connect: SocketFactory;
  /** P2's hub, once it exists. */
  hub?: () => CallLiveHub | undefined;
  /** Tests: the engine for a candidate. */
  engine?: (candidate: EngineCandidate) => LiveVoiceEngine;
  /** Tests: the clock of a forgotten call's end. */
  timers?: Timers;
  /** Tests: the provider session of a socket engine instead of the adapter. */
  socketEngine?: (key: string, baseUrl: string | undefined) => VoiceEngine;
}

/** A socket call a device opened (realtime/session.ts): the account and model, the leg's audio and what it needs to know. */
export interface SocketCall {
  callId: string;
  conversationId: string;
  /** The device's key (the leg). */
  leg: string;
  agentId: string;
  candidate: EngineCandidate;
  config: LiveVoiceConfig;
  /** The voice's answer audio (PCM16 LE mono 24 kHz) for the device's queue. */
  onAudio(pcm: Uint8Array): void;
  /** A stop cut the voice: the device must drop what it has not played yet. */
  onInterrupt(): void;
  signal?: StopSignal;
  /** The way in answers the call's ring or moves the call here (call-attach.ts): the device is its holder once the voice opened (`claim`). */
  takes?: boolean;
  /** The voice opened and takes the call's place: the call comes to its device now. Throws when it may not; the voice that ran goes on then. */
  claim?(): void;
}

/** What a device's realtime session gets back: the voice's session (a renewal changes what stands behind it, and its model), whether the hub holds it, its release, and `lose` (end the voice, not the call; `reason` is said in the call's line, so only one the person can act on). */
export interface OpenedSocket { session: LiveVoiceSession; /** The one that speaks now. */ readonly model: string; hub: boolean; close(): void; lose(reason: string): void }

/** One voice of a call. */
export interface Held {
  callId: string;
  conversationId: string;
  /** SHARED_VOICE, or the agent whose own mouth this is. */
  key: string;
  /** Set for an agent's own mouth (attachVoice). */
  mouth?: VoiceMouth;
  leg: string;
  /** Where the leg's audio comes from (the Audio Port's attach source; a device: the person's mic). */
  source: AudioSource;
  /** An agent's seat in an outside meeting holds the leg: the limits of such a call are its own (call-limits.ts). */
  seat?: MeetingSeat;
  agentId: string;
  engine: VoiceEngineId;
  model: string;
  accountId?: string;
  session?: GuardedSession;
  /** Somebody spoke: the idle end starts over (call-limits.ts). */
  heard?: () => void;
  /** Ends the guards of the engine it runs on (voice-guard.ts). */
  unguard?: () => void;
  /** Between the plan and the API, once the voice looked at a video (voice-route.ts). */
  route?: Route;
  off: Array<() => void>;
  told: Set<string>;
  /** Where its events go: the hub's sink (attachVoice), else the chat (or nothing, for `own`). */
  sink?: LiveVoiceEvents;
  closed?: boolean;
  /** The caller (a device's realtime session) writes the call's chat lines itself: no chat sink, no chat-line guard. */
  own?: true;
  /** That caller's listener for this one session's events. */
  listener?: Partial<LiveVoiceEvents>;
  /** The engine's own session of now (the hub's forwards to it, and is wrapped when a stop must also cut the leg). */
  raw?: LiveVoiceSession;
  /** The hub holds the session. */
  viaHub?: boolean;
  /** What a renewal needs to open the same voice again (begin). */
  candidate?: EngineCandidate;
  config?: LiveVoiceConfig;
  /** What its opening text holds, by section name and size (for the log). */
  sections?: string;
  legs?: EngineLegs;
  /** The engine session's generation: a renewal makes a new one, and the old one's late events go nowhere. */
  gen: number;
  /** The session gave an answer once: it is not mute (voice-renew.ts). */
  proven?: boolean;
  /** Tells it took before its first answer (sent again to a renewed session). */
  pending: string[];
  muteTimer?: unknown;
  /** What it was asked and has not answered yet, whether the person talks right now, and when it last handed something on (voice-renew.ts). */
  unanswered?: Unanswered;
  talk?: Talk;
  handedAt?: number;
  /** Whether its answers reach the device, once that offers to say (arrival.ts). */
  arrival?: Arrival;
  renews: number;
  /** What the session stands on now, for a renewed one: the last redirect, quiet, the keyed informs. */
  rules?: string;
  quiet?: boolean;
  informs: Map<string, string>;
  /** Its call ended (parting.ts): it only waits for its last words and its last turn. */
  leaving?: true;
  /** An agent of ours ended the call itself: no last turn. */
  byAgent?: true;
  /** When somebody was last heard on its line. */
  heardAt?: number;
  /** It said that it hangs up, and the answer it is in (hang-up.ts). */
  goodbye?: Goodbye;
  /** The tool removed the last active agent: its voice is only playing the farewell. */
  lastAgent?: string;
  speaking?: Speaking;
  /** How loud the person's own sound was in the last seconds (mic-level.ts). */
  levels?: Level[];
  /** When its device last said that somebody speaks into the microphone (MIC_LOUD). */
  loudAt?: number;
  /** Its last turn: when the call ended (`from`), what it handed over, and when the turn began (`at`; absent: none was due). `none`: another call wants the voice, so none begins and one that runs ends soon. */
  lastTurn?: { from: number; handed: number; at?: number; none?: true };
}

/** A Held's fields that start empty. */
export const FRESH = (): Pick<Held, 'off' | 'told' | 'gen' | 'pending' | 'renews' | 'informs'> => ({ off: [], told: new Set(), gen: 0, pending: [], renews: 0, informs: new Map() });

export type Session = NonNullable<Held['session']>;

/** Events that go nowhere: a call whose hub is missing. */
export const NO_SINK: LiveVoiceEvents = {
  heardPartial: () => undefined, heard: () => undefined, said: () => undefined, speechStarted: () => undefined, answerStarted: () => undefined, answerDelta: () => undefined, answerDone: () => undefined,
  delegated: () => undefined, toolCall: async () => 'Not available in this call.', usage: () => undefined, error: () => undefined, closed: () => undefined,
};

/** Adds a listener to a call's set; returns its removal. */
export function addTo<T>(sets: Map<string, Set<T>>, callId: string, listener: T): () => void {
  const set = sets.get(callId) ?? new Set<T>();
  set.add(listener);
  sets.set(callId, set);
  return () => { set.delete(listener); if (!set.size && sets.get(callId) === set) sets.delete(callId); };
}
