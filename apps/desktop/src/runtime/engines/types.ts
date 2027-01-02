// Engine interface: one shape for Codex, Claude Code, ACP agents, HTTP APIs and local models.
// Owns: turn input/output, streaming events and capability flags.
// Never: routing, permissions or persistence – the turn executor (agents/turn.ts) does those.

import type { Account, AccountLimits, Effort, EngineId } from '../../shared/model/providers.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import type { ToolOutput, ToolSpec } from '../tools/types.ts';

export interface EngineCaps {
  sessions: boolean; // keeps a native session we can resume (only new input per turn)
  dynamicTools: boolean; // accepts our tools natively (codex dynamicTools / API function calling)
  mcp: boolean; // can connect to our MCP hub
  images: boolean;
  rebase: boolean; // renewed near the context limit: compaction + a fresh native session with the full projection
  structured: boolean; // supports output schemas for decisions
  ownTools: boolean; // brings its own shell/file/web tools (codex, claude, acp)
  fork?: boolean; // B-057: can fork a native session of the same account into a new one (Engine.fork – Codex thread/fork, Claude --fork-session)
  history?: boolean; // starts a conversation from earlier turns (EngineTurnInput.earlier); without it they come as text in `input`
  clock?: boolean; // gives the model EngineTurnInput.clock itself; for an engine without it the hub adds the time to our tools' results (mcp/hub.ts)
}

/** One turn from before a fresh start, with its role: what was said to the agent, or what it said itself. */
export interface EarlierTurn {
  role: 'user' | 'assistant';
  text: string;
  /** Mine, for a reader without roles (earlierText): its line label with chat and number, as a chat line has it (context/fresh-start.ts). */
  label?: string;
}

// ---- B-057: native fork of a session (a split starts as its parent with the context it had) ----

/** The parent's native session `parentRef` of this account is copied into a new session; the parent's stays untouched. */
export interface EngineForkInput { runId: string; agentId: string; account: Account; parentRef: string; cwd?: string; model?: string;
  /** B-057 C: fork through this recorded native turn of the parent (Codex thread/fork lastTurnId; later turns stay out); absent: the whole session. */
  lastTurn?: string }
/** The new session's ref (and generation, when the engine numbers them). */
export interface EngineForkResult { ref: string; generation?: number }

export type TurnInputItem =
  | { type: 'text'; text: string }
  | { type: 'image'; path: string; mime: string }
  | { type: 'file'; path: string; name: string; mime: string; text?: string }
  // MM10: a recording for the model to hear (media.listen). Only the compatible chat adapter
  // sends it (input_audio, WAV/MP3 ≤ 10 MB); every other engine renders it as a note (its name, and
  // the path for engines with their own tools), plus `text` when given. 2.1.84: `instead` – the words a model reads in place
  // of `text` wherever the sound does not reach it (not heard, too large, not readable): the recording's line then shows only
  // its ends (context/heard-line.ts), so the words are the floor and the sound the extra (shared.ts unheardText).
  | { type: 'audio'; path: string; name: string; mime: string; text?: string; instead?: string };

/**
 * The cached part of the input as the engine reports it, next to `inputTokens`, which stays the total of all input: Codex's
 * `cachedInputTokens` (thread/tokenUsage/updated), Claude's and the Anthropic API's cache reads and cache writes. Absent: not reported.
 */
export interface CacheTokens { cachedInputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number }

export type EngineEvent =
  | { type: 'text'; delta: string }
  | { type: 'commentary'; text: string }
  // Only in a finalResultOnly turn (Moonwalk): the model begins an answer – again after a try the CLI threw away, so the text
  // before it is void –, and a text block of it is complete, so its last line is no half one.
  | { type: 'answer'; at: 'start' | 'end' }
  // D5: provider-visible reasoning summary only (never raw or invented thoughts). `id` names the
  // engine's reasoning block (Codex item id, Claude message:index …); without one a block ends at
  // the next non-reasoning event. A section break inside a block arrives as a '\n\n' delta.
  | { type: 'reasoning'; delta: string; id?: string }
  // The block ended; `text` (when given) is the engine's authoritative full text of that block.
  // `signature`: Claude's signature of that thinking block.
  | { type: 'reasoning_end'; id?: string; text?: string; signature?: string }
  // 30.11.2026: words the model wrote before a tool call came back only as the model API's summary, a thinking block (Claude
  // Code `narration_block_indexes`, Messages API ./narration.ts): no 'text' event carries them, so no <chat> block in them posts.
  | { type: 'narration' }
  | { type: 'plan'; steps: Array<{ text: string; status: 'pending' | 'active' | 'done' }> }
  // own = engine-native tool; `title` = the engine's own human line for the call (ACP), when it has one;
  // `nested` (B-049 F9): a call a code-mode script runs inside one engine call (Codex `exec`) – the model sees only the
  // script and what it printed, not this call's output; `parent`: that script call's id when known
  | { type: 'tool_start'; callId: string; name: string; args: unknown; own: boolean; title?: string; nested?: boolean; parent?: string; managed?: true }
  // `output`: an engine-native tool's full output text, bounded (Codex command output and file diffs, Claude
  // tool_result content) for the run journal.
  | { type: 'tool_end'; callId: string; ok: boolean; summary: string; output?: string }
  // costUsd: what the engine reports (Claude Code: the session's running total); modelCalls: the turn's model calls so far,
  // from an engine that counts them in its stream (Claude Code's message_start).
  | ({ type: 'usage'; inputTokens: number; outputTokens: number; contextTokens?: number; costUsd?: number; modelCalls?: number } & CacheTokens)
  | { type: 'limits'; limits: AccountLimits } // the account's reading, also when another turn of it caused the push (Codex): no sign that this turn lives
  | { type: 'status'; note: string } // short live status ("running tests")
  // B-080: the engine started a fresh native session for this turn (Claude Code --session-id at its system/init, Codex after
  // thread/start) – the executor binds it at once, so a kill or restart mid-turn resumes it instead of starting over.
  | { type: 'session'; ref: string; generation: number }
  // B-080: Engine.setModel switched the running turn to `model` (provider id) at `effort`. FIXES-3 C1: Claude Code says so once
  // a request runs on it; Codex when it applied the switch (turn/settings/update), before its next request – open under C1.
  | { type: 'model'; model: string; effort: Effort }
  // B-080: the engine's own background work (a Claude Code background shell) started or ended; the turn lasts while
  // it runs, and the stall watch counts it as a call in flight (agents/stall-watch.ts).
  | { type: 'background'; id: string; running: boolean }
  // KI-Runde 17.11.2026: the engine compacted the session's history by itself in this turn – its own count before and after and how
  // long it took, where it reports them (Claude Code compact_boundary, Codex contextCompaction); the executor journals it as a run note.
  | { type: 'compacted'; before?: number; after?: number; ms?: number };

/** The live context by who wrote it: `own`, Autark's guidance and formatted data, and `quoted`, other free text. */
export interface LiveParts { own: string; quoted: string }

export interface EngineTurnInput {
  runId: string;
  agentId: string;
  account: Account;
  model: string; // provider model id
  effort: Effort;
  /** B-078 (D14, D16): the sampling temperature 0..2 the agent asked for (model.set). http/compatible.ts sends it; http/openai.ts and
   *  http/anthropic.ts send it to models that take one and drop it for reasoning/thinking models (engines/http/temperature.ts);
   *  the Codex and ACP CLIs ignore it. B-083: openai.ts sends it to a reasoning model only at effort none
   *  (GPT-6 Sol/Luna, 6.1 Terra, gpt-5.1+); compatible.ts drops it for Gemini 3+ and follows anthropicTemperature (only at
   *  effort none) / openAiTemperature for gateway ids. Owner 09.11.: thinking is never turned off for it – Claude takes a
   *  temperature only without thinking, so Claude Code sends none and the Anthropic API only to the older models that run
   *  without thinking anyway (http/anthropic.ts anthropicTemperature). */
  temperature?: number;
  /** Resume target (engines with sessions); `contextTokens`: the engine's own count of it after its last request (Codex tells a repeat of that request's usage by it). */
  session?: { ref: string; generation: number; contextTokens?: number };
  /** `stable`: the system prompt, the same text for every session of an agent while its key holds. `volatile`: the live context
   *  for this turn (all of it on a new session, what changed on a resumed one) – sent as the first block of this turn's input
   *  (shared.ts contextText), never in a system prompt or instructions. `live`: the same text in two parts, for an engine that
   *  takes a system or developer message in a running session (Claude Code, Codex): `own`, including the skill catalogue, goes
   *  as that message, and only `quoted`, which can hold what others wrote, stays in the input. `standing` (resumed sessions
   *  only): the lines of the standing text that changed since the session began (agents/stable-delta.ts) – an instruction of
   *  the system, never a person's: sent as `own` is, else as the system-marked block before the live block (shared.ts
   *  standingText). The system prompt itself is never swapped. */
  system: { stable: string; volatile: string; live?: LiveParts; standing?: string };
  /** A fresh start only (no `session`), oldest first: the conversation so far as real turns, before `system.volatile` and `input`.
   *  Only for an engine with `caps.history`, which sends every one of them or fails the turn – none is dropped silently. */
  earlier?: EarlierTurn[];
  input: TurnInputItem[]; // only what is new for this turn
  tools: ToolSpec[]; // our workforce tools for this turn
  callTool: (name: string, args: unknown, callId: string) => Promise<ToolOutput>;
  mcp?: { url: string; token: string }; // our MCP hub for CLI engines
  cwd: string; // agent workspace directory
  outputSchema?: Record<string, unknown>; // structured output (decisions)
  onEvent: (event: EngineEvent) => void;
  /** Rechecks live dispatch policy after engine preparation, immediately before sending inference. */
  beforeDispatch?: () => void;
  /** Each model request: 'http' is the provider request as sent, 'engine' what the app handed an engine that doesn't give its request out.
   *  Synchronous snapshot only: provider bodies can mutate on the next tool round. Never pass headers or CLI credentials. */
  onRequest?: (boundary: 'http' | 'engine', body: unknown) => void;
  signal: AbortSignal;
  /** A connection test: a refused request keeps the provider's own words, the key removed (`error.details.providerSaid`; the HTTP engines). */
  explain?: true;
  /** A turn that changes nothing (helpers): Codex opens a read-only sandbox, ACP rejects permission requests. */
  readOnly?: boolean;
  /** 'image' – a new Codex thread whose one native tool is image_generation (codex/helper-thread.ts imageThread; media/codex-image.ts). Other engines ignore it. */
  nativeTools?: 'image';
  /** models.ask (#570): only this model. ACP confirms it is selected and sends nothing otherwise (acp/turn.ts); Claude Code, Codex and the HTTP engines send the exact id to their CLI or API without a confirmation. */
  exactModel?: true;
  /** Moonwalk: only complete results from Claude Code or Codex, never provisional output. With exactModel, reject a reported substitute. */
  finalResultOnly?: true;
  /** Moonwalk, when the person chose it: OpenAI's Ultrafast, several times the list price. Only OpenAI's own API takes it (http/openai.ts); every other engine and server ignores it. */
  serviceTier?: 'ultrafast';
  /**
   * KI-Runde 17.11.2026: the caller keeps this lean, tool-less conversation for more turns – a call's voice, which says one
   * line at a time for as long as the call runs (decision/engine-runner.ts createChatOpener). The engine answers with its
   * session, holds it open between the turns and takes the next line on it; an engine that cannot leaves `session` out,
   * and every line is its own turn.
   */
  keep?: true;
  /**
   * Beta, the chat as a tool call (agents/chat-tool.ts): true when one of our tool calls asked to end the turn after it
   * (chat.send with done: true); a true is taken by the look. Read after our tool calls: Claude Code ends the turn from the host's hook (claude/chat-end.ts),
   * the HTTP engines stop their tool loop and end done; the other engines let the model answer once more.
   */
  ends?: () => boolean;
  /**
   * The time now, for the model's next request: "14:05", with the day in front once it changed (context/time.ts runClock). Asked when
   * tool results go back, never when a tool is called, and appended behind them, so nothing before it changes: Claude Code through a
   * hook (claude/clock.ts), Codex as an item of its own (codex/clock.ts), the HTTP engines as the last line of the last result (http/base.ts).
   */
  clock?: () => string;
}

export interface EngineTurnResult {
  text: string; // final assistant text (markdown)
  session?: { ref: string; generation: number; turn?: string }; // turn: B-049 F7 – the native turn id (Codex), recorded per run
  stop: 'done' | 'interrupted' | 'error' | 'limit';
  usage?: { inputTokens: number; outputTokens: number; costUsd?: number } & CacheTokens;
  contextTokens?: number;
  contextWindow?: number; // the model's context window as the engine reports it (Codex, Claude)
  structured?: unknown; // parsed JSON when outputSchema was given
  // For 'error'/'limit' (rate_limited carries retryAfterMs). `details.rebase: true` = the native
  // session cannot continue (context full, thread gone): the executor renews it.
  error?: WorkforceErrorData;
  /** Files the engine produced (MM2: Codex image generation); stored and attached to the final message. */
  files?: EngineFile[];
  /** B-049 F6: the engine compacted the native session's history during this turn (Codex contextCompaction, Claude Code
   *  compact_boundary) – the volatile sections sent earlier may be gone from it, so the next turn sends them all again. */
  compacted?: boolean;
  /** The engine never took the live context's own part (`system.live.own`) this turn, so the next turn sends every section again. */
  liveMissed?: true;
  /** Own live text or a standing update went in user input. Retry it once this session can take system or developer input. */
  liveFallback?: boolean;
}

/** One engine-produced file: inline bytes (base64 or a data: URL) or a saved file inside the workspace. */
export interface EngineFile {
  name: string;
  mime?: string;
  dataBase64?: string;
  path?: string;
}

export interface EngineModel {
  model: string;
  name: string;
  efforts: Effort[];
  defaultEffort?: Effort;
  vision?: boolean;
  contextTokens?: number;
  /** The server's own word that the model can call tools (Ollama /api/show capabilities); absent = it does not say (treated as able). */
  tools?: boolean;
  hidden?: boolean;
}

export interface AccountCheck {
  state: Account['state'];
  plan?: string;
  email?: string;
  limits?: AccountLimits;
  message?: string;
  /** With state 'error': the engine's program is not on this PC (a plan's is then installed, accounts/cli-installs.ts). */
  missing?: true;
}

/**
 * What a kept conversation opens with (Engine.keepOpen): the account, model and effort, its stable part and its folder; and the
 * answer form every line of it has (03.12.2026, the call gate's) – Claude Code takes it once, at
 * its process's start; an engine that takes it per turn reads it from each line's own outputSchema.
 */
export type KeepOpenInput = Pick<EngineTurnInput, 'account' | 'model' | 'effort' | 'system' | 'cwd' | 'outputSchema'>;

export interface Engine {
  readonly id: EngineId;
  readonly caps: EngineCaps;
  /** Retry pending user fallbacks as system or developer input on this turn? Can change between turns. */
  canPromoteLive?(account: Account): boolean;
  /** Models this account can run (catalog only; entitlement is proven by a completed turn). */
  listModels(account: Account): Promise<EngineModel[]>;
  /**
   * Login state, plan and limits – via official status calls, never by reading tokens. `details` (B-044,
   * Codex): also the banked resets' credit details (the person opened the limits, or a reset was used);
   * without it a background read asks for the count only (accounts/limits.ts mergeLimits keeps stored details).
   * `background`: the monitor's own read – Claude Code then reuses a recent signed-in `auth status` (claude/status.ts).
   */
  checkAccount(account: Account, options?: { details?: boolean; background?: boolean }): Promise<AccountCheck>;
  run(input: EngineTurnInput): Promise<EngineTurnResult>;
  /** Steer a running turn with extra input (important messages); `taken`: see steerConfirms. `aside`: a note about the turn's
   *  own delivery, no new message – calls the model already chose still run (the HTTP loop holds them back for a message). */
  steer?(runId: string, text: string, taken?: () => void, aside?: boolean): Promise<boolean>;
  /** steer()'s true only says the text was offered; `taken` is called once a model request has it. Absent: true is
   *  intake, and `taken` comes later, when a request had the text, or never (an engine that cannot tell). */
  readonly steerConfirms?: boolean;
  /**
   * B-080 (model.set now): the running turn goes on with `model` (provider id) at `effort` from its next request, and the
   * turn's events say so ('model' – when, per engine, its comment says); false when it cannot (no turn running here, not
   * started yet, the engine refused).
   */
  setModel?(runId: string, model: string, effort: Effort): Promise<boolean>;
  /** LEAN: an engine with a start-up cost (a server process per account) says whether this account's is up now; absent = no start-up cost. */
  warm?(account: Account): boolean;
  /** LEAN: starts this account's server ahead of a likely helper call (no model call); it idles out as usual. */
  prewarm?(account: Account): Promise<void>;
  /**
   * KI-Runde 17.11.2026 (decision 7.1): opens a `keep` conversation before its first line – the session starts with its system
   * prompt and waits; the first line brings the ref it answers. Absent: the first line opens the session.
   */
  keepOpen?(input: KeepOpenInput): Promise<{ ref: string; generation: number }>;
  /** Whether the process of such a conversation still runs: memory relief, room for another one or a new version may have ended it. Absent: not known. */
  keeps?(ref: string): boolean;
  /** Free processes (idle kill / shutdown). */
  dispose(): Promise<void>;
  /**
   * Deletes one native session the app started: Codex through its app-server (`thread/delete`; with `stale` only one that runs
   * already, after staleFiles), Claude Code by its files (claude/stale.ts – only with `stale`). 'missing' when the provider has it no more, 'kept'
   * when it may not go now; its mark goes with it. An error with `answered: true` is about this session alone.
   */
  deleteSession?(account: Account, ref: string, stale?: StaleSession): Promise<'deleted' | 'missing' | 'kept'>;
  /**
   * Codex (codex/stale.ts): one look at the session files in all its homes below `stores`, without a server. The answer deletes
   * those of one session and gives their bytes (0: none was there); undefined when one has to stay.
   */
  staleFiles?(stores: readonly string[]): Promise<(ref: string, stale: StaleSession) => Promise<number | undefined>>;
  /**
   * 0.3.19 (managed shell, engines/managed-session.ts): whether `ref` may resume natively – this process opened or wrote it, or
   * its mark (managed_paths) still matches the native transcript exactly under a verified masker and CLI version. False: the
   * caller starts the session anew from the filtered history. Absent: every ref may resume (engines without a native shell).
   */
  managedResume?(account: Account, ref: string): Promise<boolean>;
  /** B-057 (caps.fork): a new native session holding the parent session's history; throws when it cannot (the split falls back). */
  fork?(input: EngineForkInput): Promise<EngineForkResult>;
  /** B-057 (splits/release.ts): a released split session leaves a shared process's memory (Codex app-server: thread/unsubscribe); its stored history stays for the session sweep (agents/session-sweep.ts). Never starts a process. */
  unload?(account: Account, ref: string): Promise<void>;
  /** 08.12.2026 (agents/memory-relief.ts): while turns wait for memory, conversations the engine keeps in memory without work leave it (Claude Code: their process ends; Codex: engines/codex/quiet-threads.ts); resolves to how many. Never touches a running turn or starts a process. */
  releaseIdle?(): Promise<number>;
  /**
   * 22.12.2026 (engines/cli-update.ts): the engine's CLI on this PC changed (another version, another copy). What the old program
   * said is dropped (cached listings, probes) and the processes kept for later move to the new one – an idle one ends now, a busy
   * one after its turn; a turn in flight is never cut. Called before the catalog lists the accounts again.
   */
  cliChanged?(): Promise<void>;
  /** Live test C4 ("Stop all work", agents/work-stop.ts): every background command the engine's loaded sessions left running ends (Codex: thread/backgroundTerminals/clean). Never starts a process; resolves to the sessions cleaned. */
  stopBackground?(): Promise<number>;
  /**
   * Wave 2 (privacy, optional): deletes every session history of the account's config home through
   * the provider's official CLI (Claude Code: `claude purge --all --yes`); callers allow it only for
   * the app's own isolated homes (privacy/native-history.ts).
   */
  purgeHistories?(account: Account): Promise<{ purged: boolean; message?: string }>;
  /**
   * Owner 07.11.2026 (Codex): this account's app-server lent for a request of its own – the plan's dictation refreshes its
   * login with it (voice/plan-transcribe.ts); throws when the server cannot start.
   */
  realtime?(account: Account): Promise<RealtimeLink>;
}

/** What must hold for a session nobody asked to delete (agents/session-sweep.ts), checked again right at its deletion. */
export interface StaleSession {
  /** Its last write lies before this time. */
  before: number;
  /** The folders this company's turns run in: a session of another folder stays (Claude Code keeps sessions by folder, a Codex rollout names its own). */
  folders: readonly string[];
  /** Recorded folders of parts. They may no longer exist; never follow links at their former paths. */
  worktrees?: readonly string[];
  /** Still true: ours to delete, no thread is bound to it and no part waits to fork it. */
  free(): boolean;
}

/** Engine.realtime: requests to the account's server and a hold against its idle shutdown. */
export interface RealtimeLink {
  request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
  /** Marks the session as running, so the server does not idle out under it; returns its end. */
  hold(): () => void;
}
