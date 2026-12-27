// The snapshot loader behind store.loadAll(): asks the runtime for everything the shell shows
// on a (re)connect, after store.loadAll() has asked session.info (lib/session.ts) what this
// connection may call. Three kinds of snapshot:
//  - base (settings, agents, To-dos, drafts): every paired client may read them, even a
//    To-do-only link; any failure fails the load.
//  - scoped (chats, activity: 'chat'; open tasks: 'tasks'): behind a device capability. Not asked
//    for when `scoped` says the session may not call it (a To-do-only link boots without a single
//    refused call); a refusal anyway (no session answer yet) is an empty list, any other failure
//    still fails the load.
//  - optional (accounts, usage): asked for only when `optional` allows it – can(): accounts.list
//    is owner-only, usage.list needs 'chat' – and settled, never awaited as a whole: a refusal is
//    empty, another failure keeps what is shown.
// So a paired phone boots with its For-you list whatever its access tier. The to-dos come with the
// largest page todos.list gives (TODO_LIMIT; the default of 50 silently cut longer lists).
// Chats are loaded with includeHidden (archived ones come too): one list holds the main chats,
// the agent-only "Team activity" rooms, the archived chats and the app-owned system chats, which the
// views sort with shared/text/chat-sections.ts and chat/archive.ts – so team rooms survive a reload
// and Home links to them. Einfach-Runde 2 (point 14): with `finishedSince` (the Tasks page's day, lib/task-map.ts) what
// finished since then comes in the same load – one reload for the window's one task map. phone-local 02.12.2026: with `local` (a
// phone app reads its chats, agents and tasks from its own store, lib/local-store.ts) those are not asked for – empty lists.
// Owns: which snapshots exist, their kind, and how a refused, skipped or failed one is treated.
// Never: writes store signals (store.loadAll applies the result), retries, or reaches the
// transport itself – `call` is injected (rpc.call in the app, a fake in unit tests).

import type { MethodName, ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import type { Attachment, ConversationSummary } from '../../shared/model/chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Account, UsageSummary } from '../../shared/model/providers.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { Settings } from '../../shared/model/system.ts';
import type { TaskView } from '../../shared/model/tasks.ts';

/** Same shape as rpc.call. */
export type LoadCall = <M extends MethodName>(method: M, params?: ParamsOf<M>) => Promise<ResultOf<M>>;

/**
 * Snapshots a client asks for only when `LoadOptions.optional` allows it (session.ts can():
 * accounts.list is owner-only; usage.list is device-readable with 'chat').
 */
export type OptionalSnapshot = 'accounts.list' | 'usage.list';

/** Snapshots behind a device capability: skipped or refused → an empty list, not a failed load. agents.activity only on an older PC, which cannot be followed (lib/follow-work.ts). */
export const SCOPED_SNAPSHOTS = ['chats.list', 'agents.activity', 'tasks.list'] as const;
export type ScopedSnapshot = typeof SCOPED_SNAPSHOTS[number];

/** The chat snapshot: every section (main, team, system) in one list, with the tasks' rooms agents share (chat/team-activity.ts). */
export const CHAT_LIST = { includeHidden: true, rooms: true } as const;

/** The to-dos asked for: todos.list's largest page (the Tasks page's calendar and the badge need them all). */
export const TODO_LIMIT = 200;

/** Task statuses the shell keeps live (open work). */
export const OPEN_STATUSES: TaskView['status'][] = ['open', 'waiting'];

export interface Snapshots {
  settings: Settings;
  /** [] when this device may not read it (refused). */
  chats: ConversationSummary[];
  /** Every agent, archived ones too (agents.list leaves them out unless asked): their old chats still show their name and picture. */
  agents: Agent[];
  /** [] when this device may not read it (refused). */
  activity: AgentActivity[];
  todos: TaskView[];
  /** [] when this device may not read it (refused). */
  tasks: TaskView[];
  /** What finished since `finishedSince`, every level; undefined when not asked for ([] when refused). */
  finished?: TaskView[];
  drafts: Record<string, string>;
  draftRefs?: Record<string, string>;
  secretDrafts?: Record<string, string[]>;
  /** B-082: the saved files of a draft (a kept take), only for drafts that have some. */
  draftFiles?: Record<string, Attachment[]>;
  /** [] when not asked for or refused; undefined when it failed otherwise (keep what is shown). */
  accounts: Account[] | undefined;
  usage: UsageSummary[] | undefined;
}

export interface LoadOptions {
  call: LoadCall;
  /** A PC with chat references can leave legacy, number-only drafts out of the snapshot. */
  boundDrafts?: boolean;
  /** May this client ask for an optional snapshot? (session.ts can(); false → empty, not asked) */
  optional(method: OptionalSnapshot): boolean;
  /**
   * May this client ask for a scoped snapshot? false → empty without a call. Omitted (or true
   * while the session is unknown) → asked, and a refusal is an empty list.
   */
  scoped?(method: ScopedSnapshot): boolean;
  /** Also what finished (done or dropped) since then, steps included (0 or omitted: not asked for). */
  finishedSince?: number;
  /** A phone app: chats, agents and tasks are its local store's – not asked for (empty lists, no finished window). */
  local?: boolean;
}

/** An RPC refusal (RpcError code 'forbidden'), checked by shape so this module stays pure. */
export function isRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'forbidden';
}

function ask<M extends OptionalSnapshot>(options: LoadOptions, method: M): Promise<ResultOf<M>> {
  return options.optional(method) ? options.call(method) : Promise.resolve([] as ResultOf<M>);
}

/** A scoped snapshot: skipped or refused → empty; any other failure rejects (and so fails the load). */
function scoped<M extends ScopedSnapshot>(options: LoadOptions, method: M, params: ParamsOf<M>): Promise<ResultOf<M>> {
  if (options.scoped?.(method) === false) return Promise.resolve([] as ResultOf<M>);
  return options.call(method, params).catch((error: unknown) => {
    if (isRefusal(error)) return [] as ResultOf<M>;
    throw error;
  });
}

function listOf<T>(result: PromiseSettledResult<T[]>): T[] | undefined {
  if (result.status === 'fulfilled') return result.value;
  return isRefusal(result.reason) ? [] : undefined;
}

/**
 * Loads every snapshot at once. Rejects when a base snapshot fails or a scoped one fails with
 * anything but a refusal (the caller shows the error and keeps its data); optional ones never
 * make it reject.
 */
export async function loadSnapshots(options: LoadOptions): Promise<Snapshots> {
  const { call } = options;
  // Started together with the other calls; allSettled never rejects, so a refusal (or a failed
  // call that ends the load early) leaves no unhandled rejection behind.
  const optional = Promise.allSettled([ask(options, 'accounts.list'), ask(options, 'usage.list')]);
  const local = options.local === true;
  const since = local ? 0 : options.finishedSince ?? 0;
  const none = <T>(): Promise<T[]> => Promise.resolve([]);
  const [settings, chats, agents, activity, todos, tasks, uiState, finished] = await Promise.all([
    call('settings.get'),
    local ? none<ConversationSummary>() : scoped(options, 'chats.list', CHAT_LIST),
    local ? none<Agent>() : call('agents.list', { includeArchived: true }),
    scoped(options, 'agents.activity', undefined),
    local ? none<TaskView>() : call('todos.list', { limit: TODO_LIMIT }),
    local ? none<TaskView>() : scoped(options, 'tasks.list', { status: OPEN_STATUSES }),
    options.boundDrafts ? call('ui.state', { boundDrafts: true }) : call('ui.state'),
    since > 0 ? scoped(options, 'tasks.list', { status: ['done', 'dropped'], completedSince: since, includeSteps: true, limit: 500 }) : undefined,
  ]);
  const [accounts, usage] = await optional;
  return { settings, chats, agents, activity, todos, tasks, ...(finished ? { finished } : {}), drafts: uiState.drafts,
    ...(uiState.draftRefs ? { draftRefs: uiState.draftRefs } : {}),
    ...(uiState.secretDrafts ? { secretDrafts: uiState.secretDrafts } : {}),
    ...(uiState.draftFiles ? { draftFiles: uiState.draftFiles } : {}), accounts: listOf(accounts), usage: listOf(usage) };
}
