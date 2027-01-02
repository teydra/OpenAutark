// Runtime service contracts: money, secrets, tools, MCP, files, devices, notifications, run journal. Re-exported by ../contracts.ts (import from there).
// A notification channel gets the notification's id, the same on every one of the owner's PCs that pushes it.
// Owns: interface shapes only. Keep methods few and meaningful; add, never silently change.

import type { RunInitiatorCandidate } from './wakes.ts';
import type { Guest, GuestCall, ToolContext, ToolDef, ToolOutput, ToolSpec } from '../tools/types.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { SecretGroup, SecretGroupInput, SecretGroupSaved, SecretInfo } from '../../shared/model/security.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { Run, RunItem } from '../../shared/model/runs.ts';
import type { FileRef } from '../../shared/model/system.ts';
import type { SpendList } from '../../shared/model/security.ts';

// ------------------------------------------------------------------ money

/** The cost journal (spend/ledger.ts): model cost and other bookings, read for display only (spend.list). */
export interface SpendLedger {
  record(input: { agentId: string; amount: number; currency: string; kind: 'tokens' | 'purchase' | 'subscription' | 'ads' | 'other'; ref?: string; taskId?: string }): void;
  /** What was bought, newest first, with a sum per currency; a model's own cost (kind 'tokens') is no purchase. */
  list(): SpendList;
}

export interface SecretService {
  list(): SecretInfo[];
  /** Synchronous presence check for a standalone token slot. No decryption or use recorded. */
  hasToken(id: string): boolean;
  /**
   * X05: `groupId` + `field` add a field to a group. Every secret is for every agent.
   * `description` is the secret's purpose; `createdBy` the agent that stores a new one (browser.save_secret,
   * secrets.save, secrets.generate) – absent for the person's. `source` (29.10.2026): the site or tool the value came
   * from – provenance only, never a restriction; kept on edits. Owner 29.10.2026 (a catalog like a skill): `route`
   * the catalog area (absent: kept, or chosen automatically – autoSecretRoute), `tags` usage tags (information only).
   * There is no site restriction of any kind: nobody – neither the app nor the person – ties a secret to sites.
   * In-process renewal uses `updateOnly` to replace an existing standalone entry without ever creating one. `synced`: the device sync
   * brings the value from the CEO's other PC, so no account here takes it for a swapped key (3.1.44).
   * `beforeWrite`: a standalone chat capture rechecks its destination after encryption, just before writing.
   * `app`: the app itself stores a key it holds for an agent (kind 'app-key') – ownKey and the device sync; without it such an entry takes no value.
   */
  save(input: { id?: string; label: string; kind: SecretInfo['kind']; value?: string; hint?: string; groupId?: string; field?: string; description?: string; conversationId?: string; createdBy?: string; source?: string; route?: string; tags?: string[]; createOnly?: boolean }, options?: { updateOnly?: true; synced?: boolean; app?: true; beforeWrite?: () => void }): Promise<SecretInfo>;
  remove(id: string): void;
  /**
   * Decrypts for in-process use by a tool at the last moment; never logged. Owner 29.10.2026: a secret works everywhere – any site, command, header or app; `domain` (where it
   * goes) is recorded in the log for the person, never judged. A 2FA key gives its current code.
   */
  use(id: string, agentId: string, domain?: string, input?: boolean): Promise<string>;
  /**
   * Owner 24.12.2026: the key the app holds for `agentId` at `service` (GOTCHA), made with `fresh` when there is none yet – the
   * only way to its value, for the one tool that sends it (tools/builtin/gotcha.ts). `agentId` comes from the call's own
   * context (localAgentId), never from an argument. Optional so simple fakes stay valid.
   */
  ownKey?(service: string, agentId: string, fresh: () => { label: string; description: string; value: string; source?: string; route?: string }): Promise<{ id: string; value: string }>;
  /** owner 06.12.2026: an input recording's log (never its points or labels), for Settings › Secrets. */
  inputLog(id: string): Promise<import('../../shared/model/security.ts').SecretInputLog>;
  /**
   * PM6: a new random password for one agent, saved from the site's registrable domain (its source, no binding – 29.10.2026). X05: `username` creates the agent's own login, `groupId` fills
   * a login (`replace` an existing password or username).
   */
  generate(input: { label: string; agentId: string; site?: string; length?: number; symbols?: boolean; username?: string; groupId?: string; replace?: boolean }): Promise<SecretInfo>;
  /** Replaces any known secret value in text with its handle (`secret://<id>`). */
  redact(text: string): string;
  /** 6.1.14: how many characters at the end of `text` may be the start of a value redact() replaces, cut in two there; 0: none. */
  unfinished?(text: string): number;
  // --- X05: grouped secrets (logins, cards) – metadata only; each field keeps its own handle
  groups(): SecretGroup[];
  /** Checks every field (names, kinds, 2FA key) before anything is written; an empty value keeps the stored one. `createdBy`: the agent creating a new group (never from an RPC). `createOnly`: fails with 'conflict' when `input.id` is already taken (the import's new entries – two imports at once must not write one id). `synced`: as in save(). */
  saveGroup(input: SecretGroupInput, options?: { createdBy?: string; createOnly?: boolean; synced?: boolean }): Promise<SecretGroupSaved>;
  removeGroup(id: string): void;
  /**
   * 29.10.2026: the ids of stored secrets `agentId` may use whose value is exactly `value` (not a 2FA key; any
   * length) – the duplicate check of browser.save_secret. Never returns or logs a value. Optional so simple fakes stay valid.
   */
  holding?(value: string, agentId: string): Promise<string[]>;
  /**
   * 29.10.2026 (password import): the stored logins as keyed prints of username and password (an HMAC with a key that
   * lives only in this process) and `print` to compare an imported value – no value leaves the vault. Optional so simple fakes stay valid.
   */
  /** values: the print of every stored value that is not a 2FA key (one decrypt pass; a .env import's duplicate check, B-072). */
  loginPrints?(): Promise<{ print: (value: string) => string; logins: Array<{ id: string; source?: string; username?: string; password?: string }>; values?: ReadonlySet<string> }>;
  /** B-044: hears the id of every entry whose metadata changed or went (the metadata files), `swapped` when it holds another value now; optional so simple fakes stay valid. */
  observe?(listener: (id: string, swapped?: boolean) => void): () => void;
  /** The device sync: an entry this PC cannot read moves to a new id (returned) as it is stored, so the arriving one takes its place and nothing is lost. */
  setAside?(id: string): string;
}

// ------------------------------------------------------------------ tools, files, devices, notifications

export interface ToolRegistry {
  register(tool: ToolDef): void;
  /** B-052 (addition; optional so simple fakes stay valid): removes a registered tool (a connected app's, when its
   *  tool list changes or the app is removed). Unknown names are ignored. */
  unregister?(name: string): void;
  /** Tools offered to this agent in this mode (deterministic order for prompt caching); B-080: every engine reaches the
   *  same tools (offerFor is where they differ). */
  specsFor(agent: Agent, mode: ModeInfo): ToolSpec[];
  /**
   * B-049 F4 (addition; optional so simple fakes stay valid – callers then offer specsFor): what an engine is
   * offered directly – the mode's core set (tools/core-sets.ts), the `learned` tools and tools.find / tools.call –
   * out of specsFor (same order). Everything else in specsFor stays reachable through tools.call.
   */
  offerFor?(agent: Agent, mode: ModeInfo, engine: { ownTools: boolean; via: 'mcp' | 'native'; id?: string }): ToolSpec[];
  /** The tool of this name, also under an old name it took over (ToolDef.replaces). */
  get(name: string): ToolDef | undefined;
  /** Validates args, executes (locally or on a device), journals the call. */
  call(name: string, args: unknown, ctx: Omit<ToolContext, 'services'>, callId: string): Promise<ToolOutput>;
  /** Einfach-Runde 2, point 24 (addition; optional so simple fakes stay valid): a call another PC or company sends for one of
   *  its agents, through the same pipeline as call() with the guest gate (tools/guest.ts); a refusal before it runs throws. */
  callAsGuest?(call: GuestCall, guest: Guest, signal: AbortSignal): Promise<ToolOutput>;
}

export interface McpHub {
  /** URL + bearer token for an agent run (lease); the token encodes the run context. `tools` (S2): the names the hub serves
   *  this run – a resumed session's own offer; without them the agent's current offer. `clock`: the time behind each result, for an engine that cannot give it itself. */
  lease(ctx: Omit<ToolContext, 'services' | 'signal' | 'status'>, tools?: readonly string[], engine?: string, clock?: () => string): { url: string; token: string; release(): void };
  url(): string;
  // --- additions (R3-D); optional so simple fakes stay valid
  /** One HTTP POST to `/mcp/<token>` or `/mcp` (Bearer header); the HTTP server sends the reply. */
  handle?(token: string | undefined, body: unknown, headers?: Record<string, string | undefined>): Promise<{ status: number; body?: unknown; headers?: Record<string, string> }>;
  /** Shutdown: aborts in-flight calls and forgets all leases. */
  close?(): void;
  /** A live call's "now": aborts the run's in-flight calls of tools that only wait (ToolDef.waits); returns how many. */
  cutWaits?(runId: string): number;
  /** A person calls the agent: cutWaits, and a command the run waits on goes on by itself (ToolContext.letGo). */
  letGo?(runId: string): void;
}

export interface FileStore {
  /** The optional working chat on put/putPath is for the Media hook, not the blob itself. */
  put(data: Uint8Array, name: string, mime?: string, conversationId?: string): Promise<FileRef>;
  /**
   * Holds bytes, or a copy of the file at a path, while in use; the copy goes `holdMs` after release(), or with
   * release(false) `holdMs` after it came. Only what this call brought in may go: bytes stored before stay untouched, and so
   * do bytes stored normally meanwhile. With `work` the media library hears of the copy, like after a put with that chat.
   */
  putTemporary?(source: Uint8Array | string, name: string, mime: string, holdMs: number, work?: { conversationId?: string }): Promise<{ ref: FileRef; release(restart?: boolean): void }>;
  /** The full text of a tool's answer (journal row `itemId`): no media row, and it goes again (files/output-cleanup.ts). */
  putOutput?(data: Uint8Array, name: string, itemId?: string): Promise<FileRef>;
  /** Keep an output before handing its path to a reader. Required in a store that can retire outputs. */
  shareOutput?(id: string): void;
  /** Bytes another PC sent for one use: release() takes them away again unless they were or are stored here anyway; their row stays. */
  borrow?(data: Uint8Array, name: string, mime: string): Promise<{ ref: FileRef; release(): Promise<void> }>;
  /** `mime` (addition R3): the client's type hint, used like put()'s when sniffing finds nothing. */
  // Only for a caller-owned temp file: take lets the store move it instead of making a second copy.
  putPath(path: string, mime?: string, conversationId?: string, options?: { take?: boolean }): Promise<FileRef>;
  get(id: string): FileRef | undefined;
  path(id: string): string; // absolute path of the blob
  /** B-080: path(id) with the bytes here – fetched from another of the person's PCs first when only the row came over. */
  local(id: string): Promise<string>;
  read(id: string): Promise<Uint8Array>;
  /** Extracted text (pdf/text), cached. */
  text(id: string, maxChars?: number): Promise<string | undefined>;
}

export interface DeviceService {
  self(): Device;
  list(): Device[];
  /**
   * Calls a method on a linked device's runtime (tools, engines); a PC without a live link is dialed first. `timeoutMs`
   * (B-080): how long the answer may take once the call is sent (the RPC default of 120 s when absent; a tools.call
   * is bounded by its own limits).
   */
  call(deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<unknown>;
  online(deviceId: string): boolean;
}

export interface NotificationInput {
  /** This device gets no copy (the phone that itself has the call). */
  notDevice?: string;
  kind: 'todo' | 'blocker' | 'important' | 'done' | 'reply' | 'info';
  title: string;
  body: string;
  conversationId?: string;
  taskId?: string;
  /** B-084: the in-app place a tap opens ('#/settings/devices'); only a '#/' app route counts (pwa/push.ts pushTarget). */
  route?: string;
  /** The notice's own tag: every receiver shows one notice under it and a newer one replaces it (the due notice, notify/due.ts).
   *  Without it the tag comes from its to-do or chat. */
  tag?: string;
  /** Every receiver closes the notice by itself after this long (the due notice). */
  closeAfterMs?: number;
  /** A one-tap ask's answers (shared/blocks/answer-text.ts noticeButtons); a phone shows them as the notice's buttons. */
  buttons?: string[];
  /** A to-do that may not wait for the morning (its priority high or urgent, or a call waits on it): quiet hours never hold it. */
  urgent?: boolean;
  /** Shown without sound or vibration on every device, whatever the owner's Sound setting says. */
  silent?: boolean;
}

/** Extra push channel (e.g. web push); called only for notifications that passed the settings filter (here or on another
 * of the owner's PCs). `id` stays the same across PCs; deduplication is per service-worker origin, not across PCs.
 * `tag` is only the notice's own tag (NotificationInput.tag); the push tag of a to-do or chat comes from pwa/push.ts pushTarget. */
export type NotificationChannel = (input: NotificationInput & { id: string; silent: boolean }) => void | Promise<void>;

/** How a notice travels, for a caller that knows more than its kind says (a request to join, devices/join-notices.ts).
 *  Never part of the notice itself, so no receiver sees it. */
export interface NoticeWay {
  /** This PC alone (window and local OS notice); takes precedence over now and push. */
  pcOnly?: boolean;
  /** The phones hear it at once, also while the person is at this PC: it can only be answered for a few minutes. */
  now?: boolean;
  /** Web push: 'all' (default) also to the phones of my other PCs, 'own' only to this PC's, 'none' because another PC pushes it. */
  push?: 'all' | 'own' | 'none';
}

export interface NotificationService {
  notify(input: NotificationInput, way?: NoticeWay): void;
  /** Registers an extra push channel (web push …); returns a function that removes it.
   * Optional so simple fakes stay valid; the shipped implementation (notify/service.ts) has it. */
  addChannel?(channel: NotificationChannel): () => void;
  /** To-dos are held for the end of quiet hours, in memory only: a company that ends now would never send them. */
  readonly waiting?: boolean;
}

export interface RunJournal {
  start(run: Omit<Run, 'status' | 'startedAt'>, candidate?: RunInitiatorCandidate): Run;
  /** Einfach-Runde 2, point 24 (addition; optional so simple fakes stay valid): the run that journals a guest's tool calls
   *  (tools/guest.ts) – written 'done', never 'running'; its id again returns it. */
  guestRun?(run: Omit<Run, 'status' | 'startedAt' | 'endedAt'>): Run;
  item(runId: string, item: Omit<RunItem, 'id' | 'runId' | 'seq' | 'createdAt'>): RunItem;
  /** `data` merges into the item's data: fields given again win, fields not named are kept (the registry's settle update keeps `category`/`raised`). */
  updateItem(id: string, patch: Partial<Pick<RunItem, 'data' | 'effectStatus'>>): void;
  finish(runId: string, patch: Partial<Run>): Run;
  get(runId: string): Run | undefined;
  list(agentId: string, limit?: number): Run[];
  items(runId: string): RunItem[];
  /** Mark runs left 'running' by a crash as interrupted; effects pending → unknown. */
  /** RC1: `runIds` = the runs this call interrupted plus the runs a graceful stop cut off (runs/journal.ts recordShutdownRuns); their unknown effects go into the recovery notes. `interrupted` counts the crash runs only. */
  reconcile(): { interrupted: number; unknownEffects: number; runIds: string[] };
}
