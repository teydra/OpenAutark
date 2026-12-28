// Run model: what agents actually did (turns, tool calls, effects). Used for the agent
// insight view, audit, cost accounting, recovery and routing outcome statistics.
// B-054: a run is started by an origin (shared/model/origin.ts); it has a chat only when its origin is one.
// B-083 (owner 08.11.: "was sie gerade … nimmt … und dass es wirklich auch stimmt"): a turn's temperature – the agent's own
// request, else the person's suggestion – rides on its activity, its run's route and its chat row, with whether its engine
// really sent it (an HTTP engine whose model samples with one) or the model samples at its own setting (the value is then
// the agent's stance for the step); the row carries it in one shown form (shownTemperature).
// B-089 (11.11.2026: what a run costs, written down): a run keeps its cached input and its model calls, its route where
// its effort came from (EffortBy) – so a change to the token economy can be proven from the app's own database.
// Owns: shapes and the shown form of a temperature. Never: invents inner thoughts – only provider-visible summaries.

import type { Effort, EngineId } from './providers.ts';
import type { Origin } from './origin.ts';

export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'interrupted' | 'unknown';

export type WakeReason =
  | 'message' // new message for the agent
  | 'task' // task assigned/claimable/news
  | 'schedule' // a reminder fired
  | 'answer' // human answered a widget/approval
  | 'child' // a delegated agent finished
  | 'retry' // ownership loop retry
  | 'review' // manager review / heartbeat
  | 'manual'
  | 'event' // B-054: something outside happened (a new mail, a connector or webhook push) – the origin says what
  | 'split' // B-057: the run of a split (shared/model/splits.ts) – never a queued wake
  | 'fold'; // KI-Runde 17.11.2026: the run in which an agent writes its hand-over when its context was folded – no run of this kind starts any more (owner 29.11.2026: the agent folds itself, context/ledger/fold.ts); old journal rows still carry it

export interface Run {
  id: string;
  agentId: string;
  conversationId?: string;
  taskId?: string;
  trigger: WakeReason;
  engine?: EngineId;
  model?: string;
  effort?: Effort;
  accountId?: string;
  deviceId?: string;
  status: RunStatus;
  startedAt?: number;
  endedAt?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** B-089: the part of inputTokens the provider served from its cache, over the turn's attempts (absent: not reported). */
  cachedTokens?: number;
  /** Package C (17.11.2026): the part of inputTokens the turn wrote into the provider's cache (absent: not reported). */
  cacheWriteTokens?: number;
  /** B-089: how many model requests the turn made (absent: its engine gives no count – never a guess). */
  modelCalls?: number;
  costUsd?: number;
  error?: string;
  summary?: string; // one line ("edited timeline, rendered preview")
  /** B-083: `temperature` – the turn's (absent: none), `temperatureSent` – its engine put it on the wire.
   *  B-089: `effortBy` – where the turn's effort came from (absent: an older run, or a route that did not say).
   *  17.11.2026: `standIn` – the model this turn ran on stands in for the one it should have run on, which could not run
   *  (routing/router.ts); such a model is not the agent's settled one, so its next boundary lets its kind decide again. */
  route?: { reason: string; by: string; category: string; temperature?: number; temperatureSent?: boolean; effortBy?: EffortBy; standIn?: true };
  origin?: Origin; // B-054: what started it (runs.source/source_label); absent on chat and task runs without one
  splitId?: string; // B-057: the split this run worked for (runs.split_id, shared/model/splits.ts); absent on every other run
}

export type RunItemKind = 'tool_call' | 'tool_result' | 'reasoning' | 'plan' | 'effect' | 'approval' | 'note' | 'error';

export interface RunItem {
  id: string;
  runId: string;
  seq: number;
  kind: RunItemKind;
  name?: string; // tool name
  data: Record<string, unknown>; // truncated; big outputs are blob refs
  effectStatus?: 'none' | 'pending' | 'confirmed' | 'unknown' | 'failed';
  idemKey?: string;
  createdAt: number;
}

/**
 * One running run – the one source of "who is working": an agent works exactly while it has one (the dispatcher's, from
 * before routing to its end, whatever the end; or a run of another of the person's PCs). Windows,
 * phones and the other PCs hear the list as agent.activity / agents.activity (runtime/chat/live.ts adds `step` and `chats`),
 * a page that asked agents.follow only what changed in it (rpc/follow-runs.ts).
 */
export interface AgentActivity {
  agentId: string;
  runId: string;
  conversationId?: string; // the chat whose line woke it (a split part: its group's chat)
  taskId?: string;
  note: string; // short live status line
  startedAt: number;
  /** What it does now: the agent's own sentence or its current step ("Reading invoices.pdf"); absent: none yet. */
  step?: string;
  /** `step` in the person's own words, without a file, command or tool ("Looking through files", text/plain-step.ts): the work view's line while no helper wrote one. */
  plain?: string;
  /** b1 G3 (20.12.2026): when `step` became its step – the work view says how long this one step runs beside the whole run. */
  stepSince?: number;
  /** 2.1.189: its `step` is a wait – for tests, for checks on GitHub, for memory; the step's own words say for what. */
  waiting?: true;
  /** The chats it works for – where it shows as working (runtime/chat/live.ts decides); absent or empty: none. */
  chats?: string[];
  // B-048 E4.5 (ACTIVITY-UI): what the run runs on right now – set at route time and again after a
  // failover or a session renewal/rebuild (agents/turn.ts bindTurn → dispatch-runs.ts), absent while routing.
  model?: string; // catalog model id (RouteDecision.modelId)
  modelName?: string; // display name
  effort?: Effort;
  engine?: EngineId;
  /** 3.4.77a: the turn's account runs its model on this PC (engines/provider-outage.ts localRuntime) – a lean turn (context/prompt-stable.ts); absent: not. */
  local?: true;
  /** B-083: the turn's temperature (absent: none) and whether its engine sends it (false: the model samples at its own setting). */
  temperature?: number;
  temperatureSent?: boolean;
  origin?: Origin; // B-054: what started the run (the agent page shows its label when there is no task)
  /** B-057: set when the run is a split's (its lane `<agentId>#<splitId>`); the agent's main turn has none. */
  split?: { id: string; groupId: string; idx: number; of: number; parentRunId: string; title: string };
  /** 11.12.2026: the turn is claimed but waits at the memory gate and has not started – 'memory': this PC is short of free memory; 'busy': Autark runs many turns; 'budget': Autark uses all the memory it may; 'programs': on a phone, all places for programs are taken. Absent: it runs. The one reading of the gate's state (dispatch-runs.ts); the call card and the call voice (calls/live/digest.ts) read it here. */
  queued?: 'memory' | 'busy' | 'budget' | 'programs';
  /** Tool calls waiting for their output right now (absent: none). */
  toolCalls?: number;
  /** F10 (16.11.2026): the run is on another of the person's PCs (devices/sync/live.ts) – only in what windows and phones hear; absent: on this PC. */
  deviceId?: string;
  /** 22.11.2026: the run is a context fold (none starts since 29.11.2026) – the work view says so instead of its step. */
  fold?: true;
  /** 11.12.2026: its `step` is the model's own reasoning headline (in whatever language it thought in) – a person who does not read English sees "Thinking" instead (ui/chat/live-text.ts THINKING_TEXT). */
  thinking?: true;
  /** the short progress lines it has right now, one per chat it works for at most (runtime/chat/glance.ts); absent: its step says it. */
  glances?: RunGlance[];
}

/** What the work view says about a running job in the one chat it was written for (runtime/chat/glance.ts): a small graphic
 *  with about two words, or a short sentence, or both. The window draws it (ui/chat/WorkPicture.tsx) – data only, never markup. */
export interface RunGlance {
  chatId: string;
  /** What is being done, in the person's own words. */
  stage?: string;
  /** One to three words that name the graphic and stand beside it in place of `stage`. */
  label?: string;
  /** How far: `done` of `total` `unit`, or a `percent` its worker named. `scope: group` counts the whole split group, not this part. */
  done?: number; total?: number; unit?: string; percent?: number; scope?: 'group';
  /** The job's own milestones in order; `at`: the one it is at now, from 0. */
  steps?: { names: string[]; at: number };
  /** Its split parts side by side, as this PC knows them. */
  parts?: GlancePart[];
  /** A few amounts its worker named, to compare. */
  chart?: Array<{ label: string; value: number }>;
  /** A calm moving line: work goes on, how far is not known. */
  flow?: true;
  /** Where the job stands: `lead` first, `sum` told together with others by `sum`, one sentence for `of` jobs. Absent: a line. */
  place?: 'lead' | 'sum'; sum?: string; of?: number;
}
export interface GlancePart { name: string; state: 'open' | 'now' | 'done' | 'off' }

/** The running runs that work for `chatId` (their `chats`), in start order – the one rule for "working in this chat". */
export function runsFor(active: readonly AgentActivity[], chatId: string): AgentActivity[] {
  return active.filter((run) => run.chats?.includes(chatId)).sort((a, b) => a.startedAt - b.startedAt);
}

/**
 * B-089 (11.11.2026): where a turn's effort came from (routing/previous.ts startEffortBy) – the agent's own request, the
 * agent's fixed effort, the previous turn's kept effort, or the default (policy or category; an older run may hold 'chat'). Stored as runs.route.effortBy, carried on the route as RouteDecision.effortBy.
 */
export type EffortBy = 'request' | 'agent' | 'previous' | 'default';

declare module './providers.ts' {
  interface RouteDecision {
    /** B-089: where `effort` came from before clamping (absent: a route built without startEffortBy). */
    effortBy?: EffortBy;
    /** 17.11.2026: this model stands in for the one the turn should have run on, which cannot run now (routing/router.ts). */
    standIn?: true;
  }
}

/**
 * Addition (PR9, runtime/models/pricing.ts): how a run's cost was judged. Only pay-per-use
 * connections (API key, env key, a Claude Code/Codex API-key login) cost real money – their
 * `costUsd` is booked as the agent's spend: 'provider' = the provider or engine reported it
 * (OpenRouter usage.cost, Claude Code's total_cost_usd), 'list-price' = tokens × the daily
 * OpenRouter list price (ModelInfo.price from the feed), 'prior-price' = tokens × the curated price in model-priors.json,
 * 'unpriced' = no price is known (amount 0 – a price is never invented). 'plan' = a subscription
 * plan: no charge, `notionalUsd` = what the turn would have cost at list price ("plan, no
 * charge"); 'free' = a local runtime or a server without a key.
 */
export type CostBasis = 'provider' | 'list-price' | 'prior-price' | 'unpriced' | 'plan' | 'free';

/** Addition (PR9): merged into Run above – the cost basis and the plan's notional list-price cost. */
export interface Run {
  costBasis?: CostBasis;
  notionalUsd?: number;
}

/** B-083: marks a temperature the model does not take – it samples at its own setting, the value is the agent's stance. */
export const STANCE_MARK = '≈';

/** B-083: a temperature as text – "0.3", "0.25", "1.0". */
export function temperatureText(value: number): string {
  const text = String(Math.round(value * 100) / 100);
  return text.includes('.') ? text : `${text}.0`;
}

/** B-083: the shown form a temperature takes (MessageMeta.temperature): "0.3" where the engine sends it, else "≈0.3". */
export function shownTemperature(value: number, sent: boolean | undefined): string {
  return `${sent ? '' : STANCE_MARK}${temperatureText(value)}`;
}

declare module './chat.ts' {
  interface MessageMeta {
    /** B-083: on a run's finished row, the temperature the turn ran with, in its shown form (agents/turn-finish.ts). */
    temperature?: string;
  }
}
