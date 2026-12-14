// Meetings with AIs, F1/F2 (workspace dev/meetings/SIMPLICITY.md, 07.12.2026): who speaks, who wants to, who is next.
// The owner's words: nobody talks over anyone; everyone sees who speaks and who wants to; the AIs listen and speak when
// they have something. Until per-agent voices land (F3) a call has one voice, so the floor only adds a visible queue,
// the derived signals and the moment a waiting agent is brought in. One floor per call, in CallLiveState.floor, and only
// while the call has at least one agent besides the lead – a one-agent call has none and behaves exactly as before.
// What exists already stays where it is: who speaks is CallAgentState.speaking, who hears is the hub's one ear, whether
// the lead answers is CallVoiceState.mode, and a named agent comes from names.ts.
// Owns: shapes and constants only. Never: logic, keys or tokens.

/** What an agent shows now – derived on read (calls/floor), never stored. Highest first. */
export type FloorSignal = 'speaking' | 'next' | 'wants' | 'listening';
export const FLOOR_SIGNAL_ORDER: readonly FloorSignal[] = ['speaking', 'next', 'wants', 'listening'];

/** An agent's place in line: a wish to speak from the listener pass, or a turn the person asked for by name. One per agent. */
export interface FloorBid {
  agentId: string;
  /** ≤ FLOOR_ABOUT_CHARS, in the call's language, shown on the chip and given to the agent when it gets the floor. */
  about: string;
  at: number;
  expiresAt: number;
  /** The person named this agent: it gets its turn whatever the AI chain says, and no pass takes it away. */
  named?: true;
}

export interface FloorState {
  /** Rule 0: the person speaks, since then (speech start or first partial) until their final. No grant meanwhile. */
  person?: number;
  /** The agent brought in and not yet speaking. Withdrawn back to the queue head when the person starts to speak. */
  next?: { agentId: string; why: 'named' | 'tap' | 'bid'; about?: string; at: number };
  /** Who speaks after `next`: the agents named in the person's final first, in the order said, then bids, first in first out. */
  queue: FloorBid[];
  /** AI turns since the person's last turn. */
  aiChain: number;
  /** The speaking agent's last sign of life (its answer's start or a delta) – the dead-holder guard reads it. */
  aliveAt?: number;
  /** The free voice holds the floor: it sends no deltas, so the holder keeps it until then at the latest. */
  until?: number;
  /** Its words are written and the device only still reads them aloud. */
  read?: true;
}

/** What the floor reads from the call as it is now – passed in, never copied into FloorState. */
export interface FloorView {
  /** The agent the voice speaks as now (CallAgentState.speaking). */
  speaking?: string;
  /** The agents that may bid: every agent in the call or listening to it, but its lead. */
  listening: readonly string[];
  /** When the person's newest final line was heard (the hub's lines) – a pass that read an older one is dropped. */
  heard?: number;
}

// ------------------------------------------------------------------ the pure step (calls/floor/arbiter.ts, F1)

export type FloorInput =
  /** The ear: the person started (speechStarted or first partial) or ended (final, `heard`). */
  | { t: 'person'; phase: 'start' | 'final'; at: number }
  /** Agents named in the person's final (names.ts namedAgents, computed once on the gate path). */
  | { t: 'named'; agentIds: string[]; at: number }
  /** The voice's answer as an agent: started, a delta (keeps a live holder alive), done or its session ended. The free
   *  voice sends `until` with its start, and `said` once its words are written: the device reads them until `until` at the
   *  latest – `done` ends it sooner. */
  | { t: 'answer'; agentId: string; phase: 'start' | 'delta' | 'done' | 'end'; until?: number; at: number }
  | { t: 'answer'; agentId: string; phase: 'said'; until: number; at: number }
  /** A listener pass's bids; heard: the newest final it read – a pass older than the newest final is dropped. asked: the
   *  agents that waited and were put to the pass again – one it does not bid for again leaves the line. */
  | { t: 'bids'; bids: Array<{ agentId: string; about: string }>; asked?: readonly string[]; heard: number; at: number }
  /** The person's taps: "Let speak" and "Not now". */
  | { t: 'tap'; op: 'grant' | 'dismiss'; agentId: string; at: number }
  | { t: 'tick'; at: number };

export type FloorEffect =
  /** Bring the agent in now (hub.setRole 'in', by 'gate', addressed): its post is spoken by the voice as today. */
  | { t: 'grant'; agentId: string; about?: string }
  /** The holder sent nothing for FLOOR_HOLDER_SILENT_MS or its session ended: its turn is over. */
  | { t: 'release'; agentId: string }
  /** Rule 0 while an agent speaks (F3, 08.12.2026): its own mouth is closed – it is deaf and has no barge-in of its own. */
  | { t: 'cut'; agentId: string };

export interface FloorStep { state: FloorState; effects: FloorEffect[] }
export type FloorStepFn = (state: FloorState, input: FloorInput, view: FloorView) => FloorStep;

/** AI turns in a row before the person must speak again. */
export const FLOOR_AI_CHAIN_MAX = 3;
/** A bid's life. */
export const FLOOR_BID_TTL_MS = 20_000;
/** A speaking agent with no answer delta this long has lost its turn (a dead holder must not lock the floor). */
export const FLOOR_HOLDER_SILENT_MS = 2_500;
export const FLOOR_ABOUT_CHARS = 80;

// ------------------------------------------------------------------ the listener pass (calls/live/gate*.ts, F2)

/** One Luna answer for all listening agents; replaces {pick, live, why}. With the floor off, pick = the bids' agentIds. */
export interface ListenerAnswer {
  /** Should the lead answer the person's last turn (false: the voice goes quiet, as today). */
  live: boolean;
  bids: Array<{ agentId: string; about: string }>;
}
export const LISTENER_MAX_BIDS = 2;
/** Hub lines with speaker names the pass reads besides the sentence. */
export const LISTENER_LINES = 6;

// ------------------------------------------------------------------ settings (Settings.calls.floor)

export interface FloorSettings {
  /** off: calls behave as before the floor (the pass still picks who comes in). */
  mode: 'on' | 'off';
}
/** On since 0.3.55 (F3, 0.3.53: 0 of 119 cut voices were another agent's); a profile that set it keeps its choice. Read only through this one. */
export const FLOOR_SETTINGS_DEFAULT: FloorSettings = { mode: 'on' };
