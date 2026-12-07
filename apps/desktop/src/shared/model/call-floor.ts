// Meetings with AIs (workspace dev/meetings/DESIGN.md, 07.12.2026): the shapes the floor (who speaks, who wants to, who is
// next), the listener pass, the per-agent voices ("mouths") and outside meetings share. The owner's words (07.12.2026):
// people in a meeting see that another wants to speak – the mouth moves, the voice gets louder; AIs should read each other
// and the people the same way, listen with the small model and switch their voice on only when they speak, and sit in
// Google Meet or Teams too. One floor per call, held in CallLiveState.floor by the PC that holds the call (calls/floor).
// Owns: shapes and constants only. Never: logic, keys, tokens or meeting passcodes.

import type { RosterCard, VoiceEngineId } from './call-live.ts';

// ------------------------------------------------------------------ parties and signals

/** Anyone on the floor: the person, an agent, another person of the org in a Team-Call, a guest of an outside meeting, an outside agent of the chat. */
export type PartyId = 'person' | `agent:${string}` | `human:${string}` | `guest:${string}` | `ext:${string}`;
export type AgentParty = `agent:${string}`;

/** What a party shows now – derived by one function (calls/floor/signals.ts), priority in this order. DESIGN §3.2. */
export type FloorSignal = 'speaking' | 'interrupting' | 'next' | 'yielding' | 'backchannel' | 'wants' | 'thinking' | 'listening' | 'away';
export const FLOOR_SIGNAL_ORDER: readonly FloorSignal[] = ['speaking', 'interrupting', 'next', 'yielding', 'backchannel', 'wants', 'thinking', 'listening', 'away'];

export type FloorUrgency = 'low' | 'normal' | 'urgent';
/** answer: to a question · add: a fact · correct: something said is wrong · object: disagrees · result: the agent's work has news. */
export type BidKind = 'answer' | 'add' | 'correct' | 'object' | 'result';
/** Where a bid came from: the listener pass, the agent's own call.bid, the person's tap, a raised hand in a meeting, an outside agent. */
export type BidBy = 'luna' | 'agent' | 'person' | 'hand' | 'ext';
export type FloorReact = 'agree' | 'doubt';

export interface FloorBid {
  id: string;
  party: PartyId;
  kind: BidKind;
  urgency: FloorUrgency;
  /** ≤ BID_ABOUT_CHARS, in the call's language, shown on the chip and read by the speaking mouth. */
  about: string;
  at: number;
  expiresAt: number;
  by: BidBy;
  /** Its mouth is warm (it can start in < 1 s). */
  warm?: boolean;
  /** The seat's hand is up for it (meeting). */
  hand?: boolean;
}

export interface FloorPartyState {
  party: PartyId;
  name: string;
  human: boolean;
  signal: FloorSignal;
  since: number;
  /** wants / interrupting: the bid's about and urgency. */
  about?: string;
  urgency?: FloorUrgency;
  react?: { kind: FloorReact; until: number };
  lastSpokeAt?: number;
  /** speaking: ms of the running turn. */
  spokeMs?: number;
  /** A turn spoken by another agent's voice (no free mouth): that agent. */
  via?: AgentParty;
  /** The person set "only when asked" for this agent. */
  asked?: true;
}

// ------------------------------------------------------------------ the floor

export type FloorPolicyKind = 'call' | 'meeting';
export interface FloorPolicy {
  kind: FloorPolicyKind;
  /** AIs wait this long after a human turn for another human (call: 0 when the person is the only human). */
  humanFirstMs: number;
  /** meeting: bids get the floor only after this much total silence (0 = at the TRP). */
  bidSilenceMs: number;
  /** A low bid may speak after this much silence; null: never (shown only). */
  lowAfterMs: number | null;
  aiChainMax: number;
  wrapUpMs: number;
  maxAiTurnMs: number;
  backchannelMs: number;
  bidTtlMs: number;
  /** meeting: raise the seat's hand when a bid waits this long while a human speaks; null: never. */
  handAfterMs: number | null;
  /** An AI may interject into another AI after it spoke this long (urgent correct/object only), with this grace to yield. */
  interjectAfterMs: number;
  interjectGraceMs: number;
}
export const FLOOR_POLICY_CALL: FloorPolicy = { kind: 'call', humanFirstMs: 500, bidSilenceMs: 0, lowAfterMs: 2_500, aiChainMax: 3, wrapUpMs: 20_000, maxAiTurnMs: 60_000, backchannelMs: 600, bidTtlMs: 20_000, handAfterMs: null, interjectAfterMs: 5_000, interjectGraceMs: 4_000 };
export const FLOOR_POLICY_MEETING: FloorPolicy = { kind: 'meeting', humanFirstMs: 700, bidSilenceMs: 1_000, lowAfterMs: null, aiChainMax: 2, wrapUpMs: 20_000, maxAiTurnMs: 45_000, backchannelMs: 600, bidTtlMs: 30_000, handAfterMs: 3_000, interjectAfterMs: 5_000, interjectGraceMs: 4_000 };

/** Human speech end → TRP (with the final transcript), and without a final. DESIGN §3.3. */
export const TRP_SILENCE_MS = 500;
export const TRP_NO_FINAL_MS = 1_200;
/** Duck depth at the edge, and how long a backchannel signal shows. */
export const DUCK_DB = -12;
export const BACKCHANNEL_SHOW_MS = 1_500;
/** Short sounds that do not take the floor (lower case, compared without punctuation). */
export const BACKCHANNEL_WORDS: readonly string[] = ['mhm', 'hm', 'hmm', 'ja', 'jaja', 'genau', 'okay', 'ok', 'aha', 'stimmt', 'yes', 'yeah', 'right', 'sure', 'uh-huh', 'mm-hmm'];

export type NextWhy = 'tap' | 'named' | 'focus' | 'bid' | 'resume';

export interface FloorState {
  policy: FloorPolicyKind;
  holder?: PartyId;
  holderSince?: number;
  next?: { party: PartyId; why: NextWhy };
  /** The agent the person talks with – the default answerer. */
  focus?: AgentParty;
  /** Waiting bids, in grant order. */
  queue: FloorBid[];
  parties: FloorPartyState[];
  /** AI turns since the last human turn. */
  aiChain: number;
  /** An AI cut by an interjection, to get the floor back (rule 6). */
  resume?: AgentParty;
  /** The last TRP. */
  trpAt?: number;
  /** The person's ✋: every AI yields at its next soft TRP. */
  personHand?: boolean;
}

// ------------------------------------------------------------------ the arbiter (calls/floor/arbiter.ts): a pure step

export type FloorInput =
  | { t: 'speech'; party: PartyId; on: boolean; at: number; level?: number }
  | { t: 'partial'; party: PartyId; text: string; at: number }
  | { t: 'final'; party: PartyId; text: string; at: number }
  /** An AI mouth's answer: started, ended a sentence (soft TRP), done; text so far. */
  | { t: 'answer'; agent: AgentParty; phase: 'start' | 'sentence' | 'done'; text?: string; at: number }
  | { t: 'bid'; bid: Omit<FloorBid, 'id' | 'expiresAt'> }
  | { t: 'unbid'; party: PartyId; bidId?: string; why: 'done' | 'dismissed' | 'replaced' | 'expired' }
  | { t: 'react'; party: AgentParty; kind: FloorReact; at: number }
  /** The person's taps (calls.floor.*). */
  | { t: 'tap'; op: 'grant' | 'dismiss' | 'cut' | 'hand' | 'mode'; party?: PartyId; bidId?: string; on?: boolean; asked?: boolean; at: number }
  | { t: 'mouth'; agent: AgentParty; state: MouthPhase; at: number }
  /** The last listener pass: should the focus answer the last human turn. */
  | { t: 'live'; live: boolean; at: number }
  | { t: 'roster'; parties: Array<Pick<FloorPartyState, 'party' | 'name' | 'human'>>; focus?: AgentParty; at: number }
  | { t: 'tick'; at: number };

export type FloorEffect =
  /** Output of a mouth at its leg: open (heard) or closed. */
  | { t: 'gate'; agent: AgentParty; open: boolean }
  | { t: 'duck'; agent: AgentParty; on: boolean }
  /** Input to a mouth at its leg: hears the room or deaf. */
  | { t: 'hear'; agent: AgentParty; on: boolean }
  | { t: 'cut'; agent: AgentParty; by: PartyId; heardText?: string }
  /** The mouth's floor line (inform key 'floor', replaces the last). */
  | { t: 'inform'; agent: AgentParty; text: string }
  /** Say this now (a granted bid's about). */
  | { t: 'tell'; agent: AgentParty; text: string }
  | { t: 'open'; agent: AgentParty; reason: 'bid' | 'grant' }
  | { t: 'close'; agent: AgentParty }
  /** No free mouth: the focus mouth speaks this agent's turn in its name. */
  | { t: 'through'; agent: AgentParty; via: AgentParty; text: string }
  /** A granted listening agent comes in (hub.setRole 'in', by 'gate'); addressed: the Bridge wakes it if idle. */
  | { t: 'role'; agent: AgentParty; addressed: boolean }
  | { t: 'hand'; up: boolean }
  /** Ask for a listener pass (calls/live, F2). */
  | { t: 'pass'; reason: 'trp' | 'midturn'; text?: string }
  /** A line for the agent's next "## Live call" ("The person dismissed my wish (…)"). */
  | { t: 'note'; agent: AgentParty; text: string };

export interface FloorStep { state: FloorState; effects: FloorEffect[] }
export type FloorStepFn = (state: FloorState, input: FloorInput, now: number, policy: FloorPolicy) => FloorStep;

/** The floor as the other runtime parts use it (F2 listener pass, F3 mouths, F4 meetings). Reached by floorOf(services) (calls/floor/floor-of.ts). */
export interface FloorApi {
  state(callId: string): FloorState | undefined;
  input(callId: string, input: FloorInput): void;
  onEffect(listener: (callId: string, effect: FloorEffect) => void): () => void;
}

// ------------------------------------------------------------------ the listener pass (calls/live/gate*.ts, F2)

export interface ListenerCard extends RosterCard {
  /** The agent's own words of what it listens for (call.listen), ≤ LISTENS_FOR_CHARS. */
  listensFor?: string;
}
export interface ListenerBid { agentId: string; urgency: FloorUrgency; kind: Exclude<BidKind, 'result'>; about: string }
export interface ListenerAnswer {
  /** Should the focus answer the last human turn. */
  live: boolean;
  bids: ListenerBid[];
  reacts: Array<{ agentId: string; react: FloorReact }>;
  /** Agents whose earlier bid the conversation has covered. */
  done: string[];
  /** Only when the pass asked for it (every LISTENER_SUMMARY_EVERY passes), ≤ 250 tokens. */
  summary?: string;
  by: 'luna' | 'fallback';
  ms: number;
}
export const LISTENER_MAX_BIDS = 3;
export const LISTENER_MAX_URGENT = 1;
export const LISTENER_MAX_CARDS = 12;
export const LISTENER_LINES = 6;
export const LISTENER_MIDTURN_MS = 6_000;
export const LISTENER_MIN_GAP_MS = 1_500;
export const LISTENER_SUMMARY_EVERY = 10;
export const LISTENS_FOR_CHARS = 160;
export const BID_ABOUT_CHARS = 80;

// ------------------------------------------------------------------ mouths (calls/voice/mouths.ts, F3)

export type MouthPhase = 'opening' | 'warm' | 'speaking' | 'closed';
export interface MouthState {
  agentId: string;
  engine: VoiceEngineId;
  /** The provider's voice name it speaks with. */
  voice?: string;
  phase: MouthPhase;
  /** It hears the room now. */
  hearing: boolean;
  focus?: true;
  openedAt: number;
  lastSpokeAt?: number;
  /** API engines: money so far at list price (an estimate). */
  costUsd?: number;
}
/** A mouth closes this long after its last turn unless it gets a bid or the floor. */
export const MOUTH_WARM_MS = 20_000;
/** Mouths open at once per call on API-key engines, unless settings say otherwise. */
export const MOUTHS_API_DEFAULT = 3;

/** calls.legControl: to the device or seat that plays a mouth. */
export interface LegControl { callId: string; agentId: string; op: 'gate' | 'duck' | 'hear'; on: boolean }

// ------------------------------------------------------------------ outside meetings (runtime/meetings, F4)

export type MeetingPlatform = 'google-meet' | 'teams' | 'zoom';
/** Only browser-guest is built; recall, teams-graph, zoom-rtms would implement MeetingConnector later. */
export type MeetingConnectorId = 'browser-guest';
export type SeatPhase = 'starting' | 'lobby' | 'in' | 'left' | 'refused' | 'failed';

export interface MeetingParticipant {
  /** Stable within the meeting (hash of the platform's id or the name); the floor party is `guest:<key>`. */
  key: string;
  name: string;
  guest?: boolean;
  host?: boolean;
  muted?: boolean;
  speaking?: boolean;
  hand?: boolean;
  /** Our own seat. */
  seat?: true;
  /** The person marked this row "That's me". */
  me?: true;
}

export interface MeetingState {
  platform: MeetingPlatform;
  connector: MeetingConnectorId;
  /** The link without passcode or token parameters. */
  url: string;
  title?: string;
  seat: { name: string; agentId: string; device: string; phase: SeatPhase; why?: string; since: number };
  participants: MeetingParticipant[];
  /** Where the text comes from: the platform's captions, the focus mouth's own transcript, or none. */
  captions: 'platform' | 'voice' | 'off';
  hand: boolean;
}

export interface MeetingJoinRequest {
  url: string;
  /** The chat the call lives in (default: where it was started; the Calls page: the standing "Calls" chat). */
  conversationId?: string;
  lead?: string;
  /** Agents that listen from the start. */
  agents?: string[];
  seatName?: string;
  /** The PC whose browser holds the seat (default: the call's holder). */
  device?: string;
  why?: string;
}
export interface MeetingJoinResult { callId: string; conversationId: string; phase: SeatPhase; note: string }

/** What a connector reports (runtime/meetings/meeting-state.ts is the sink). */
export interface MeetingSink {
  phase(phase: SeatPhase, why?: string): void;
  participants(list: MeetingParticipant[]): void;
  /** Mixed meeting audio, PCM16 LE mono 24 kHz. */
  audio(pcm: Uint8Array): void;
  level(key: string | 'room', level: number): void;
  speaking(key: string, on: boolean): void;
  line(key: string, name: string, text: string, final: boolean): void;
  hand(key: string, up: boolean): void;
  ended(reason: string): void;
}
export interface MeetingSeat {
  /** Our mouths' audio into the meeting, PCM16 LE mono 24 kHz. */
  say(pcm: Uint8Array): void;
  gate(open: boolean): void;
  duck(on: boolean): void;
  raiseHand(up: boolean): Promise<void>;
  chat(text: string): Promise<void>;
  leave(): Promise<void>;
}
export interface MeetingConnector {
  readonly id: MeetingConnectorId;
  platforms: readonly MeetingPlatform[];
  join(request: MeetingJoinRequest & { platform: MeetingPlatform; seatName: string }, sink: MeetingSink, signal?: { aborted: boolean }): Promise<MeetingSeat>;
}

// ------------------------------------------------------------------ agent tools' results

export interface CallBidResult { bidId?: string; state: 'queued' | 'next' | 'speaking' | 'refused'; position?: number; why?: string }
export interface CallListenResult { listensFor: string }
export interface MeetingLeaveResult { left: boolean }

// ------------------------------------------------------------------ settings (Settings.calls.floor, Settings.meetings)

export interface FloorSettings {
  /** 'off' until per-agent voices land; then the default can be enabled. */
  mode: 'on' | 'off';
  /** Mouths at once on API-key engines. */
  maxMouths?: number;
  /** Agents set to "only when asked". */
  asked?: string[];
}
export const FLOOR_SETTINGS_DEFAULT: FloorSettings = { mode: 'off' };

export interface MeetingSettings {
  /** "{lead} (AI) · {company}". */
  seatName: string;
  /** Posted in the meeting chat after admission; {lead} {person}. Goes out under the person's name. */
  disclosure: string;
  /** Per platform: the display name the person marked "That's me". */
  me?: Partial<Record<MeetingPlatform, string>>;
  lobbyMaxMin: number;
  /** Leave when alone this long. */
  aloneMaxMin: number;
}
export const MEETING_SETTINGS_DEFAULT: MeetingSettings = {
  seatName: '{lead} (AI) · {company}',
  disclosure: "Hi, I'm {lead}, an AI assistant for {person} (Autark). I listen, transcribe and may speak. Ask me to leave any time.",
  lobbyMaxMin: 10,
  aloneMaxMin: 5,
};

// ------------------------------------------------------------------ methods and events

declare module '../api/methods.ts' {
  interface Methods {
    /** F1. The person's taps on the floor. */
    'calls.floor.grant': { params: { callId: string; party: PartyId }; result: FloorState };
    'calls.floor.dismiss': { params: { callId: string; bidId: string }; result: FloorState };
    'calls.floor.cut': { params: { callId: string; agentId: string }; result: FloorState };
    'calls.floor.hand': { params: { callId: string; up: boolean }; result: FloorState };
    'calls.floor.mode': { params: { agentId: string; asked: boolean; callId?: string }; result: { asked: string[] } };
    /** F1. An outside agent of the chat (connector) bids; agents use the tool call.bid. */
    'calls.floor.bid': { params: { callId: string; about: string; urgency?: FloorUrgency; kind?: BidKind }; result: CallBidResult };
    /** F1. The device holding the media reports the person's speech and level (≤ 10/s). */
    'calls.floor.speech': { params: { callId: string; on: boolean; level: number; at: number }; result: { ok: true } };
    /** F4. */
    'meetings.join': { params: MeetingJoinRequest; result: MeetingJoinResult };
    'meetings.leave': { params: { callId: string }; result: MeetingLeaveResult };
    'meetings.me': { params: { callId: string; key: string | null }; result: MeetingState };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** F1. Levels of the parties of a call (topic: the call's chat), ≤ 10/s, only while a screen shows the call. */
    'calls.levels': { callId: string; at: number; levels: Partial<Record<PartyId, number>> };
    /** F1 → F3. Gate, duck or hear a mouth at the device that plays it. */
    'calls.legControl': LegControl;
  }
}
