// Shared shapes of one agent turn (dispatcher ↔ turn executor ↔ its phases).
// B-054: a turn carries its wakes' origin (TurnRequest.origin) and its thread (TurnPlan.thread, threadKey in
// shared/model/origin.ts) – native sessions and turn state are keyed by the thread: 13.11.2026 the agent's one main
// thread, a split's part its own.
// Owns: request/plan/attempt/outcome types, plus `effectful` – whether a tool call did something (the ownership loop's
// progress signal, tasks/next.ts).
// Never: other behaviour.

import type { CacheTokens, EarlierTurn, Engine, EngineTurnResult, TurnInputItem } from '../engines/types.ts';
import type { PromptParts, RouteRequest, RunInitiatorCandidate } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { Account, Effort, EngineId, RouteDecision } from '../../shared/model/providers.ts';
import type { AgentActivity, RunStatus, WakeReason } from '../../shared/model/runs.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import type { Origin } from '../../shared/model/origin.ts';
import type { SplitTurn } from '../../shared/model/splits.ts'; // B-057
import type { ActionCategory, ToolSpec } from '../tools/types.ts';
import { CODE_EXEC, CODE_WAIT } from '../engines/code-mode.ts'; // B-080: the script wrapper is no work in itself
import type { SessionBinding } from './sessions.ts';
import type { Held } from './volatile-delta.ts';
import type { AttemptCost } from '../models/pricing.ts';

/** One tool call of a turn: our tools with their category, engine-native ones by name. */
export interface ToolUse {
  name: string;
  /** Category of one of our tools; undefined for engine-native tools (judged by name). */
  category?: ActionCategory;
  native: boolean;
  /** False when the call failed or was refused; undefined while unknown. */
  ok?: boolean;
}

/** Engine-native tools that only look (Claude/Codex/ACP agent names). */
const LOOKS = /^(read|view|grep|glob|ls|list|search|find|web_?search|web_?fetch|fetch|todo_?read|notebook_?read)$/i;

/**
 * True when the call did something (it can change something, or it is task work) and did not fail.
 * B-080: Codex code mode's script wrapper (`exec`, `wait`) counts by the calls it makes – the nested shell and our tools
 * are journaled as their own calls –, so a script that only read is no work.
 */
export function effectful(use: ToolUse): boolean {
  if (use.ok === false) return false;
  if (use.native && (use.name === CODE_EXEC || use.name === CODE_WAIT)) return false;
  if (use.native) return !LOOKS.test(use.name.replace(/^mcp__\w+__/, ''));
  return use.category !== 'read' && (use.category !== 'think' || /^(tasks|schedules|agents|human)\./.test(use.name));
}

/** Live handles the dispatcher uses while a turn runs (steer, cursor bookkeeping). */
export interface TurnControl {
  engine?: Engine;
  /** A cut attempt shares the turn's release deadline if the engine ignores its signal. */
  waitForAttempt?<T>(pending: Promise<T>, signal: AbortSignal): Promise<T>;
  /** Highest message seq included in this turn's input. */
  lastSeq: number;
  /** Highest seq steered into the running turn (advanced together with lastSeq): offered, so never offered twice. */
  steeredSeq: number;
  /** 07.11.2026: other chats' lines folded into this turn (dispatch-steer.ts steerOther), by chat: the highest seq folded and whether the waiting line was written there. */
  others?: Map<string, { seq: number; told?: boolean }>;
  /** 08.12.2026: lines offered to an engine that confirms later (Engine.steerConfirms) and no model request has had yet. */
  unconfirmed?: Set<OfferedLines>;
  /** 6.1.39: what this turn read of wakes that still wait, by their key; they go once it is done (read-wakes.ts). */
  wakesRead?: Map<string, string>;
  /** 6.1.39: for each note and line the session of this attempt was told on the way (dispatch-steer.ts push), what makes it unread again: a run that goes on without that session never had it (turn.ts bindTurn). */
  told?: Array<() => void>;
  /** Why the dispatcher aborted the turn (the first abort decides): the human pressed Stop or
   *  Cancel, an important message took over, or the runtime shuts down. */
  stopKind?: StopKind;
  /** The 'human' abort came only because the turn's task was ended or given away (tasks/owners.ts); absent: a person pressed Stop. */
  taken?: true;
}

/** One steered stretch of a chat: the lines after `after` up to `upTo`. */
export interface OfferedLines { conversationId: string; after: number; upTo: number }

/**
 * What the turn had of a chat, the one definition: in its own chat the input, then the steered lines; in another the lines
 * folded in; never past a line that was only offered. 0: nothing of it.
 */
export function hadTo(control: Pick<TurnControl, 'lastSeq' | 'steeredSeq' | 'others' | 'unconfirmed'>, chatId: string | undefined, ownChat: string | undefined): number {
  const own = chatId === ownChat;
  let to = own ? control.steeredSeq : control.others?.get(chatId!)?.seq ?? 0;
  for (const lines of control.unconfirmed ?? []) if (lines.conversationId === chatId) to = Math.min(to, lines.after);
  return own ? Math.max(control.lastSeq, to) : to;
}

export type StopKind = 'human' | 'urgent' | 'shutdown';

export interface TurnRequest {
  runId: string;
  /** Private candidate consumed at run creation, excluded from planning and retries. */
  initiator?: RunInitiatorCandidate;
  agentId: string;
  conversationId?: string;
  taskId?: string;
  reason: WakeReason;
  /** B-054: what started the run (the wake group's origin: a mail, a schedule, task news …); absent on plain chat and task wakes. */
  origin?: Origin;
  /** B-054 fix: the note of the outside event that origin came from (WakeGroup.originNote). */
  originNote?: string;
  notes: Array<{ text: string; at: number; reason?: WakeReason }>;
  /** An earlier attempt in this same run failed; the next input can explain its retry. */
  interruption?: { at: number; reason: string; /** The restart line the retry reads (agents/restart-note.ts). */ note?: string };
  /** WS7 C: a wake of this run was claimed before (a redelivery after a failed or stopped run). */
  redelivered?: boolean;
  signal: AbortSignal;
  control: TurnControl;
  /** Short live status ("running tests"). */
  onStatus?(note: string): void;
  /** A tool call (ours or engine-native) started (true) or ended (false) – the turn's tool boundaries (dispatch-boundary.ts). */
  onTool?(callId: string, running: boolean): void;
  /** B-048 E4.5: what the turn runs on – at route time and again after a renewal, rebuild or failover (turn.ts bindTurn). */
  onRoute?(route: TurnRoute): void;
  /** The turn is about to run on this engine: resolves once there is a place for the engine's program (a phone allows few, dispatch-memory.ts program()). */
  beforeEngine?(engine: EngineId): Promise<void>;
  /** B-057: set on a split's turn (reason 'split', its lane – no conversationId, no taskId; thread `split:<id>`). */
  split?: SplitTurn;
}

/**
 * B-048 E4.5: the route fields of AgentActivity (catalog model id, display name, effort, engine); B-080: `accountId` – the
 * account the turn runs on (an in-turn model switch stays on it, dispatch-runs.ts setModelInTurn), never shown; B-083:
 * `temperature`/`temperatureSent` – the turn's temperature and whether its engine sends it.
 */
export type TurnRoute = Required<Pick<AgentActivity, 'model' | 'modelName' | 'effort' | 'engine'>> & Pick<AgentActivity, 'temperature' | 'temperatureSent' | 'local'> & { accountId?: string };

export interface TurnPlan {
  agent: Agent;
  mode: ModeInfo;
  task?: TaskView;
  conversationId?: string;
  /** B-054: what started the run (TurnRequest.origin). */
  origin?: Origin;
  /** threadKey of the turn (MAIN_THREAD, or a part's `split:<id>`) – the key of its session, turn state and ledger. */
  thread: string;
  memberCursor: number;
  /** Ids of lines after `memberCursor` that the part of this turn has read all the same (splits/stays.ts). */
  came?: readonly string[];
  /** Reply to a spoken call line; typed messages and task turns stay in the chat. */
  callId?: string;
  /** B-080: what this turn is asked – the routing category's text (the person's newest line, else the task); undefined: the mode's own category. */
  focus?: string;
  /** WS7 C: pointers for a new human line (knowledge hint), found once per plan; buildTurn puts them before the new lines. */
  hint?: string;
  /** What plugins add before this turn (plugins/turn-lines.ts), asked once per plan; it settles within 2 s and never fails. */
  pluginLines?: Promise<string[]>;
  /** The model the thread's live session is on: the turn stays on it while nothing names another (routing/router.ts). */
  on?: string;
  /** The effort asked for this turn (my next step over my task's). */
  effort?: Effort;
  /** B-078/B-080: the temperature (0..2) the agent's model.set request in force asked for (next step over task) – engines that take one send it. */
  temperature?: number;
  /** B-080: the `at` of the next-step model.set request this turn read (next-route.ts) – turn.ts deletes that one as its engine starts; one written since holds for the next turn. */
  nextStepAt?: number;
  needsVision: boolean;
  /** No connected model can read images: the turn runs without them and the agent is told. */
  imagesHidden?: boolean;
  /** B-057: the split this turn works for (TurnRequest.split). */
  split?: SplitTurn;
}

export interface RoutedTurn {
  route: RouteDecision;
  engine: Engine;
  account: Account;
  model: string; // provider model id
  modelName: string; // display name for meta/status lines
  contextWindow?: number;
  session?: SessionBinding;
  prompt: PromptParts;
  /** Our tools passed natively to the engine (buildTurn: the same offer the prompt key covers). */
  tools?: ToolSpec[];
  /** S2: the tool names the MCP hub serves this turn (its lease) – the same offer the prompt key covers. */
  hubTools?: string[];
  /** sha256 of the stable prompt + sorted offered tool names; saved with the session (SES2). */
  promptKey?: string;
  /** What a turn without a session knows from before, as turns ahead of the live block and `input` (context/fresh-start.ts; engines with caps.history). */
  earlier?: EarlierTurn[];
  input: Array<Extract<TurnInputItem, { type: 'text' | 'image' | 'audio' }>>; // audio: a voice message for a model that hears (context/voice-input.ts)
  lastSeq: number;
  /** The volatile sections the session holds once this turn finishes (turn-finish records them; volatile-delta.ts). */
  volatileSent?: Held;
  /** What this turn's live block tells once ("## Read by", context/read-receipts.ts): marked told as its attempt starts (turn-attempt.ts); returns the undo for an attempt the model never answered. */
  onGiven?: () => () => void;
  /** The fold this turn's fresh session reads (agents/compact.ts); applied when the turn ends done. */
  foldAt?: number;
  /** B-057 S6: the split parts whose results ("Split results") are in this turn's input (gathered when it ends 'done'). */
  splitParts?: string[];
}

export interface AttemptResult {
  result: EngineTurnResult;
  streamed: string;
  reasoning: string;
  toolCalls: number;
  /** What ran (our tools with their category, engine-native by name) – the progress signal. */
  tools?: ToolUse[];
  /** inputTokens: all input; the cached part beside it as the engine's result reported it (CacheTokens). */
  usage: { inputTokens: number; outputTokens: number; costUsd?: number; contextTokens?: number } & CacheTokens;
  /** After a failover (mergeAttempts) `usage` sums both attempts (run, budget); this is the final
   *  attempt's own usage – the model outcome's cost, like `ms`, is per attempt. */
  lastUsage?: AttemptResult['usage'];
  /** The final attempt's price and, after mergeAttempts, the earlier attempts' – each fixed as it ended (turn-cost.ts). */
  cost?: AttemptCost;
  earlier?: AttemptCost[];
  /** Package C: the running total the engine reported for the session this attempt ended on (finishTurn keeps it with that session's binding). */
  costTotal?: { ref: string; usd: number };
  ms: number;
}

export interface TurnOutcome {
  runId: string;
  status: RunStatus | 'skipped';
  messageId?: string;
  /** Why it failed. */
  error?: string;
  /** Set-up errors and unknown effects must not trigger a speculative retry. */
  manual?: boolean;
  /** A known outage or transient failure: keep the original work with this restart note. */
  wait?: { note: string };
  /** The turn ended because its model declined it (agents/declined.ts): its wakes are never retried. */
  declined?: boolean;
}
