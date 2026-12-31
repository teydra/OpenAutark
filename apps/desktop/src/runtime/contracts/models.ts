// Runtime service contracts: models, routing, decisions, accounts, engines, knowledge, skills, modes. Re-exported by ../contracts.ts (import from there).
// Owns: interface shapes only. Keep methods few and meaningful; add, never silently change.

import type { Bus } from '../bus.ts';
import type { Db } from '../db/database.ts';
import type { Host } from '../host.ts';
import type { Engine } from '../engines/types.ts';
import type { PlanDecisions } from '../engines/acp/copilot-decisions.ts';
import type { HomeOffer, OtherPcs } from '../accounts/adoption.ts';
import type { RemovedLogin, RemovedRow } from '../accounts/removed-logins.ts';
import type { ToolContext, ToolDef, ToolOutput, ToolSpec } from '../tools/types.ts';
import type { Agent, AgentTemplate, OrgNode, Space } from '../../shared/model/org.ts';
import type {
  Conversation, ConversationSettings, ConversationSummary, Member, Message, MessageMeta, SendMessageInput, StatusLine,
} from '../../shared/model/chat.ts';
import type {
  CreateTaskInput, Task, TaskFilter, TaskResult, TaskStatus, TaskView,
} from '../../shared/model/tasks.ts';
import type { Handoff, KnowledgeItem, KnowledgeListFilter, ModeInfo, RecallPiece, SearchBy, SearchHit, SkillInfo } from '../../shared/model/knowledge.ts';
import type { MemoryFile, MemoryWriteInput, MemoryWriteResult } from '../../shared/model/memory.ts';
import type {
  Account, AccountHold, AccountLimits, DetectionReport, Effort, EngineId, InstallableCli, ModelInfo, PhoneCli, ProviderId, RouteDecision, UsageSummary,
} from '../../shared/model/providers.ts';
import type { PlanUse } from '../../shared/model/plan-reserve.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { AgentActivity, Run, RunItem, WakeReason } from '../../shared/model/runs.ts';
import type { FileRef, Settings, SettingsPatch } from '../../shared/model/system.ts';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import type { ActionDescription } from '../tools/types.ts';

// ------------------------------------------------------------------ models, routing, decisions

export interface DecisionRequest {
  question: string;
  type: 'choice' | 'score' | 'predicate';
  options?: string[]; // for choice
  context?: string; // compact state
  /** 'agent' (addition RT9): an agent's own decide tool call (tools/builtin/decide.ts). */
  purpose: 'route' | 'retrieval' | 'skill' | 'classify' | 'verify' | 'other' | 'agent';
  /** Addition (F05): the request's deadline over all backend attempts; when it passes the running call is
   * aborted and the answer is none (confidence 0, by 'timeout'). Absent = the hub's per-attempt limit only. */
  timeoutMs?: number;
  /** Addition (RT9): the caller's stop (a stopped turn): the running backend call is aborted, no further
   * backend is tried and the answer is none (confidence 0, by 'stopped'). */
  signal?: AbortSignal;
  /** Addition (task router, 07.12.2026): the caller's own instructions – what the decision is for and how to judge it
   * (e.g. resources/prompts/router.md). A model backend gives them after its generic lines; the decision protocol ignores them. */
  instructions?: string;
  /** Addition (task router): a choice answer also says why in one line (`reason`) and names the next-best option (`second`). */
  explain?: true;
  /** Addition (task router): the context may be this long (the hub's default is 12,000 characters; at most 40,000). */
  contextChars?: number;
  /** Addition (task router): stored files (ids) the decision is about. The model reads the documents' text and, when it
   * sees pictures, those too, cut to a small size (media/question-files.ts); a decision-protocol connection ignores them. */
  files?: string[];
  /** Addition (build list 4F2): ways (backend ids) and models not to ask this time – those that just failed (the result's
   * `failed` of an earlier try). A fixed way named here is skipped; a way that routes leaves the named models out. */
  avoid?: readonly string[];
}

export interface DecisionResult {
  choice?: string;
  score?: number;
  value?: boolean;
  confidence: number;
  by: string; // backend/model
  /** Addition (RT9), choice requests only (DecisionHub sets it): what the answer means – see DecisionOutcome. */
  outcome?: DecisionOutcome;
  /** A choice only: the model answered "none of these" – an answer, unlike a timeout, no backend or an unknown option. */
  none?: true;
  /** Addition (task router), an `explain` choice only: why this option, in one short line. */
  reason?: string;
  /** Addition (task router), an `explain` choice only: the next-best option (one of the caller's, never "none") and why. */
  second?: { choice: string; reason?: string };
  /** Addition (build list 4F2), no answer only: what failed – a fixed way's id, or the model a routing way ran on – for a
   * second try that avoids them (DecisionRequest.avoid). */
  failed?: string[];
}

/**
 * Addition (RT9): 'choice' = an option with confidence ≥ 0.55; 'none_fit' = the model picked
 * "none" with confidence ≥ 0.55; 'unsure' = lower confidence, an unknown option, a timeout or no
 * backend (a low-confidence `choice` is kept as a lean).
 */
export type DecisionOutcome = 'choice' | 'none_fit' | 'unsure';

export interface DecisionService {
  decide(request: DecisionRequest): Promise<DecisionResult>;
  available(): boolean;
}

/** How strong a model is, on the scales known for it: `smarts` (our judgement, 0–100) and `overall` (the model table's averaged benchmarks). */
export interface Strength { smarts?: number; overall?: number }

export interface ModelCatalog {
  list(): ModelInfo[];
  get(id: string): ModelInfo | undefined;
  /** 2.1.172: a model's strength by its name, also of one no connection lists; a version without a benchmark yet has its predecessor's. */
  strength?(model: string): Strength;
  refresh(options?: { force?: boolean }): Promise<void>;
}

export interface RouteRequest {
  agent: Agent;
  conversationId?: string;
  taskId?: string;
  mode: ModeInfo;
  model?: string; // the model named for this turn (a part, a preview, another AI) – beats the agent's own
  effort?: Effort; // the effort asked for this turn
  on?: string; // the model the live session is on: kept while neither the agent nor the company names one
  best?: true; // the best connected one, whatever the agent's own is (another model after a decline)
  exclude?: string[]; // models/accounts that just failed
  /** Models settings.json names for this use serve too, beside the caller's (work; decision for the runtime): a turn that writes a recording down. */
  alsoUse?: 'stt';
  needs?: { vision?: boolean; computerUse?: boolean; structured?: boolean };
}
export interface Router {
  route(request: RouteRequest): Promise<RouteDecision>;
}

export interface AccountService {
  list(): Account[];
  get(id: string): Account | undefined;
  detect(force?: boolean): Promise<DetectionReport>;
  /** Addition (RT7), optional so simple fakes stay valid: the last detection's report, no scan. */
  lastDetection?(): DetectionReport | undefined;
  add(input: { provider: ProviderId; label?: string; apiKey?: string; baseUrl?: string }): Promise<Account>;
  update(id: string, patch: Partial<Pick<Account, 'label' | 'priority' | 'enabled' | 'credits' | 'extraUsage' | 'reservePercent' | 'thisPcOnly'>> & { ceos?: boolean }): Account;
  /** 17.11.2026: a plan login on offer (DetectionReport.found) becomes an account here only by the person's word (accounts/adoption.ts); optional so simple fakes stay valid. */
  useFound?(key: string, everyone?: boolean): Promise<Account>;
  declineFound?(key: string): Promise<void>;
  /** 22.12.2026 (2.1.164): the offers between the person's own PCs (remote/plan-offers.ts), and the person's word that a PC is theirs. */
  ownOffers?(): Promise<HomeOffer[]>;
  setOtherPcs?(pcs: OtherPcs & { answer(device: string, mine: boolean): void }): void;
  /** 23.12.2026: the plans this person removed from all their companies and PCs (accounts/removed-logins.ts), told and heard. */
  removedPlans?(): RemovedLogin[];
  takeRemoved?(logins: readonly RemovedLogin[], rows?: readonly RemovedRow[]): Promise<boolean>;
  /** The same by the plans' ids, for this company alone (accounts/removed-rows.ts). */
  removedRows?(): RemovedRow[];
  /** When this person last removed the login that lies in a CLI's default home on this PC. */
  defaultRemoved?(provider: ProviderId): number | undefined;
  planPc?(device: string, mine: boolean): void;
  login(id: string): Promise<{ started: boolean; url?: string }>;
  logout(id: string): Promise<void>;
  /** `synced`: a linked PC took the account back (devices/sync/tables.ts) – its dismissal stays this PC's own. `everywhere`: the person's Remove of their plan. */
  remove(id: string, options?: { synced?: boolean; everywhere?: boolean }): Promise<void>;
  /** 24.4.82: a new key for a key connection – the same account, checked at once. */
  replaceKey?(id: string, apiKey: string): Promise<Account>;
  /** 22.12.2026 (2.1.112): the person's own yes to the key the account runs on now (agents work on it without paid use on), or its end. */
  keyByPerson?(id: string, yes: boolean): Account;
  /** `newest`: on a phone also when an older release is there (accounts/cli-installs.ts). */
  install(provider: InstallableCli | PhoneCli, options?: { newest?: boolean }): Promise<void>;
  /** On a phone: whether npm has a newer release of a program that is there. Fetches nothing; rejects without a connection. */
  newer?(provider: PhoneCli): Promise<boolean>;
  /** Healthy accounts able to run `engine`, best first (plans before paying keys, the week that resets first, priority, headroom). */
  candidates(engine: EngineId, model?: string, use?: PlanUse): Account[];
  /** How the program of an ACP plan is started, once its detection confirmed it. `decisions`: a GitHub Copilot plan's model for quick presses (18.1.22). */
  acpLaunch?(account: Account): Promise<{ decisions?: PlanDecisions } | undefined>;
  markLimited(id: string, until: number, limits?: AccountLimits): void;
  /** A local reading names its source: a Codex plan can change its login folder mid-turn. A synced reading has no local home. */
  updateLimits(id: string, limits: AccountLimits, source?: Pick<Account, 'provider' | 'home'>): void;
  /** A turn found the account signed out ('needs_login'), its CLI missing ('error') or its server on this PC not answering ('unreachable'); true when its state changed. */
  markUnavailable(id: string, state: 'needs_login' | 'key_refused' | 'error' | 'unreachable'): boolean;
  /** 06.12.2026: switches the account off with the reason (the provider refused the plan), or – undefined – clears the reason only; true when it changed (optional so simple fakes stay valid). */
  setHold?(id: string, hold?: AccountHold): boolean;
  usage(refresh?: boolean): Promise<UsageSummary[]>;
  apiKey(id: string): Promise<string | undefined>; // decrypted only for HTTP engines in-process
  /** Shutdown: ends the open sign-in processes and windows; later checks store nothing (optional so simple fakes stay valid). */
  dispose?(): Promise<void>;
  /** Reads one account's state and limits now, in the monitor's queue (B-075: a login that came from another PC; optional so simple fakes stay valid). */
  checkNow?(id: string): Promise<void>;
  /** Its state and limits are being read now, or next in the monitor's queue: routing waits a moment for it (optional so simple fakes stay valid). */
  reading?(id: string): boolean;
  /** The account, moved to a home of its own first when another person may run the one it has: before a linked PC's other login is written. `other`: the one it has holds another plan's login – it moves to `home`, else to a new one (optional so simple fakes stay valid). */
  forSignIn?(id: string, other?: { home?: string }): Promise<Account>;
}

export interface EngineRegistry {
  get(id: EngineId): Engine;
  all(): Engine[];
}

// ------------------------------------------------------------------ knowledge

export interface KnowledgeService {
  /** The one search over notes, skills, secrets, chats and saved runs, best first (knowledge/search.ts). */
  search(query: string, limit: number, by: SearchBy): Promise<SearchHit[]>;
  /** WS7 C: a new request's pointers – one routed skill, one note of its chat – as one line, from the warm search (knowledge/search.ts). */
  hint?(query: string, by: SearchBy): Promise<string | undefined>;
  /** The earlier pieces most likely to belong to what a fresh turn is about, best first (knowledge/recall.ts). */
  recall?(focus: string, by: SearchBy, options?: { limit?: number; until?: number }): Promise<RecallPiece[]>;
  /** One page of what a hit's id (or a skill's name) stands for (knowledge/open.ts). */
  open(agentId: string, id: string, page?: number): { text: string; page: number; pages: number };
  memoryRead(path: string): MemoryFile | undefined;
  /** Creates or updates a note (same folder and title = that note); findable at once. */
  memoryWrite(input: MemoryWriteInput & { by?: string }): MemoryWriteResult;
  /** The notes of a folder (paths), newest first. */
  memoryFiles(folder: string): string[];
  memoryForget(path: string): { removed: boolean };
  /** memoryForget by item id (the person's "Forget" in the window). */
  forget(id: string): { ids: string[] };
  list(filter: KnowledgeListFilter & { kinds?: readonly string[]; hides?: (rel: string) => boolean }): Promise<KnowledgeItem[]>;
  pinned(agentId: string, conversationId?: string): KnowledgeItem[];
  pin(id: string, pinned: boolean): KnowledgeItem;
}
export interface SkillService {
  /** One skill per name, as `viewerId`'s route resolves it (own, managers up the chain, shared, built in). */
  list(viewerId?: string): SkillInfo[];
  get(name: string, viewerId?: string): { info: SkillInfo; body: string } | undefined;
  save(input: { name: string; description: string; body: string; ownerAgentId?: string }): SkillInfo;
  remove(name: string): void;
  /** Skills index (name + description) an agent may use in a mode. */
  indexFor(agent: Agent, mode: ModeInfo): SkillInfo[];
}

export interface ModeService {
  list(): ModeInfo[];
  get(key: string): ModeInfo;
}
