// Internal service contracts of the runtime. Modules depend on these interfaces, not on each
// other's classes, so they can be built, tested (with fakes) and replaced independently.
// The composition root (main.ts) creates the implementations and fills `RuntimeServices`.
// Split by topic: contracts/models.ts, contracts/safety.ts and contracts/voice.ts (re-exported here).
// Owns: interface shapes only. Keep methods few and meaningful; add, never silently change.

import type { Bus } from './bus.ts';
import type { Db } from './db/database.ts';
import type { Host } from './host.ts';
import type { Engine, EngineFile, LiveParts } from './engines/types.ts';
import type { ToolContext, ToolDef, ToolOutput, ToolSpec } from './tools/types.ts';
import type { Agent, AgentPatch, AgentTemplate, OrgNode, Space } from '../shared/model/org.ts';
import type {
  Conversation, ConversationSettings, ConversationSummary, Member, Message, MessageMeta, SendMessageInput, StatusLine,
} from '../shared/model/chat.ts';
import type {
  CreateTaskInput, Task, TaskFilter, TaskResult, TaskView, TodoRepeat,
} from '../shared/model/tasks.ts';
import type { FinishInput, TaskPatch } from './tasks/service.ts';
import type { DesktopTick } from '../shared/model/task-check.ts';
import type { NextRoute } from './agents/next-route.ts';
import type { Handoff, KnowledgeItem, ModeInfo, SkillInfo } from '../shared/model/knowledge.ts';
import type {
  Account, AccountLimits, DetectionReport, Effort, EngineId, ModelInfo, ProviderId, RouteDecision, UsageSummary,
} from '../shared/model/providers.ts';
import type { SecretInfo } from '../shared/model/security.ts';
import type { Device } from '../shared/model/devices.ts';
import type { AgentActivity, Run, RunItem, WakeReason } from '../shared/model/runs.ts';
import type { RunInitiatorEvidence, WakeInitiatorEvidence, WakeQueue } from './contracts/wakes.ts';
export type * from './contracts/wakes.ts';
import type { FileRef, Settings, SettingsPatch } from '../shared/model/system.ts';
import type { UiBlock } from '../shared/blocks/catalog.ts';
import type { ActionDescription } from './tools/types.ts';
import type { AccountService, DecisionService, EngineRegistry, KnowledgeService, ModeService, ModelCatalog, Router, SkillService } from './contracts/models.ts';
import type { DeviceService, FileStore, McpHub, NotificationService, RunJournal, SpendLedger, SecretService, ToolRegistry } from './contracts/safety.ts';
export type * from './contracts/models.ts';
export type * from './contracts/safety.ts';
import type { SpeechToText } from './contracts/voice.ts';
import type { SecurityService } from './security/service.ts';
export type * from './contracts/voice.ts';
/** Addition (CTX4): skill modes on save and skills from agent files (augments contracts/models.ts). */
export type * from './contracts/skills.ts';
export type * from './contracts/cloud.ts'; // 2.1.107: services.cloud, the cloud machines and their jobs
export type * from './contracts/calendar.ts'; // B-041: the calendar and its sources (optional RuntimeServices members)
export type * from './contracts/waits.ts';
export type * from './contracts/splits.ts'; // B-057: services.splits (SplitService), the dispatcher's split lanes

export interface Clock {
  now(): number;
  /** Ms since the machine started, sleep included, whatever the clock is set to. A test's clock says it; else os.uptime() is asked. */
  uptime?(): number;
}

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

export interface Paths {
  data: string; // userData: db, blobs, accounts, settings.json, theme.css
  workspace: string; // human/AI-readable working area (agents' cwd, skills, artifacts)
  resources: string; // shipped resources (skills, modes, agent templates, prompts)
  blobs: string;
  accounts: string; // isolated CLI homes per account
  logs: string;
  temp: string;
}
// ------------------------------------------------------------------ settings & org

export interface SettingsService {
  get(): Settings;
  /**
   * `synced`: what another PC of this company sent (devices/sync) – the companies here that take it over send nothing for it.
   * `whole`: a save that cannot be put in place throws and leaves the file as it was (root/text-doc.ts).
   */
  update(patch: SettingsPatch, how?: { synced?: boolean; whole?: boolean }): Settings;
  /** While `when` holds, every save is as with `whole` (onboarding/user-home.ts). */
  keepWhole?(when: () => boolean): void;
  /** Throws when the settings file cannot be saved now; changes nothing. */
  trySave?(): void;
  /** get() with the changes on disk that were not handed over yet: before a decision that rests on what the person set. */
  latest?(): Settings;
  /** The keys whose value came from another company of this PC since this was last asked (settings/shared-values.ts). */
  drainAdopted?(): string[];
  /** The keys taken over likewise that this company sends on as its own change, not in drainAdopted: the person's picture, time zone and notes changed here (CARRIED). */
  drainCarried?(): string[];
  /** What this company's own file said for 'section.key' before its values were first shared (null: not set, undefined: not known). */
  valueBefore?(key: string): unknown;
}

export interface OrgService {
  /** includeArchived: archived spaces too – their agents and person scopes keep the id. */
  spaces(includeArchived?: boolean): Space[];
  saveSpace(input: Partial<Space> & { name: string }): Space;
  /** includeArchived: with the archived agents that left a trace; untouched (06.12.2026) also those that left none. */
  list(options?: { includeArchived?: boolean; untouched?: boolean }): Agent[];
  get(id: string): Agent | undefined;
  require(id: string): Agent;
  /** The agent's instructions: its SYSTEM.md now ('' without one) – the one place they live (agent-core). */
  instructions(id: string): string;
  create(input: { name?: string; template?: string; role?: string; managerId?: string; spaceId?: string; instructions?: string; mode?: string; home?: string; createdBy: string }): Agent;
  /** `patch.instructions`: the whole new SYSTEM.md, written before the row is saved. */
  update(id: string, patch: AgentPatch): Agent;
  archive(id: string): void;
  /** O6: an archived agent back – under its old manager while that one is active, else the person. */
  restore(id: string): Agent;
  /** O6: file ids agents (archived too) use as avatar images – references for blob clean-up. */
  avatarFileIds(): string[];
  templates(): AgentTemplate[];
  tree(): OrgNode[];
  /** Agents in the chain of command above `id` (direct manager first). */
  managers(id: string): Agent[];
  /** May `viewerId` ('human' or an agent) see/manage `targetId`? */
  canManage(viewerId: string, targetId: string): boolean;
  /** The person's Stop of these agents, or its end; both times only grow (agents/team-stop.ts). */
  mark?(ids: readonly string[], at: { stoppedAt?: number; goesOnAt?: number }): void;
  /** Archives a space (agents/chats keep their space id; lists hide archived spaces). */
  archiveSpace(id: string): void;
  /** First run only: creates the single seed agent "Manager" (template `manager`); no spaces. */
  ensureSeed(): Agent | undefined;
}
// ------------------------------------------------------------------ chats

export interface ChatService {
  /** `includeHidden`: also team rooms, system chats and (C2) archived chats – one list the views sort. `threads`: also tasks' threads (tasks/thread.ts – in no list otherwise). */
  list(options?: { includeHidden?: boolean; search?: string; forMember?: string; threads?: boolean }): ConversationSummary[];
  get(id: string): Conversation | undefined;
  summary(id: string): ConversationSummary;
  /** Already read conversations, in the same order, sharing the list lookups. */
  summaries(conversations: Conversation[]): ConversationSummary[];
  members(id: string): Member[];
  /** `settings` (C2): applied at creation, so a hidden or system chat never shows in the main list first. `id` (runtime only): a task's thread is made with its task's id (tasks/thread.ts). */
  create(input: { id?: string; title?: string; agentIds: string[]; humans?: boolean; people?: string[]; createdBy: string; spaceId?: string; lead?: string; settings?: Partial<ConversationSettings> }): Conversation; // people (F-52): person ids, members as 'human'
  update(id: string, patch: { title?: string; pinned?: boolean; settings?: Partial<ConversationSettings> }, by: string): Conversation;
  /** `quiet`: no "Added …" or lead lines (a task's thread: its event line says it). */
  setMembers(id: string, change: { add?: string[]; remove?: string[]; lead?: string }, by: string, options?: { quiet?: boolean }): Member[];
  archive(id: string): void;
  /** C2: back into the person's list (archive only hides a chat; its agents keep working there). */
  unarchive(id: string): void;
  remove(id: string): void;
  /** Persists a message (human or agent), updates seq/preview/unread, emits events, triggers delivery. */
  /** `runId` (B-047 D4): the agent run that posts it (a <chat> block, agents/chat-out.ts). `silent`: no unread or notification – mentioned agents are still reached. */
  /** `deliver: false` (runtime only, F07's start line): stored and shown, delivered to nobody – no wake, no notification. */
  /** `readOn` (runtime only): the devices row id a person writes on – their line moves their read cursor, the receipts say where (context/read-receipts.ts), and the line keeps that device's key (meta.device). */
  send(input: SendMessageInput & { authorId: string; authorKind?: Message['authorKind']; meta?: MessageMeta; kind?: Message['kind']; taskId?: string; silent?: boolean; runId?: string; deliver?: false; readOn?: string }, evidence?: RunInitiatorEvidence): Message;
  /** Quiet status line ("Mara → Opus 5.5 · high – …"). `runId`: the run it belongs to; `fromRun`: meta.fromRun of a line the runtime writes during a run. */
  status(conversationId: string, line: StatusLine, options?: { authorId?: string; taskId?: string; runId?: string; fromRun?: string }): Message;
  /** `files`: outputs the engine produced (e.g. Codex images) – stored and attached before the message is announced (MM2). */
  /** `silent`: in the chat without unread or notification – unless it mentions the person (a colleague's mention still reaches the colleague quietly). `priority` (B-050 K4): 'important' for an answer the agent marked [[important]]. */
  /** B-047 D4: a run's answer – posted at the end of the chat; `state` 'failed'/'stopped' for a run that ended so. */
  postAgentMessage(conversationId: string, agentId: string, runId: string, final: { body: string; meta?: MessageMeta; files?: EngineFile[]; silent?: boolean; priority?: Message['priority']; state?: 'final' | 'failed' | 'stopped' }): Message;
  /** Who `body` would @mention when `authorId` posts it in this chat (agent ids, 'human', person ids) – nothing is posted. */
  mentionsOf(conversationId: string, authorId: string, body: string): string[];
  /** Whom `message` addresses once `body` are its words, as send decides: the names in them, else the agent the person's text replies to – nothing is changed (an edit, a voice message heard again). */
  addressedBy(message: Message, body: string): string[];
  /** 2.1.114: `message` was heard better (it said `was`): an untitled chat named after it takes the new words. */
  renamed(message: Message, was: string): void;
  edit(messageId: string, body: string, by: string): Message;
  /** 7-1.4: a call's transcript line grows in place as the same utterance (no edit mark, no notice). */
  amendCallLine?(messageId: string, body: string): Message;
  /** Owner 20.12.2026: who spoke a call's transcript line, and when if known (meta.call.speaker, said; calls/live/speakers.ts) – no edit mark, no notice. */
  setCallSpeaker?(messageId: string, speaker: string, said?: { from: number; to: number }): Message;
  removeMessage(messageId: string, by: string): void;
  /** B-050 K4: an important message past the important brake becomes normal (stored; no seq move) – chat/delivery.ts. */
  demote?(messageId: string): void;
  message(id: string): Message | undefined;
  messages(conversationId: string, options?: { afterSeq?: number; beforeSeq?: number; limit?: number }): Message[];
  /** Advance a member's cursor (agents: in the same transaction that integrates a turn result). `device`: the devices row id a person read on (migration 150). */
  markRead(conversationId: string, memberId: string, seq: number, device?: string): void;
  search(text: string, options?: { conversationId?: string; memberId?: string; limit?: number; excludeConversations?: readonly string[]; ranked?: boolean }): Array<{ message: Message; snippet: string }>;
  draft(conversationId: string): { text: string; attachments: unknown[] } | undefined;
  saveDraft(conversationId: string, text: string, attachments?: unknown[], secrets?: string[], chatRef?: string): void;
  // --- additions (A2)
  /** The agent that answers un-addressed messages and picks owners for team tasks. */
  lead(conversationId: string): string | undefined;
  /** Startup: rows an older version left 'streaming' go (chat/lifecycle.ts). */
  reconcileStreaming(): number;
}

/* Queued text consumes a pending id. Calls may explicitly route an already stored line without queuing it. */
export interface DeliveryService {
  onMessage(message: Message, evidence?: WakeInitiatorEvidence, source?: 'queued' | 'replay'): void;
  /** Resume pending routing after wakes.reconcile(), without another notification. */
  recover?(): number;
}
// ------------------------------------------------------------------ tasks

export interface TaskService {
  list(filter?: TaskFilter): TaskView[];
  get(id: string): TaskView | undefined;
  /** The owner is set (an agent, the person or a colleague). A task never enters a chat (rebuild tasks P2): `conversationId` is the chat it was started from – its origin. `clientId`: a retry answers the first; `runtimeWidget`: the widget is the runtime's own. */
  create(input: CreateTaskInput & { createdBy: string }, options?: { clientId?: string; runtimeWidget?: boolean; askedIn?: string; askedFor?: string; askedRun?: string; askDetail?: string }): TaskView;
  /** New work for `to` ("me", "team", an agent, the person or a colleague by id) – "team" is stored at once and the watcher places it (row first, owner after – tasks/give.ts). */
  createTo(input: Omit<CreateTaskInput, 'assigneeKind' | 'assigneeId'> & { createdBy: string }, to: string, options?: { team?: string; route?: Omit<NextRoute, 'at' | 'reason'> }): Promise<TaskView>;
  /** A 'team' row once placed: waits for the watcher's placing here and returns the task; `route` goes to its new agent owner. */
  placed(id: string, route?: Omit<NextRoute, 'at' | 'reason'>, by?: string): Promise<TaskView | undefined>;
  /** Fields; status 'waiting' with waitingOn sets a wait, 'open' ends it (a person's 'open' reopens finished work); plan, fact. */
  update(id: string, patch: TaskPatch, by: string, rev?: number): TaskView;
  /** Gives the task to `to` (as createTo); the receiver hears at once, the giver hears how it ends. */
  give(id: string, to: string, by: string, input?: { note?: string; effort?: Effort; fact?: string }): Promise<TaskView>;
  /** Ends it: done with what came out, or dropped with why; the one verification step runs on a done one with doneWhen. */
  finish(id: string, input: FinishInput, by: string): TaskView;
  /** Another result for a finished one, by the agent who ended it; whether it may: tasks/result-again.ts resultStands. */
  newResult(id: string, input: { summary?: string; evidence?: FinishInput['evidence']; alsoHandled?: string[] }, by: string): TaskView;
  tickDesktop(row: DesktopTick, by: string, readOn?: string): TaskView;
  remove(id: string, by: string): void;
  /** A person's open to-dos and those waiting for a ring (the calm "For you" list); `personId`: a colleague's instead of the owner's. */
  todos(limit?: number, personId?: string): TaskView[];
  /** Ask blocks of a final agent message → human to-dos. `indexes[i]` is the parse index of `blocks[i]` (the chat's
   *  blockIndex; default i) – it keys the to-do, so answers by blockIndex find it; ```app todo=true fences become mini-app to-dos too. */
  ingestBlocks(message: Message, blocks: UiBlock[], indexes?: number[]): TaskView[];
  /** The person answered a widget/to-do: store, post their line, wake the author; {declined: true, reason?} with
   *  `decline` (todos.decline) drops it instead (tasks/decline.ts). A mini-app's data never declines. */
  answer(input: { taskId?: string; messageId?: string; blockIndex?: number; answer: unknown; by: string; clientId?: string; decline?: boolean; /** The devices row a person answers on (chat send's readOn). */ readOn?: string }): TaskView | undefined;
  /** A to-do waits until `until` and rings again (no receipt, nobody woken). */
  snooze(ref: string | { messageId: string; blockIndex: number }, until: number): TaskView;
  /** A repeating to-do stops repeating and is done. */
  stopRepeating(id: string, by: string): TaskView;
  /** Tasks an agent owns that are not finished. */
  openFor(agentId: string): TaskView[];
  /** The person's Stop: a wait on 'paused' (who stopped it); nothing runs on it until they or its owner move it on. */
  pause(id: string, by: string): TaskView;
  /** Ends a pause: open again, its owner goes on. */
  resume(id: string, by: string): TaskView;
}

/** An owner's turn on its task, placing a task and picking up after a restart (tasks/ownership.ts). */
export interface OwnershipService {
  /** Places a 'team' row on this PC (row first, owner after – tasks/give.ts placeTask), once at a time per row; resolves when done or not this PC's. */
  place?(taskId: string): Promise<void>;
  /** After a priced turn on the task (its owner's or a split part's): its cost so far goes out; past the spend limit it pauses once (tasks/ownership.ts). */
  spentCheck?(taskId: string): void;
  /** Whether an open task is left that nothing will wake and that its owner, one who `works`, is still to be reminded of (the quiet pass): open work, because only a running company reminds. */
  quietAhead?(works: (agentId: string) => boolean): boolean;
  /**
   * `progressed`: the task moved in the turn, or a call did something (agents/turn-types.ts effectful) – it decides
   * between going on now and the doubling pause. Outcome 'stopped': the person stopped the turn – `stopped` paused the task then.
   * 'limit' / 'unavailable': no model or account could run it – no stall; the turn's own wake goes back (Einfach-Runde 2
   * point 3, agents/dispatch-runs.ts), nothing is planned here. `taken`: 'stopped' only because the task was ended or given
   * away (Dispatcher.interrupt), no person's Stop – what the turn left running on a done task goes on.
   */
  afterTurn(input: {
    agentId: string; taskId: string; runId: string; progressed: boolean;
    outcome: 'done' | 'failed' | 'interrupted' | 'limit' | 'unavailable' | 'waiting' | 'stopped'; taken?: boolean; note?: string;
    approach?: string; reason?: WakeReason; // what woke the turn (absent: unknown – counted as automatic)
  }): void;
  /** The person pressed Stop on this agent's turn on the task, at that moment: an open task pauses, and what its work left running ends. */
  stopped(input: { agentId: string; taskId: string }): void;
  /** On startup: one pass over task owners and waits, cut-off turns woken, a `stuck` task paused (agents/turn-wakes.ts); returns how many turns go on, of tasks and chats. */
  recover(input?: { interruptedRuns?: readonly string[]; stuck?: readonly { taskId: string; times: number }[] }): number;
}
// ------------------------------------------------------------------ the clock & wakes

/** The one timer (wakes/clock.ts): due wakes, task times and the runtime's own jobs. */
export interface Scheduler {
  /** Re-arm it (a task time changed, resume, clock jumps). */
  arm(): void;
  /** Does what is due now, then re-arms. */
  tick(): void;
  /** A job of the runtime's own on that timer: first at `at`, then `everyMs` after each run ended. Returns its removal. */
  every(everyMs: number, at: number, run: () => Promise<unknown>): () => void;
  /** Arms the timer, subscribes to power events and the wake queue; does what came due while the app was closed. */
  start(): void;
  stop(): void | Promise<void>; // resolves once next-due.json is settled
  /** The dispatcher subscribes here: agent ids that have due wakes now. */
  onDueWakes(listener: (agentIds: string[]) => void): () => void;
}
// ------------------------------------------------------------------ agents at work

export interface Dispatcher {
  start(): void;
  stop(): Promise<void>;
  /** Interrupt the running turn of an agent (optionally only for one chat). A human stop (T02:
   *  TurnControl.stopKind 'human'): a task turn ends 'stopped' and the task pauses. `taken`: no Stop, its task was
   *  ended or given away (TurnControl.taken); a person's Stop before or after it counts more. */
  interrupt(agentId: string, conversationId?: string, taken?: boolean): Promise<void>;
  /** Important message: steer if supported, otherwise interrupt and re-run with priority. */
  urgent(agentId: string, conversationId: string): Promise<void>;
  activity(): AgentActivity[];
  // --- additions (R3-D); optional so simple fakes stay valid
  /** 06.12.2026: running turns per account id on this PC (accounts.running – owner-only, never in activity()). */
  accountsInUse?(): Record<string, number>;
  /** B-083: a note into the agent's running turn `runId` (task_52zcqqxn: a colleague ended its task – tasks/owners.ts stopRuns). */
  tell?(agentId: string, runId: string, text: string | (() => string), onLost?: () => void, onTold?: () => void | (() => void)): Promise<unknown>;
  /** A person waits on the running turn `runId` (awaited-line.ts): its heavy commands never queue for memory (agents/heavy-queue.ts). */
  awaited?(runId: string): boolean;
  /** Stops one running turn by run id (RPC runs.cancel); false when it is not running here. */
  cancelRun?(runId: string): Promise<boolean>;
  /** Hook for ToolRegistryOptions.onCall: a tool call of that run started (true) or ended – the turn's tool boundaries. */
  setCall?(ctx: { agentId: string; runId: string; callId: string }, running: boolean): void;
  /** 17:09: a normal message of the person folded into the agent's running turn in that chat (engine steer); false = it waits for the next turn. */
  steer?(agentId: string, conversationId: string): Promise<boolean>;
  /** B-080: a person's line in a group chat folded into the agent's running turn wherever it runs, without a pick or a waiting line (chat/delivery-route.ts). */
  hear?(agentId: string, conversationId: string): Promise<boolean>;
  /** D15: a call's live voice relays `text` into the agent's running turn in that chat ('next': only where it lands at the next model request); false = not steered (calls/talker.ts). */
  relay?(agentId: string, conversationId: string, text: string, mode: 'now' | 'next', options?: { pick?: boolean }): Promise<boolean>;
  /** The person's emergency stop (agents/work-stop.ts): no new turn while halted. */
  setHalted?(halted: boolean): void;
  /** Aborts every running turn at once as the person's Stop; their runs and when they ended. `endWork`, once every job was told: their tasks' work ends. */
  haltAll?(reason: string): { runIds: string[]; settled: Promise<void>; endWork?: () => void };
  /**
   * B-048 E4.2 (ROUTING hunk): model.set now – the running turn `runId` of the agent ends at its next tool
   * boundary (the urgent interrupt path: its wakes are kept) and its chat (task) runs again at once with
   * `note`, on the route the request set. Never awaits the cut (the caller is a tool of that turn);
   * false = that run is not running here.
   * `target` (addition, B-080): the model (and effort) the turn goes on with – when it runs on the turn's own engine,
   * the running turn takes it at its next step without a cut (Engine.setModel); else the cut above.
   */
  continueNow?(agentId: string, runId: string, note: string, target?: { modelId: string; effort?: Effort }): boolean;
  /** 1.1.110: a part's running turn `runId` takes `target` inside itself – true only once its engine confirmed it; false: that turn stays on its model. */
  switchPart?(agentId: string, runId: string, target: { modelId: string; effort?: Effort }): Promise<boolean>;
  /** B-050 K4 round 3: a person's quiet line reached chats of these agents (chat/delivery.ts) – each one with no turn running picks it up a little later (chat/quiet-pickup.ts). */
  quietArrived?(agentIds: readonly string[]): void;
}

export interface PromptParts {
  stable: string; // identity, org, rules, tool + ui guidance, mode, skills index
  volatile: string; // pinned memory, open tasks/promises, time
  /** B-049 F6: `volatile` by section name ('now' …; joined it is `volatile`) – agents/volatile-delta.ts. */
  sections?: Array<{ name: string; text: string; failed?: true; once?: true; given?: () => () => void }>;
  /** This turn's `volatile` in two parts: Autark's own words and what quotes others (agents/volatile-delta.ts, engines/types.ts). */
  live?: LiveParts;
  /** `stable` by section name ('identity' …; joined by a blank line it is `stable`). Where a section holds both, `own` is what is
   *  the agent's or its company's (a change begins a new session, agents/session-key.ts) and `standard` Autark's text (a
   *  running session hears its changed lines, agents/stable-delta.ts). */
  stableSections?: Array<{ name: string; text: string; own?: string; standard?: string }>;
  /** A resumed session only: what changed of the standing text since it began (agents/stable-delta.ts standingNews) – the engine
   *  sends it as the system's (engines/types.ts EngineTurnInput.system.standing), apart from `volatile`. */
  standing?: string;
}

export interface ContextService {
  /** Builds the system prompt sections for a turn. */
  prompt(input: { agent: Agent; conversationId?: string; taskId?: string; thread?: string; mode: ModeInfo; route: RouteDecision }): PromptParts;
  /** New chat lines the agent has not seen yet, rendered for the engine (context/delta.ts: within their reach). */
  delta(input: { agent: Agent; conversationId: string; sinceSeq: number }): { text: string; images: Array<{ path: string; mime: string }>; lastSeq: number };
  /** Portable checkpoint for handoffs/model switches. */
  checkpoint(input: { agentId: string; taskId?: string; conversationId?: string }): Handoff;
  /** Compaction: summarize old segments into observations (session renewal then starts fresh). */
  /** Addition (R3-C): extracts text of unseen text/PDF attachments so the next delta() can
   * include it (delta() is synchronous; a PDF never extracted before is otherwise only named). `model`: the turn's model –
   * one that cannot hear audio waits for a recording's tagged hearing-again (voice/retake.ts file()); absent: no wait. */
  prepare?(input: { agentId: string; conversationId: string; sinceSeq: number; until?: number; came?: readonly string[]; model?: Pick<ModelInfo, 'engine' | 'model' | 'caps' | 'functions'> }): Promise<void>;
}

/** Everything a tool or module may reach. Filled by the composition root. */
export interface RuntimeServices {
  clock: Clock;
  log: Logger;
  paths: Paths;
  host: Host;
  db: Db;
  bus: Bus;
  settings: SettingsService;
  org: OrgService;
  chats: ChatService;
  delivery: DeliveryService;
  tasks: TaskService;
  ownership: OwnershipService;
  wakes: WakeQueue;
  scheduler: Scheduler;
  dispatcher: Dispatcher;
  /** 08.12.2026: the turn gate's waits for memory now (agents/dispatch-memory.ts) – STATUS.md's Memory line reads it. */
  memoryWaits?: () => import('./agents/dispatch-memory.ts').MemoryWaitState | undefined;
  /** This PC's RAM, disk and power for the agents, with a line to running turns when one turns low (system/device-info.ts). */
  deviceInfo?: import('./system/device-info.ts').DeviceInfo;
  /** The memory budget all companies of this PC share (compose/pc-memory.ts); the turn gate asks it. */
  pcMemory?: import('./system/pc-memory.ts').PcMemory;
  /** Notices a command that shows no sign of work (compose/pc-memory.ts); absent in narrow tests: nobody does. */
  quietCommands?: import('./agents/quiet-commands.ts').QuietCommands;
  /** On a phone only: Android's rules for an app's programs (system/phone-programs.ts). */
  phonePrograms?: import('./system/phone-programs.ts').PhonePrograms;
  /** When a build, a test or a type check of an agent may start (compose/pc-memory.ts); absent in narrow tests: at once. */
  heavyCommands?: import('./agents/heavy-queue.ts').HeavyQueue;
  context: ContextService;
  decisions: DecisionService;
  catalog: ModelCatalog;
  router: Router;
  accounts: AccountService;
  engines: EngineRegistry;
  knowledge: KnowledgeService;
  skills: SkillService;
  modes: ModeService;
  spend: SpendLedger;
  secrets: SecretService;
  tools: ToolRegistry;
  mcp: McpHub;
  files: FileStore;
  devices: DeviceService;
  notifications: NotificationService;
  runs: RunJournal;
  /** Addition (MM1): speech to text for dictation and agents hearing recordings (voice/transcribe.ts). */
  stt: SpeechToText;
  /** One headless run of the Antigravity CLI, for the media its login makes (models/agy/cli.ts); unset in narrow tests. */
  agy?: import('./models/agy/cli.ts').AgyCli;
  /** Sicher-Runde 19.11.2026: the security gate – Trust AI or Secure mode, approval requests (security/service.ts). */
  security: SecurityService;
}
