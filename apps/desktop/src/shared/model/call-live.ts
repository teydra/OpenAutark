// Calls rebuilt (workspace DESIGN.md, 07.12.2026): the shapes every part of the rebuilt call shares – the live state of
// a call (CallLiveState: one per running call, written only by the PC that holds the call row, runtime/calls/live/hub.ts),
// the Gate's and the Bridge's values, the voice engine seam (runtime/calls/voice), the Audio Port frames, the agent
// tools' results, the call settings and the new calls.* methods and events.
// Owns: shapes and constants only. Never: logic, keys or tokens.

import type { StopSignal } from '../flow/pending.ts'; // the part of an AbortSignal shared code may name (an AbortSignal fits)
import type { FloorSettings, FloorState } from './call-floor.ts';
import type { CallVideos } from './call-share.ts';
import type { CallRing, CallState } from './call.ts';
import type { VoiceHush, VoiceMouth } from './call-voice-keys.ts';
import type { PhoneAnswerSettings } from './phone-answer.ts';
import type { RoomDefaults } from './room-defaults.ts';

// ------------------------------------------------------------------ who is in the call

/** Whom a call reaches when it starts (calls.start). pick: chosen agents/people by id; system: everyone in the company. */
export type CallScope =
  | { kind: 'chat' }
  | { kind: 'pick'; members: string[] }
  | { kind: 'system' };

/** in: the voice speaks for it and the Bridge feeds its turns · listening: background, no turns · knocking: asked to join · out. */
export type CallRole = 'in' | 'listening' | 'knocking' | 'out';
/** Who set a role: the call's start, the call's chat (an agent joined or left it while the call runs, roster.ts), the person (a tap), the Gate, or an agent (call.invite / call.leave / its own knock). */
export type CallRoleBy = 'start' | 'chat' | 'person' | 'gate' | `agent:${string}`;

export interface CallAgentState {
  agentId: string;
  name: string;
  role: CallRole;
  by: CallRoleBy;
  /** Why it is here or knocks (≤ 200), shown on screen. */
  why?: string;
  since: number;
  /** The Digest line (runtime/calls/live/digest.ts); absent: idle. */
  doing?: string;
  /** A main-lane turn of it runs now. */
  working?: boolean;
  /** The voice speaks as this agent right now. */
  speaking?: boolean;
  /** A person called it in the middle of its work, and it has not answered yet (runtime/calls/live/agent-call.ts). */
  asked?: boolean;
}

export interface CallPersonState {
  id: string;
  name: string;
  state: 'in' | 'ringing' | 'declined' | 'missed' | 'left';
  /** Device names in the call or ringing. */
  devices: string[];
  /** The user numbers this entry's legs proved; two when two people of one name share it. Absent for this PC's owner and where no leg proved one. */
  users?: number[];
}

// ------------------------------------------------------------------ the voice

export type VoiceEngineId = 'codex-live' | 'gpt-live' | 'gpt-realtime' | 'gemini-live';
/** webrtc: device ↔ provider direct (runtime creates the call) · socket: device ↔ runtime chunks ↔ provider · device-speech: no live voice, the device reads the call's lines. */
export type VoiceTransport = 'webrtc' | 'socket' | 'device-speech';

/** How an engine is offered and shown (calls.engines, the engine line and badge). */
export interface VoiceEngineOffer {
  id: VoiceEngineId;
  model: string;
  /** "ChatGPT Live · your plan", "GPT-Live · API key". */
  label: string;
  paid: 'plan' | 'api' | 'free';
  /** API engines: list price per call minute, for the label ("~$0.05/min"). */
  perMinuteUsd?: number;
  available: boolean;
  /** Why not available ("paid use is off", "2 calls already run on this login"). */
  why?: string;
  off?: true; // not switched on by the person (no plan turned on for calls, realtime voice off): never a voice they expect
}

export interface CallVoiceState {
  apiVideo?: true; // explicit paid video choice for this session
  engine: VoiceEngineId;
  model: string;
  transport: VoiceTransport;
  /** The one agent this voice is: a device's own realtime session, which writes its chat rows under it. Absent: the hub names who speaks. */
  agentId?: string;
  account?: string; // the account's label – never a token, an account id or an email
  paid: 'plan' | 'api' | 'free';
  /** quiet: it listens and speaks only when addressed (Gate live: false). */
  mode: 'live' | 'quiet';
  wordsSpoken: number;
  costUsd?: number; // API engines: money so far at list price (an estimate)
  /** codex-live: the plan's usage_limit status when the provider reports one. */
  planStatus?: string;
}

export { ARRIVAL, CALL_FROM, LAST_TURN, LAST_WORDS_MS, MAX_MOUTHS, MIC_LOUD, MOUTH, OUTPUT_CUT, PHONE_SOUND, PHONE_SOUND_KEYS, PLAYBACK, SHARED_VOICE, VOICE_ENDED, VOICE_LEFT, VOICE_RENEW, type LastTurnControl, type MouthControl, type VoiceMouth } from './call-voice-keys.ts';

/** Where a piece of audio came from. Only person-mic and person count as the person's instruction (personSource). */
export type AudioSource = 'person-mic' | 'person' | `app:${string}` | `caller:${string}`;
/** The person's own words, spoken here or on a device of theirs – no caller's and no other app's. */
export const personSource = (source: AudioSource | undefined): boolean => source === 'person-mic' || source === 'person';

export interface CallCaptionLine {
  at: number;
  /** 'person' · 'voice:<agentId>' · 'caller:<label>' · 'app:<name>' · 'system'. */
  from: string;
  name: string;
  text: string;
  /** A partial transcript, still changing. */
  partial?: true;
  /** A voice line cut by barge-in: characters of text the person heard. */
  heardChars?: number;
  source?: AudioSource;
}

// ------------------------------------------------------------------ Gate, media

/** The card Luna reads per candidate agent (~40 tokens), built by code. */
export interface RosterCard {
  agentId: string;
  name: string;
  role: string;
  now?: string;
  quests: string[];
}

export interface CallMediaState {
  leg: 'device' | 'audio-port';
  /** The device holding the media (callHolder form, shared/model/call.ts). */
  holder: string;
  transport: VoiceTransport;
}

/** The whole live state of a running call: every screen, the agents' "## Live call" section, the Bridge and the Gate read this one value. */
export interface CallLiveState extends CallVideos {
  callId: string;
  conversationId: string;
  scope: CallScope['kind'];
  state: CallState;
  startedAt: number;
  /** The agent whose voice picks up first; '' while the call has no agent (a call of people only) – never an agent id then. */
  lead: string;
  agents: CallAgentState[];
  people: CallPersonState[];
  voice?: CallVoiceState;
  /** Luna is deciding ("Luna is listening…"); who it picked shows on the agent (role by 'gate', why) and in floor.queue. */
  gate?: { pending: boolean };
  /** The newest ≤ 6 lines for the caption. */
  caption: CallCaptionLine[];
  media: CallMediaState;
  /** Who wants to speak and who is next; only while the call has an agent besides the lead (call-floor.ts). */
  floor?: FloorState;
  /** Grows with every change (screens drop older states). */
  seq: number;
}

/** The newest lines a caption keeps. */
export const CALL_CAPTION_LINES = 6;

/** What the call bubble shows after the end (DESIGN §2.7): stored on the call row (CallRecord.summary) by the hub at the call's end. */
export interface CallSummary {
  /** 1.4.7679 (Dot): what the call was about and what came out, ≤ 2 short lines – the call item shows it (call-end.ts). */
  text?: string;
  /** Names of the agents that were in, and of those that only listened. */
  in: string[];
  listened: string[];
  engine?: VoiceEngineId;
  /** API engines: money at list price (an estimate). */
  costUsd?: number;
  /** Older calls: when a spoken "Stop" stopped the work (ms timestamps). Words stop nothing any more, so new calls keep []. */
  stops: number[];
  /** The end verdict per agent name, one line each ("yes – moves the build to the server"). */
  verdicts?: Record<string, string>;
}

// ------------------------------------------------------------------ the Bridge

export interface CallDeltaLine {
  at: number;
  who: 'person' | 'voice' | 'agent' | 'caller' | 'app' | 'system';
  name: string;
  text: string;
  /** voice lines: words spoken, and 'all' or the last words the person heard before cutting in. */
  words?: number;
  heard?: 'all' | string;
  source?: AudioSource;
}

/** Everything new in a call for one agent since its cursor – one renderer turns it into text (runtime/calls/live/delta-render.ts). */
export interface CallDelta {
  callId: string;
  agentId: string;
  from: number;
  to: number;
  lines: CallDeltaLine[];
  /** Older lines left out to keep the budget ("…N earlier lines – in the chat"). */
  collapsed: number;
  /** The voice's own read: a pass_on note or a delegation request. */
  voiceRead?: { text: string; mode: 'next' | 'now' };
  /** "Also in: Clara. Listening: Paula, Lukas +8." */
  roster: string;
  wordsSpokenTotal: number;
  mode: 'next' | 'now';
}

/** Token budget of one delta. */
export const CALL_DELTA_TOKENS = 600;

// ------------------------------------------------------------------ the voice engine seam (runtime/calls/voice)

export type VoiceToolName = 'pass_on' | 'agent_status' | 'bring_in' | 'rename_speaker';

export interface LiveVoiceConfig {
  engine: VoiceEngineId;
  model: string;
  voice?: string;
  /** Preferred speech speed; providers may not support it. */
  speed?: number;
  /** Standing rules + who speaks (runtime/calls/live/voice-context.ts). */
  instructions: string;
  /** The context pack of the in-call agents (≤ 3k tokens). */
  context: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  vocabulary?: string;
  language?: string;
  quiet?: boolean;
  /** Offer the voice tools where the engine has function tools. */
  tools: boolean;
  /** Owner 20.12.2026: the voice itself names who spoke each heard turn and offers rename_speaker, where its engine can. */
  speakers?: boolean;
  participants?: string; // who is in the call, the brief's 'people' section (live/voice-context.ts), for the speaker asks
}

/** What a session reports; the hub (runtime/calls/live/hub.ts) is the sink. */
export interface LiveVoiceEvents {
  heardPartial(text: string, source: AudioSource): void;
  heard(text: string, source: AudioSource): void;
  speaker?(label: string, heard: string, was?: string): void; // who spoke the turn heard (config.speakers); was: the placeholder it replaces
  /** On the hub's sink: the agent this answer speaks as, fixed when it began. None for a refused answer. */
  speakingAs?(): string | undefined;
  /** A finished voice answer: text, words spoken, how much the person heard (barge-in). `unasked`: a filler the voice said on its own – it stands in the transcript, the agents get no line of it (voice/live-answers.ts Asked). `by`: the agent whose row it is, when the engine stored it itself; else the speaker the hub knows. */
  said(text: string, heard: { words: number; heardChars?: number; unasked?: true; by?: string }): void;
  speechStarted(): void;
  /** They stopped, where the engine says so: words may follow, or it was only a sound. */
  speechEnded?(): void;
  /** Ordered Live input only. After all pieces, even when an answer cut the turn into several lines. */
  inputTurnDone?(transcript?: string): void;
  /** How loud one more piece of the person's own sound was (its highest sample, 0–32768), where the engine sends that sound back: it comes well before their first word. */
  micLevel?(peak: number): void;
  answerStarted(): void;
  /** A piece of the running answer arrived (audio or its transcript): the floor's sign its holder is alive. */
  answerDelta?(): void;
  answerDone(): void;
  /** The voice hands work to the agent: GPT-Live delegation, realtime hand_over. */
  delegated(request: string, mode: 'next' | 'now'): void;
  /** A voice tool call; resolves to the text the model reads as the result. */
  toolCall(name: VoiceToolName, args: Record<string, unknown>): Promise<string>;
  usage(usage: { audioMs?: number; costUsd?: number; planStatus?: string }): void;
  error(message: string): void;
  closed(reason?: string): void;
}

export interface LiveVoiceSession extends VoiceHush {
  readonly transport: VoiceTransport;
  /** socket engines: mic audio, PCM16 LE mono 24 kHz. */
  sendAudio?(pcm: Uint8Array): void;
  /** Stop the current answer; playedMs of it were heard. */
  interrupt(playedMs?: number): void;
  /** A quiet fact for the voice; the same key replaces the earlier one (status lines). */
  inform(text: string, key?: string): void;
  /** The picture this voice sees has just become another one: whoever is asking right now means the new one. An engine without it is told nothing. */
  otherPicture?(): void;
  /** Say this now, in the voice's own words. */
  tell(text: string): void;
  /** A line typed into the chat during the call: a person's own words as context, never system authority. */
  typed?(text: string): void;
  /** What the person said to a session that never answered: their own words again, to be answered now. An engine without it is told of them (tell). */
  asked?(words: string): void;
  /** New standing instructions from now on. */
  redirect(instructions: string): void;
  setQuiet(quiet: boolean): void;
  /** The person hung up: the voice is silent and answers nothing more, but the transcript of their last words comes about 1 s after the speech – resolves once that line went out (heard) or after `maxMs`. The same promise for every caller; a later call with `maxMs` 0 ends the wait, and what was heard so far goes out; close() still ends the session at once. Engines without it close at once. `ask`, called after that line: the voice is told what it returns and gets a silent last turn, in which it can only hand work over (runtime/calls/voice/last-turn.ts); the promise resolves when that is over too. */
  drain?(maxMs: number, ask?: () => string | undefined): Promise<void>;
  close(): void;
}

export interface LiveVoiceEngine {
  readonly id: VoiceEngineId;
  /** webrtc engines get the device's SDP offer and return the answer SDP; `model`: the one that opened, when several could (calls/realtime/newest.ts). */
  open(config: LiveVoiceConfig, events: LiveVoiceEvents, media: { offer?: string; source?: AudioSource }, signal?: StopSignal): Promise<{ session: LiveVoiceSession; answer?: string; model?: string }>;
}

/** The hub as the other runtime parts use it (P3's Gate and tools, P4's voice calls). */
export interface CallLiveHub {
  state(callId: string): CallLiveState | undefined;
  byChat(conversationId: string): CallLiveState | undefined;
  /** The person's running call, wherever it is (RingPolicy: knock instead of ring). */
  personCall(): CallLiveState | undefined;
  /** After the call row opened with defaults (lead in, the chat's other agents listening): set scope, lead and roles. */
  configure(callId: string, init: { scope: CallScope['kind']; lead?: string; roles?: Record<string, CallRole>; why?: string }): CallLiveState;
  setRole(callId: string, agentId: string, role: CallRole, by: CallRoleBy, why?: string): CallLiveState;
  setVoiceMode(callId: string, mode: 'live' | 'quiet'): void;
  /** The shared voice goes on with another model (a renewal): the call shows that one, and its lines name it. */
  setVoiceModel(callId: string, model: string, route?: CallVoiceState): void; // route: the voice runs on another engine now
  setGate(callId: string, gate: { pending: boolean }): void;
  setPeople(callId: string, people: CallPersonState[]): void;
  /** VoiceCalls hands over a session of the call; the hub returns the events sink for it. Without `mouth` it is the shared voice (speaks for every agent in, hears the call); with one, that agent's own mouth – deaf unless `mouth.ear`. */
  attachVoice(callId: string, session: LiveVoiceSession, voice: CallVoiceState, mouth?: VoiceMouth): LiveVoiceEvents;
  /** A live voice is in the call now (state.voice stays after it left). */
  hasVoice(callId: string): boolean;
  /** The standing text a voice of the call gets now (the shared one, or `agentId`'s mouth), in named sections; undefined: no such live call. */
  brief(callId: string, agentId?: string, as?: string): Array<{ name: string; text: string }> | undefined;
  onUtterance(listener: (callId: string, text: string, source: AudioSource) => void): () => void;
  /** The voice finished an answer as this agent (answerDone) – the listener pass's second moment (call-floor.ts, F2). */
  onAnswerDone(listener: (callId: string, agentId: string) => void): () => void;
  onChange(listener: (state: CallLiveState) => void): () => void;
}

// ------------------------------------------------------------------ ringing

export type RingAlert = 'sound' | 'display';

export interface RingDevice { device: string; name: string; alert: RingAlert }

/** RingPolicy's answer (runtime/calls/live/ring-policy.ts). */
export interface RingPlan {
  outcome: 'ring' | 'join-ring' | 'knock' | 'queued' | 'refused';
  devices: RingDevice[];
  skipped: Array<{ device: string; name: string; why: string }>;
  /** refused / knock / queued: why, in a sentence for the agent. */
  why?: string;
  /** join-ring / knock: the call it joins. */
  callId?: string;
}

// ------------------------------------------------------------------ agent tools' results

export interface ChatCallResult {
  callId: string;
  state: 'ringing' | 'joined-ring' | 'knocked' | 'already' | 'queued' | 'refused';
  ringing: RingDevice[];
  skipped: Array<{ device: string; name: string; why: string }>;
  until?: number;
  note: string;
}
export interface CallInviteResult {
  added: string[];
  knocked: string[];
  ringing: Array<{ person: string; devices: string[] }>;
  refused: Array<{ name: string; why: string }>;
}
export interface CallLeaveResult { role: CallRole }
export interface CallSayResult { queued: true; voiceMode: 'live' | 'quiet' }

// ------------------------------------------------------------------ Audio Port (runtime/calls/audio-port)

export const AUDIO_PORT_RATE = 24_000;
/** 20 ms of PCM16 LE mono at 24 kHz. */
export const AUDIO_PORT_FRAME_BYTES = 960;

export type AudioPortClientFrame =
  | { t: 'attach'; chatId?: string; callId?: string; source: 'person' | `app:${string}` | `caller:${string}` }
  | { t: 'mute'; on: boolean }
  | { t: 'end' };

export type AudioPortServerFrame =
  | { t: 'attached'; callId: string; conversationId: string; rate: typeof AUDIO_PORT_RATE; frameBytes: typeof AUDIO_PORT_FRAME_BYTES }
  | { t: 'speaking'; who: string | null }
  | { t: 'transcript'; who: string; text: string; final: boolean }
  | { t: 'state'; state: Pick<CallLiveState, 'agents' | 'voice'> }
  | { t: 'error'; message: string }
  | { t: 'ended'; reason?: string };

// ------------------------------------------------------------------ the Calls page

export interface RecentCall {
  callId: string;
  conversationId: string;
  title: string;
  startedAt: number;
  endedAt?: number;
  state: CallState;
  agents: string[];
  /** The end verdict in one line ("Konrad: moves the build to the server"). */
  outcome?: string;
  /** 3.1.91 (a PC on 0.3.36+; older ones leave these out): the call's row (its item, where a tap opens the chat), an agent's ring (what callState reads) and a running call's devices ("S23 and studio-server"). */
  itemId?: string; ring?: Pick<CallRing, 'until' | 'answeredAt' | 'declined'>; devices?: string;
  /** It ended because its last device's connection stayed away (CallRecord.lost). */
  lost?: true;
}

// ------------------------------------------------------------------ settings (Settings.calls, shared/model/system.ts)

export interface CallSettings {
  /** The Audio Port on 127.0.0.1 (off by default). */
  audioPort: boolean;
  audioPortNumber?: number;
  roomDefaults?: Partial<RoomDefaults>; // company-wide starting values only, copied by chat/create.ts
  floor?: Partial<FloorSettings>; // turn-taking between agents (call-floor.ts); absent = FLOOR_SETTINGS_DEFAULT
  phone?: PhoneAnswerSettings; // 3.1.161: the AI answers the person's phone calls (phone-answer.ts); this PC's own
}
export const CALL_SETTINGS_DEFAULT: CallSettings = { audioPort: false };
/** Live sessions one ChatGPT login may carry at the same time (decision 07.12.2026). */
export const PLAN_LIVE_PER_LOGIN = 2;

// ------------------------------------------------------------------ methods and events

declare module '../api/methods.ts' {
  interface Methods {
    /** P2. The call's live state. */
    'calls.state': { params: { callId: string }; result: CallLiveState };
    /** P3. The person's tap: bring in, send to background, remove, let a knocking agent in (in) or not (out). */
    'calls.role': { params: { callId: string; agentId: string; role: 'in' | 'listening' | 'out' }; result: CallLiveState };
    /** F2. The person's tap on a waiting agent in the call floor's queue: "Let speak" (grant) or "Not now" (dismiss). */
    'calls.floorTap': { params: { callId: string; op: 'grant' | 'dismiss'; agentId: string }; result: CallLiveState };
    /** P3. The person's "+ Add": agents in, people rung. */
    'calls.invite': { params: { callId: string; agents?: string[]; people?: string[]; devices?: 'auto' | string[]; alert?: RingAlert }; result: CallInviteResult };
    /** CEO 15.12.2026 (#83): the bubble's Auto call – the chat the spoken words pick, the words posted there; null: none picked. */
    'calls.auto': { params: { words: string }; result: { conversationId: string; chatRef?: string; name: string; why: string } | null };
    /** P3. The Calls page; clear (1.1.33): the person takes one chat's calls, or all, out of it – on their devices only, the calls, the chats and what was said stay. */
    'calls.recent': { params: { limit?: number }; result: { calls: RecentCall[] } };
    'calls.clear': { params: { conversationId: string } | { all: true }; result: { ok: true } };
    /** P4. Which voice engines can run for a call in this chat now, and which Auto picks. */
    'calls.engines': { params: { conversationId: string }; result: { engines: VoiceEngineOffer[]; auto?: VoiceEngineId; expected?: VoiceEngineId } };
    /** P4. webrtc engines: the device's SDP offer → the provider's answer (the runtime creates the call with its credentials). agentId (F3): that agent's own mouth. */
    'calls.voiceOffer': { params: { callId: string; sdp: string; renew?: boolean; agentId?: string }; result: { sdp: string } };
    /** P4. Fallback when the runtime has no sideband: the device relays the provider's data-channel events. */
    'calls.voiceEvents': { params: { callId: string; events: unknown[]; agentId?: string }; result: { ok: true } };
    /** 3.1.100. The live voice the call should run on did not start on this device: the one line why (in the call and the log). */
    'calls.voiceMiss': { params: { conversationId: string; engine: VoiceEngineId; why: string; callId?: string }; result: { line: string } };
    /** P4. The Audio Port's address; rotate: a new token (returned once). */
    'calls.audioPort': { params: { rotate?: boolean }; result: { on: boolean; url?: string; token?: string } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** P2. A call's live state changed (topic: the call's chat). */
    'calls.state': CallLiveState;
    /** P4 fallback: control for the provider, to the holding device, which writes it to the data channel. */
    'calls.voiceControl': { callId: string; event: unknown };
  }
}
