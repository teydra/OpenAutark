// Native rebuild of an agent's session from the context ledger (B-048 E2) – the executor's side, called by turn-prepare.ts
// chooseSession. A session starts anew in five cases, and in no other:
//   'switch'     the turn runs on another engine than the agent's last turn;
//   'no_session' the engine has no usable session while the ledger has items (after a renewal, on another account, in the
//                retry after an ended session – owner 13.11.2026: "der Kontext geht nie verloren");
//   'fold'       the agent folded its own context (owner 29.11.2026, context.fold – context/ledger/fold.ts): a mark of its own
//                waits in the ledger (foldPending). No learned tool is promoted, so an unchanged prompt and tool list stay
//                the session's start, and an engine that can revert keeps the session itself – what stands before the first
//                changed item is read from the cache; wherever it does not run (blocked, a fallback) the marks wait and ride
//                on the next rebuild that runs;
//   'fit'        the session no longer fits the model's window (compaction-policy.ts pastFit);
//   'cold'       the session rested past CACHE_COLD_MS: its cache is gone, the next call reads everything uncached either
//                way, so the lean record costs nothing extra – unless the session already holds the record as it stands.
// A warm session is never rebuilt for savings by code (measured until 17.11.2026: 110 such rebuilds took 11 % off and each
// paid a full cache write, 40 reads on Claude Code): what a warm session sheds is the agent's own call. The engine
// (caps.rebuild) starts a new native session holding the ledger view; the turn binds it and sends only the new chat lines.
// Owns: that choice (the view → RebuildItem mapping is rebuild-items.ts), the one call naming every condensed or hidden item
// when the ledger holds marks (context/ledger/marks.ts; every rebuild is a new session, and a hidden item leaves no other trace;
// placed in front of the agent's closing words), the probe per CLI version (kv 'engine-rebuild-probe': model-free, once per
// version, a failed one again after a day), binding the new session (generation + 1; the replaced ref is recorded as
// superseded by sessions.ts), ledger.rebuilt, the run notes {rebuild: 'native' | 'fallback'}, and the fallback memory (B-080
// wave 3): a rebuilt session that ends on its first turn, a rebuild the engine refuses, or a 'fold' rebuild that falls back
// (a failed probe, too large – else every turn would try the fold's rebuild again) blocks rebuilds of that thread and
// engine for 6 h (process memory) – the turn renews as today; a rebuild that only timed out does not (a busy app-server; the
// next turn simply tries again), and a later turn never judges an earlier rebuild after the fact.
// Every rebuild replays the whole record of the turn's thread (the agent's main thread, which holds every chat it saw; a
// split's part never rebuilds) and carries the lean history (window.ts leanMarks: tool work keeps its call in place and leaves
// its output, reasoning is hidden; kept in full: the thread's newest KEEP_STEPS tool steps, the reasoning of this run and the
// newest run here, pins – open work included, Runde "Halb" 21.11.2026) and the chat lines' reach (oldChatLines), written only once the rebuild is certain to run (note
// lean: {condensed, hidden, before, after}).
// The fit (B-080, owner 08.11.2026: no fixed compaction size): a history that does not fit the model's window
// (compaction-policy.ts fitLimit) gets its oldest tool work hidden (window.ts fitHides; ledger marks by 'window', named in the
// marks call and restorable) until it fits – note fit: {hidden, before, after, room}. Past the fit the engine's own count
// calibrates that size (UNIT_DRIFT), so the new session really is under the limit – a history that nothing brings in falls
// back ('too_large') and the session is renewed with the record as text.
// Every size here (history, prompt and tools) is in window.ts tokensOf (shared/model/context-ledger.ts CHARS_PER_TOKEN); the
// window and the engine's own count are in that engine's tokens, so the room is read in the engine's unit (engineUnit:
// Claude Code 2 characters per token, Codex 3.4) and the rebuilt binding's context is saved in it. rebuildBlocked tells
// boundary.ts that nothing starts the session anew for a while.
// B-049 F7: a 'fold', 'fit' or 'cold' rebuild on an engine with caps.revert first keeps the session, cut before the turn holding the
// first change, plus the tail (rebuild-revert.ts; note revert: true); any refusal starts a new one (note {rebuild:
// 'revert_fallback'}). A kept probe of an older revision (PROBE_REV) runs again once.
// A session that starts anew takes what the agent learned (NativeRebuildInput.anew: turn-prepare.ts promotes its learned
// tools there, once the rebuild is certain to run) – except after a fold, which keeps the session's own start.
// Never: starts a turn, lets a failed rebuild fail the turn, or reads provider files.

import type { RuntimeServices } from '../contracts.ts';
import type { Account, EngineId, RouteDecision } from '../../shared/model/providers.ts';
import type { Engine, EngineRevertFailure, RebuildItem, RebuildProbe } from '../engines/types.ts';
import { engineUnit, type LedgerItem, type LedgerViewItem } from '../../shared/model/context-ledger.ts';
import { historyTokens, rebuildItems, scriptProjection } from './rebuild-items.ts'; // B-049 F9: the view → items mapping (nested calls) lives there
import { createHash } from 'node:crypto';
import { marksCall } from '../context/ledger/marks.ts';
import '../contracts/ledger.ts';
import { KvRepo } from '../store/kv.ts';
import { LedgerStore } from '../context/ledger/store.ts';
import { SessionFence, SessionStore, type SessionBinding } from './sessions.ts';
import { CACHE_COLD_MS, UNIT_DRIFT, fitLimit } from './compaction-policy.ts';
import { FIT_REASON, LEAN_REASON, LEAN_TEXT, fitHides, leanCall, leanMarks, oldChatLines, tokensOf, type LeanMark } from '../context/ledger/window.ts';
import { leanKeep } from './rebuild-lean.ts';
import { turnCwd } from '../git/records.ts';
import type { ToolOffer } from './session-key.ts';
import type { TurnPlan, TurnRequest } from './turn-types.ts';
import { revertPlan } from './rebuild-revert.ts'; // B-049 F7 (with native-turns.ts)
import { keepTurnsBefore } from './native-turns.ts';

export { rebuildItems };
export const PROBE_NS = 'engine-rebuild-probe';
/** B-049 F9: what a probe checks grew (Codex: custom_tool_call items) – a kept probe of an older revision runs again once. */
export const PROBE_REV = 2;
const PROBE_RETRY_MS = 24 * 60 * 60 * 1000;
const BLOCK_MS = 6 * 60 * 60 * 1000;
const LAST_RUNS = 50;
const MEMORY = 500;

/** Why a session starts anew (see the header). */
export type RebuildWhy = 'switch' | 'no_session' | 'fold' | 'fit' | 'cold';

/** Process memory: the run that last rebuilt each chat and engine (rebuildFellBack), chats whose rebuild failed, running probes. */
const pending = new Map<string, string>();
const blocked = new Map<string, number>();
const probing = new Map<string, Promise<RebuildProbe>>();
const probedHere = new Map<string, RebuildProbe>(); // versions the CLI did not name: kept for this process only

const keyOf = (agentId: string, conversationId: string, engine: EngineId) => `${agentId}|${conversationId}|${engine}`;
/** B-080: the engine did not answer in time (a busy app-server, codex/rpc.ts -32000) – no refusal, so nothing is kept or blocked for it. */
const timedOut = (reason?: string) => /did not answer|timed? ?out|timeout/i.test(reason ?? '');
function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MEMORY) map.delete(map.keys().next().value!);
}

/** Forgets the process memory (tests). */
export function resetRebuildMemory(): void {
  pending.clear(); blocked.clear(); probing.clear(); probedHere.clear();
}

/**
 * Whether rebuilds of that thread and engine are blocked now (BLOCK_MS after a refusal or a failed first turn): nothing starts
 * the session anew there, so no boundary waits for one (agents/boundary.ts).
 */
export function rebuildBlocked(services: Pick<RuntimeServices, 'clock'>, agentId: string, thread: string, engine: EngineId): boolean {
  return (blocked.get(keyOf(agentId, thread, engine)) ?? 0) > services.clock.now();
}

/** A mark the agent set itself (context.fold) waits for its session: a successful rebuild applies it. */
export function foldPending(services: Pick<RuntimeServices, 'ledger'>, agentId: string, thread: string | undefined): boolean {
  if (!thread) return false;
  try { return services.ledger?.foldPending?.(agentId, thread) ?? false; } catch { return false; }
}

/** The engine of the agent's last turn (this run excluded; B-057 S9: never a split's run – its engine is no route memory). */
export function lastEngine(services: Pick<RuntimeServices, 'runs'>, agentId: string, runId: string): EngineId | undefined {
  try {
    const runs = services.runs.listTopLevel?.(agentId, LAST_RUNS) ?? services.runs.list(agentId, LAST_RUNS);
    return runs.find((run) => run.id !== runId && !run.splitId && run.engine && run.status !== 'queued')?.engine;
  } catch { return undefined; }
}

/**
 * The call naming every condensed or hidden item the ledger holds (none without marks). Every rebuild starts from the whole view,
 * where a hidden item leaves no trace but this. `since` (the first changed order, 0 without new marks) only names the call.
 */
function marksItem(notice: Parameters<typeof marksCall>[0], since: number): RebuildItem | undefined {
  const call = marksCall(notice);
  return call && { itemId: `marks${since}`, kind: 't', role: 'tool', text: call.output, call: { name: call.tool, args: call.args, callId: `call_context_marks_${since}`, output: call.output } };
}

/**
 * The history with the marks call in front of the agent's closing words (its trailing text, reasoning or own chat
 * lines without a call), so the rebuilt history still ends at the agent's own answer – a clean turn boundary.
 */
export function withMarks(items: RebuildItem[], marks: RebuildItem | undefined): RebuildItem[] {
  if (!marks) return items;
  let at = items.length;
  while (at > 0 && items[at - 1].role === 'assistant' && !items[at - 1].call) at--;
  return [...items.slice(0, at), marks, ...items.slice(at)];
}

/** The probe of `engine`'s rebuild for its CLI version: kv per version; a failed one again after a day; one at a time. */
export async function probeFor(services: RuntimeServices, engine: Engine, account: Account, cwd: string): Promise<RebuildProbe> {
  const now = services.clock.now();
  if (!engine.probeRebuild) return { version: 'none', ok: true, at: now };
  const version = (await engine.rebuildVersion?.(account).catch(() => undefined)) ?? 'unknown';
  const key = `${engine.id}@${version}`;
  const kv = new KvRepo(services.db);
  const cached = version === 'unknown' ? probedHere.get(key) : kv.get<RebuildProbe & { rev?: number }>(PROBE_NS, key);
  if (cached && (cached as { rev?: number }).rev === PROBE_REV && (cached.ok || now - cached.at < PROBE_RETRY_MS)) return cached;
  let running = probing.get(key);
  if (!running) {
    running = engine.probeRebuild(account, cwd).then((probe) => {
      const kept = { ...probe, version: probe.version || version, at: services.clock.now(), rev: PROBE_REV };
      // B-080: a probe that only timed out (a busy moment of the CLI) is not kept – the next rebuild probes again instead of a day without
      if (!kept.ok && timedOut(kept.reason)) { /* not kept */ }
      else if (version === 'unknown') remember(probedHere, key, kept);
      else kv.set(PROBE_NS, key, kept, services.clock.now());
      services.log.info('rebuild probe', { engine: engine.id, version, ok: kept.ok, ...(kept.reason ? { reason: kept.reason } : {}) });
      return kept;
    }).finally(() => probing.delete(key));
    probing.set(key, running);
  }
  return running;
}

/** The turn's prompt sections and native tool definitions in tokens (the rebuilt session starts with them). */
function overheadTokens(input: Pick<NativeRebuildInput, 'prompt' | 'offer'>): number {
  let tools = 0;
  try { tools = (JSON.stringify(input.offer.native ?? []) ?? '').length; } catch { tools = 0; }
  return tokensOf(input.prompt.stable.length + input.prompt.volatile.length + tools);
}

function note(services: RuntimeServices, runId: string, data: Record<string, unknown>): void {
  try { services.runs.item(runId, { kind: 'note', data, effectStatus: 'none' }); } catch { /* journal only */ }
}

/**
 * renewSession's hook for a session that ended in this run (overflow): the run's retry rebuilds from the record; when this run
 * had rebuilt that session, its first turn failed – note the fallback and block rebuilds of the thread and engine for a while
 * (the retry then gets the record as text, agents/history-text.ts). B-080 wave 3: the only judge of a rebuilt session's first turn – an interrupted run
 * (a Stop, the agent's own model.set now:true, a steer restart) or a next turn under a changed prompt says nothing about it.
 */
export function rebuildFellBack(services: RuntimeServices, agentId: string, thread: string | undefined, engine: EngineId, runId: string): boolean {
  const key = keyOf(agentId, thread ?? '', engine);
  if (pending.get(key) !== runId) return false;
  pending.delete(key);
  remember(blocked, key, services.clock.now() + BLOCK_MS);
  note(services, runId, { rebuild: 'fallback', reason: 'first_turn_error' });
  return true;
}

export interface NativeRebuildInput {
  plan: TurnPlan;
  request: TurnRequest;
  engine: Engine;
  account: Account;
  route: RouteDecision;
  /** Provider model id of the turn. */
  model: string;
  /** The usable binding of this engine and account (none after a renewal or for another account). */
  session?: SessionBinding;
  offer: ToolOffer;
  /** The turn's prompt as the engine gets it (the volatile part as buildTurn ends it). */
  prompt: { stable: string; volatile: string };
  promptKey: string;
  contextWindow?: number;
  /** The session no longer fits the model's window (pastFit): it starts anew under the limit, the renewal only follows when nothing brings it in. */
  overLimit?: boolean;
  /**
   * What the session starts with, asked once the rebuild is certain to run: the turn's offer, prompt and key after everything a
   * session that starts anew takes along (turn-prepare.ts promotes the agent's learned tools there). Absent: `offer`, `prompt`, `promptKey`.
   */
  anew?: () => { offer: ToolOffer; prompt: { stable: string; volatile: string }; promptKey: string };
}

/** Why this turn's session starts anew (see the header); undefined: it goes on as it is. */
function whyOf(services: RuntimeServices, input: NativeRebuildInput, last: EngineId | undefined): RebuildWhy | undefined {
  const { engine, session } = input;
  if (last && last !== engine.id) return 'switch';
  if (!session) return 'no_session';
  if (foldPending(services, input.plan.agent.id, input.plan.thread)) return 'fold';
  if (input.overLimit) return 'fit';
  return services.clock.now() - session.updatedAt > CACHE_COLD_MS ? 'cold' : undefined;
}

/** Rebuilds the turn's native session from the ledger when one of the cases holds; undefined: today's path. */
export async function nativeRebuild(services: RuntimeServices, input: NativeRebuildInput): Promise<{ session: SessionBinding; sinceSeq: number; fence: SessionFence } | undefined> {
  const { plan, request, engine, account, session } = input;
  const conversationId = plan.thread; // the ledger's key (the agent's main thread)
  const ledger = services.ledger;
  if (plan.split || !conversationId || !engine.caps.rebuild || !engine.rebuild || !ledger) return undefined;
  const agentId = plan.agent.id;
  const key = keyOf(agentId, conversationId, engine.id);
  const last = lastEngine(services, agentId, request.runId);
  const why = whyOf(services, input, last);
  if (!why) return undefined;
  if ((blocked.get(key) ?? 0) > services.clock.now()) return undefined; // the agent's own marks wait for the next rebuild that runs
  let need: ReturnType<typeof ledger.needsRebuild>;
  try { need = ledger.needsRebuild(agentId, conversationId, 0); } catch { need = undefined; }
  // A 'fold' rebuild that cannot run (a failed probe, too large, the engine refused) blocks the thread's rebuilds as a refusal
  // does – else every turn would try it again while the marks wait; a rebuild that only timed out blocks nothing.
  const fallback = (reason: string, block = why === 'fold') => {
    if (block) remember(blocked, key, services.clock.now() + BLOCK_MS);
    note(services, request.runId, { rebuild: 'fallback', why, reason }); return undefined;
  };
  const overhead = overheadTokens(input);

  let split: ReturnType<typeof rebuildItems> = { items: [] };
  let entries: LedgerViewItem[] = [];
  const policy = new LedgerStore(services.db);
  const store = new SessionStore(services.db);
  const previous = store.get(agentId, conversationId, engine.id);
  if (session && (previous?.ref !== session.ref || previous.generation !== session.generation || previous.accountId !== session.accountId)) return undefined;
  const snapshot = () => new SessionFence(services.db, agentId, conversationId, engine.id);
  let fence = snapshot();
  const automatic = (batch: Parameters<typeof ledger.mark>[2]) => services.db.tx(() => {
    if (!fence.matches(services.db, true)) throw new Error('Ledger changed before window marks');
    ledger.mark(agentId, conversationId, batch, new Map(entries.map(row => [row.itemId, row.state])));
    // Our own marks rotate a pending nonce. Only adopt that change under the write lock.
    fence = snapshot();
  });
  let nonce: string | undefined;
  let since = 0;
  let marks: RebuildItem | undefined;
  let coverage: import('../contracts/ledger.ts').LedgerProjection | undefined;
  const read = () => {
    nonce = policy.replacement(agentId, conversationId); // before the view, never inferred from its last visible order
    const projected = ledger.projection?.(agentId, conversationId);
    if (!projected?.complete) throw new Error('Ledger projection incomplete');
    coverage = projected;
    since = projected.changes[0]?.order ?? 0;
    marks = marksItem(projected.notice, since);
    entries = projected.view.map(leanCall);
    split = rebuildItems(entries);
  }; // condensed calls with their long arguments cut (window.ts)
  try { read(); } catch (error) { return fallback(`ledger: ${String(error).slice(0, 120)}`); }
  if (!split.items.length) return undefined; // nothing of the agent's own work to replay: today's path
  const history = () => withMarks(split.items, marks);
  let items = history();
  let tokens = historyTokens(items);
  // The lean history – only the tool work of unfinished work stays in full (window.ts leanMarks); sized here, written below
  const fitKeep = keptByFit(ledger, agentId, conversationId, entries, request.runId);
  // Fit must not replace a stale warning before a rebuild actually succeeds.
  for (const row of ledger.items(agentId, conversationId)) {
    if (row.markedBy === 'stale') fitKeep.pinned.add(row.itemId);
  }
  const lean: LeanMark[] = [...leanMarks(entries, leanKeep(entries, fitKeep, request.runId)), ...chatReach(ledger, agentId, conversationId, entries, fitKeep.pinned)];
  // A cold session that holds the record as the ledger has it, with nothing to set aside: starting it anew would change nothing
  if (why === 'cold' && !need && !lean.length) return undefined;
  const whole = tokens;
  const leaned = Math.max(0, whole - lean.reduce((sum, mark) => sum + mark.saves, 0));
  // Sized by the rebuilt history. Past the fit the engine's own count of the session calibrates that size, so the new session
  // really is under the limit: the room shrinks by how far the count lies above the ledger's estimate of what the session
  // holds – at most UNIT_DRIFT, beyond that the difference is not the unit but content a rebuild does not replay.
  const unit = engineUnit(engine.id); // the history is estimated in CHARS_PER_TOKEN, the window is in the engine's own tokens
  const drift = why === 'fit' && session?.contextTokens ? Math.min(UNIT_DRIFT, Math.max(1, session.contextTokens * unit / (whole + (need?.saves ?? 0) + overhead))) : 1;
  const room = Math.floor(fitLimit(input.contextWindow) * unit / drift) - overhead;
  let leanNote: { condensed: number; hidden: number; before: number; after: number } | undefined;
  let probe: RebuildProbe | undefined;
  if (lean.length) { // written only once the rebuild runs – a fit that could not bring the lean history in leaves it unwritten
    const leanIds = new Set(lean.map((mark) => mark.itemId));
    if (leaned > room && !fitHides(entries.filter((entry) => !leanIds.has(entry.itemId)), leaned - room, fitKeep).length) return fallback('too_large');
    probe = await probeOf(services, input);
    if (!probe.ok) return fallback(`probe ${probe.version}: ${probe.reason ?? 'failed'}`);
    try {
      automatic(lean.map((mark) => (mark.state === 'condensed'
        ? { itemId: mark.itemId, state: 'condensed' as const, by: 'window' as const, condensed: mark.text ?? LEAN_TEXT, reason: LEAN_REASON }
        : { itemId: mark.itemId, state: 'hidden' as const, by: 'window' as const, reason: mark.reason ?? LEAN_REASON })));
      read();
      items = history();
      tokens = historyTokens(items);
      leanNote = { condensed: lean.filter((mark) => mark.state === 'condensed').length, hidden: lean.filter((mark) => mark.state === 'hidden').length, before: whole, after: tokens };
    } catch (error) { return fallback(`lean: ${String(error).slice(0, 120)}`); }
  }
  const excess = tokens - room;
  if (excess > 0) { // the oldest tool work goes first, as much as needed – the chat lines, the newest turn and pins stay
    const hidden = fitHides(entries, excess, fitKeep);
    if (!hidden.length) return fallback('too_large');
    try {
      automatic(hidden.map((itemId) => ({ itemId, state: 'hidden' as const, by: 'window' as const, reason: FIT_REASON })));
      read();
      items = history();
      const before = tokens;
      tokens = historyTokens(items);
      note(services, request.runId, { fit: { hidden: hidden.length, before, after: tokens, room } });
    } catch (error) { return fallback(`fit: ${String(error).slice(0, 120)}`); }
    if (tokens > room) return fallback('too_large');
  }

  const cwd = turnCwd(services, plan.task, agentId);
  probe ??= await probeOf(services, input);
  if (!probe.ok) return fallback(`probe ${probe.version}: ${probe.reason ?? 'failed'}`);

  // The session starts anew for certain now: it takes the turn's offer and prompt as they stand then (learned tools promoted).
  // The agent's own fold promotes no learned tools: the prompt and tools stay what the session runs on (an engine that reverts
  // keeps them anyway), so an unchanged start is read from the cache (owner 29.11.2026).
  const start = (why === 'fold' ? undefined : input.anew?.()) ?? { offer: input.offer, prompt: input.prompt, promptKey: input.promptKey };
  let result: Awaited<ReturnType<NonNullable<Engine['rebuild']>>> | undefined;
  const base = {
    runId: request.runId, agentId, account, model: input.model, cwd, items, tools: start.offer.native, toolNames: start.offer.names,
    beforeWrite: (freshRef?: string) => {
      if (!scripts.complete() || !coverage?.unchanged(agentId, conversationId) || !fence.matches(services.db, true) || (freshRef !== undefined && !store.fresh(engine.id, freshRef)))
        throw new Error('Native rebuild ownership changed');
    },
    system: start.prompt, generation: (previous?.generation ?? 0) + 1, probe,
  };
  // B-049 F7: on an engine that can revert, a session that only sheds work keeps itself and its prompt cache (rebuild-revert.ts);
  // any refusal starts a new one. KI-Texte 02.12.2026 (owner: "beim nächsten Zusammenfalten … einfach ausgewechselt"): the
  // agent's own fold reverts only while its prompt and tools are still what it started with – after a changed text the
  // session starts anew on the current prompt, so the changed lines it was told about stand in its system text from then on
  // (as on Claude Code). A rebuild the runtime makes by itself (fit, cold) keeps the session as before.
  const turnKey = { agentId, conversationId, engine: engine.id };
  const keeps = why === 'fold' ? session?.promptKey === input.promptKey : why === 'fit' || why === 'cold';
  // A later visible change cannot prove where an earlier opaque hide was.
  if (!coverage?.unchanged(agentId, conversationId) || !fence.matches(services.db, true)) return fallback('ledger changed', false);
  const cut = () => !nonce && keeps && session && engine.caps.revert && !store.shared(session) ? revertPlan(services, turnKey, session.ref, since, entries, split.items) : undefined;
  const revert = cut();
  const cursor = plan.memberCursor;
  // Seal the actual post-grouping, post-trailing-delta history and the
  // selected native replay boundary. A refused revert uses the full seal.
  const seal = (history: RebuildItem[], boundary?: typeof revert) => {
    const hash = createHash('sha256').update(JSON.stringify([plan.memberCursor, since, boundary?.turn, boundary?.from]));
    for (const item of history) hash.update(JSON.stringify(item));
    return hash.digest('hex');
  };
  const full = seal(items);
  const target = revert && previous && { thread: previous.conversationId, ref: previous.ref, generation: previous.generation, beforeTurn: revert.turn };
  const tail = revert && withMarks(revert.items, marks);
  const partial = tail && seal(tail, revert);
  const attemptedAt = services.clock.now();
  let scripts = scriptProjection(entries, revert?.from);
  let reverted = false;
  if (revert && target && tail && previous) {
    try {
      result = await engine.rebuild({ ...base, items: tail, revert: target, projectedCall: scripts.projectedCall, beforeWrite: () => {
        if (store.shared(previous)) throw new Error('Revert target shared');
        base.beforeWrite();
      } });
      reverted = true;
    } catch (error) {
      // Codex confirmed the cut but refused the injection or its verification.
      const failure = error as EngineRevertFailure | null;
      if (failure?.cut === true) {
        store.retireRevert(previous, attemptedAt);
        failure.retired?.();
        return fallback('revert not confirmed', false);
      }
      note(services, request.runId, { rebuild: 'revert_fallback', reason: error instanceof Error ? error.message.slice(0, 200) : 'failed' });
    }
  }
  if (!reverted) {
    if (revert) scripts = scriptProjection(entries);
    if (!coverage?.unchanged(agentId, conversationId) || !fence.matches(services.db, true)) return fallback('ledger changed', false);
    try { result = await engine.rebuild({ ...base, projectedCall: scripts.projectedCall }); } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 200) : 'failed';
      // A refusal is not tried again every turn (each try starts and deletes a session); B-080 wave 3: a rebuild that only timed out is.
      return fallback(reason, !timedOut(reason));
    }
  }
  let binding: SessionBinding;
  let committed = false;
  try {
    if (!result) return fallback('no rebuilt session', false);
    binding = {
      agentId, conversationId, engine: engine.id, accountId: account.id, ref: result.ref, generation: result.generation, cursorSeq: cursor,
      // The whole context the session starts with (history plus prompt and tools) in the engine's own unit, until it reports its own count
      // A reverted session runs on with the start it had (its start record names that key); a new one starts with the turn's
      contextTokens: Math.round((tokens + overhead) / unit), model: input.route.modelId, promptKey: reverted ? session?.promptKey ?? start.promptKey : start.promptKey, mode: plan.mode.key, updatedAt: services.clock.now(),
    };
    if (!coverage?.unchanged(agentId, conversationId) || !fence.matches(services.db, true)) return fallback('ledger changed', false);
    // Engine record counts are a sanity check, never proof of coverage.
    // Both ordinary and replacement bindings commit with the exact projection.
    const source = coverage;
    const proof = source && { ...source, unchanged: (agent: string, thread: string, verify?: boolean) => {
      if (!scripts.complete() || !source.unchanged(agent, thread, verify) || plan.memberCursor !== cursor) return false;
      if (!verify) return true;
      if (!reverted) return full === seal(items);
      const now = cut();
      return !!tail && !!now && !!target && target.ref === session?.ref && target.beforeTurn === now.turn
        && partial === seal(tail, revert) && partial === seal(withMarks(now.items, marks), now);
    } };
    if (!scripts.complete() || !proof?.complete || !proof.through || !result.ref?.trim() || result.generation !== base.generation
      || !Number.isSafeInteger(result.items) || result.items < 1 || !split.items.length
      || (reverted ? nonce || result.ref !== session?.ref : !store.fresh(engine.id, result.ref)))
      return fallback('rebuild unconfirmed', false);
    services.db.tx(() => {
      if (!fence.matches(services.db, true)) throw new Error('Binding changed');
      if (nonce) {
        store.replaceThread(binding, previous);
        policy.applied(agentId, conversationId, proof, nonce);
      } else {
        if (!store.save(binding, fence)) throw new Error('Binding changed');
        ledger.rebuilt(agentId, conversationId, proof);
      }
      fence = snapshot();
    });
    committed = true;
  } catch { return fallback('rebuild not committed', false); }
  finally {
    // Includes every rejected result, stale read, exception and write rollback.
    if (reverted && !committed && previous) store.retireRevert(previous, attemptedAt);
  }
  if (reverted && revert) keepTurnsBefore(services.db, turnKey, result.ref, revert.turn, services.clock.now());
  remember(pending, key, request.runId);
  note(services, request.runId, {
    rebuild: 'native', why, engine: engine.id, items: result.items, generation: result.generation, tokens,
    ...(why === 'fit' && session?.contextTokens ? { live: session.contextTokens } : {}),
    ...(last && last !== engine.id ? { from: last } : {}), ...(marks ? { marks: true } : {}), ...(probe.tier ? { tier: probe.tier } : {}),
    ...(reverted && revert ? { revert: true, fromOrder: revert.from } : {}), ...(leanNote ? { lean: leanNote } : {}),
  });
  return { session: binding, sinceSeq: cursor, fence };
}

/** The view's chat lines past their reach (window.ts oldChatLines over ledger.lines – the others' lines and my own posted words), sized as the rebuilt history counts them. */
function chatReach(ledger: NonNullable<RuntimeServices['ledger']>, agentId: string, thread: string, entries: readonly LedgerViewItem[], pinned: ReadonlySet<string>): LeanMark[] {
  let rows: LedgerItem[] = [];
  try { rows = ledger.lines?.(agentId, thread, { visibleOnly: true }) ?? ledger.items(agentId, thread, { kinds: ['message'] }); } catch { return []; }
  const shown = new Map(entries.map((entry) => [entry.itemId, entry]));
  return oldChatLines(rows, pinned).filter((mark) => shown.has(mark.itemId)).map((mark) => ({ ...mark, saves: tokensOf(shown.get(mark.itemId)!.text.length) }));
}

/** The probe of the turn's engine (a throw reads as a failed probe). */
function probeOf(services: RuntimeServices, input: NativeRebuildInput): Promise<RebuildProbe> {
  const cwd = turnCwd(services, input.plan.task, input.plan.agent.id);
  return probeFor(services, input.engine, input.account, cwd).catch((error): RebuildProbe => ({ version: 'unknown', ok: false, reason: String(error).slice(0, 120), at: services.clock.now() }));
}

/**
 * What the fit leaves in place besides chat lines: the newest turn here (its run, not this one), the history's closing words (the
 * last item of the agent's own work – without them the lines before it would fall back to the delta) and what is pinned (what
 * the main AI brought back, its hand-over).
 */
function keptByFit(
  ledger: NonNullable<RuntimeServices['ledger']>, agentId: string, conversationId: string, entries: readonly Pick<LedgerViewItem, 'itemId' | 'kind' | 'runId' | 'order'>[], runId: string,
): { newestRun?: string; pinned: Set<string> } {
  const own = [...entries].reverse().filter((entry) => entry.kind !== 'message');
  const newestRun = own.find((entry) => entry.runId && entry.runId !== runId)?.runId;
  let pinned = new Set<string>();
  const since = entries[0]?.order ?? 0;
  try {
    pinned = new Set(ledger.pinnedIds?.(agentId, conversationId, since)
      ?? ledger.items(agentId, conversationId, { since }).filter((item) => item.pinnedUntil !== undefined).map((item) => item.itemId));
  } catch { /* none known */ }
  if (own[0]) pinned.add(own[0].itemId);
  return { ...(newestRun ? { newestRun } : {}), pinned };
}
