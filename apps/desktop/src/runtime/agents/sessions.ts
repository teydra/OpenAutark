// Native engine session bindings: (agent, thread, engine) → Codex thread / Claude session id.
// The key's second part is the turn's thread (TurnPlan.thread, threadKey in shared/model/origin.ts) – stored in the column
// conversation_id: 13.11.2026 'main' for every turn of the agent (one context per agent), `split:<id>` for a part. Rows under
// the older per-chat, task or source keys are no longer read; a new main session starts.
// Owns: the `engine_sessions` rows (ref, generation, account, model, context size, the context
// window the engine reported for that model, the wake chat's seq of its last input, and – SES2 – the
// prompt key the session was started with and the mode of its last turn); B-080: the window an engine last reported for a model on any thread
// (reportedWindow – the window rule of turn-prepare.ts and splits/fork.ts).
// KI-Runde 17.11.2026 (package C): the engine's running cost total at the thread's last turn with the session ref it counts
// (costTotal – Claude Code's total_cost_usd counts the whole session; agents/turn-cost.ts turnOwnCost takes the difference);
// only setCostTotal writes it, a save leaves it, and it counts only for the ref it names.
// newest(): the agent's newest session of a thread on any engine.
// B-048 E2: a ref replaced by another (renewal, rebuild, account switch) or removed is recorded as superseded
// (kv 'superseded-sessions': who, which engine/account/ref, when) – only refs of rows the app wrote, i.e. sessions
// it created; agents/session-sweep.ts deletes them later. A newly bound ref tells the db's bind listeners.
// Never: treats a session as the agent's identity – it is disposable; when missing or
// mismatched the turn sends the full projection and a new session starts. Never deletes a provider session.

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { EngineId } from '../../shared/model/providers.ts';
import { LedgerStore } from '../context/ledger/store.ts';
import { KvRepo } from '../store/kv.ts';

/** kv namespace of superseded sessions (agents/session-sweep.ts deletes them). */
export const SUPERSEDED_NS = 'superseded-sessions';

export interface SupersededSession {
  agentId: string; conversationId: string; engine: EngineId; accountId?: string; ref: string;
  /** When it was superseded. */
  at: number;
  /** Failed deletion attempts so far. */
  attempts?: number;
}

/** The kv key of a superseded session. */
export function supersededKey(session: Pick<SupersededSession, 'engine' | 'accountId' | 'ref'>): string {
  return `${session.engine}:${session.accountId ?? ''}:${session.ref}`;
}

// A cleanup queue is not proof of freshness: the sweep drops even failed
// cleanups. Keep only a one-way identity, never an account, path or transcript.
// Clean renewals may rebind on a clean thread. Once fenced, a previous ref
// cannot count as new, and a quarantined ref cannot move to another thread.
const HISTORY = 'native-session-history';
const identity = (engine: EngineId, ref: string) => createHash('sha256').update(JSON.stringify([engine, ref])).digest('hex');
function unavailable(db: Db, engine: EngineId, ref: string, requireFresh: boolean): boolean {
  const prior = new KvRepo(db).get<'previous' | 'retired'>(HISTORY, identity(engine, ref));
  return prior === 'retired' || (requireFresh && prior !== undefined);
}

type BindListener = (binding: SessionBinding) => void;
const bindListeners = new WeakMap<Db, Set<BindListener>>();

/** Calls `listener` whenever a new ref is bound in this database (not on a save of the same ref); returns the unsubscribe. */
export function onSessionBound(db: Db, listener: BindListener): () => void {
  let set = bindListeners.get(db);
  if (!set) bindListeners.set(db, set = new Set());
  set.add(listener);
  return () => { set!.delete(listener); };
}

export interface SessionBinding {
  agentId: string;
  /** The thread: 'main' (the agent's one context) or `split:<id>`. */
  conversationId: string;
  engine: EngineId;
  accountId?: string;
  ref: string;
  generation: number;
  /** The wake chat's seq of the session's last input (kept for the record; nothing reads it back for a catch-up). */
  cursorSeq: number;
  contextTokens?: number;
  /** Context window the engine reported for `model` (used when the catalog has none). */
  contextWindow?: number;
  model?: string;
  /** sha256 of the stable prompt + sorted offered tool names (session-key.ts); none for rows before SES2. */
  promptKey?: string;
  /** Mode key of the session's last turn (S2: a changed one is told once, agents/turn-prepare.ts). */
  mode?: string;
  /** Package C: the engine's running cost total (USD) at the thread's last turn and the session ref it counts; only setCostTotal writes it. */
  costTotal?: { ref: string; usd: number };
  updatedAt: number;
}

interface Row {
  agent_id: string; conversation_id: string; engine: string; account_id: string | null; session_ref: string;
  cursor_seq: number; generation: number; context_tokens: number | null; context_window: number | null; model: string | null;
  prompt_key: string | null; mode: string | null; updated_at: number;
  cost_total?: number | null; cost_ref?: string | null; // package C (migration 108)
}

type Ref = Pick<SessionBinding, 'ref' | 'generation'>;
function same(a?: Ref, b?: Ref) {
  return a?.ref === b?.ref && a?.generation === b?.generation;
}

/** One choice/attempt. Private fields never travel with the engine input or notes.
 * Advance only on this attempt's own successful binding write. */
export class SessionFence {
  #stamp: string | undefined;
  #expected: SessionBinding | undefined;
  #key: [string, string, EngineId];

  constructor(db: Db, agent: string, thread: string, engine: EngineId) {
    this.#key = [agent, thread, engine];
    this.#stamp = new LedgerStore(db).generation(agent, thread);
    this.#expected = new SessionStore(db).get(...this.#key);
  }

  /** A fresh-text fallback must not adopt a racing successor's write authority. */
  replaced(db: Db): boolean {
    const current = new SessionStore(db).get(...this.#key);
    return !!current && (!same(current, this.#expected) || current.accountId !== this.#expected?.accountId);
  }

  matches(db: Db, allowPending = false): boolean {
    const [agent, thread] = this.#key;
    if (!allowPending && this.#stamp && !this.#stamp.startsWith('done:')) return false;
    const current = new SessionStore(db).get(...this.#key);
    return same(current, this.#expected) && current?.accountId === this.#expected?.accountId
      && (!current || !unavailable(db, current.engine, current.ref, false))
      && this.#stamp === new LedgerStore(db).generation(agent, thread);
  }

  allows(db: Db, session?: Ref, opening?: string): boolean {
    if (!this.matches(db, !session)) return false;
    if (opening !== undefined) return !session && !!opening.trim() && !unavailable(db, this.#key[2], opening, !!this.#stamp)
      && !db.get('SELECT 1 FROM engine_sessions WHERE engine = ? AND session_ref = ?', [this.#key[2], opening]);
    return !session || (!!session.ref.trim() && same(session, this.#expected));
  }

  canWrite(db: Db, binding: SessionBinding): boolean {
    const [agent, thread, engine] = this.#key;
    if (binding.agentId !== agent || binding.conversationId !== thread || binding.engine !== engine || !this.matches(db)) return false;
    return !unavailable(db, engine, binding.ref, !!this.#stamp && this.#expected?.ref !== binding.ref);
  }

  accept(binding: SessionBinding): void {
    this.#expected = { ...binding };
  }
}

export class SessionStore {
  private db: Db;
  constructor(db: Db) { this.db = db; }

  get(agentId: string, thread: string | undefined, engine: EngineId): SessionBinding | undefined {
    const row = this.db.get<Row>('SELECT * FROM engine_sessions WHERE agent_id = ? AND conversation_id = ? AND engine = ?', [agentId, thread ?? '', engine]);
    if (!row) return undefined;
    return {
      agentId: row.agent_id, conversationId: row.conversation_id, engine: row.engine as EngineId, accountId: row.account_id ?? undefined,
      ref: row.session_ref, generation: Number(row.generation), cursorSeq: Number(row.cursor_seq),
      contextTokens: row.context_tokens ?? undefined, contextWindow: row.context_window ?? undefined,
      model: row.model ?? undefined, promptKey: row.prompt_key ?? undefined, mode: row.mode ?? undefined, updatedAt: Number(row.updated_at),
      ...(typeof row.cost_total === 'number' && row.cost_ref ? { costTotal: { ref: row.cost_ref, usd: row.cost_total } } : {}), // package C
    };
  }

  /** Package S1: the agent's newest session of `thread` on any engine – the one its last turn there ran on. */
  newest(agentId: string, thread: string | undefined): SessionBinding | undefined {
    const row = this.db.get<{ engine: string }>('SELECT engine FROM engine_sessions WHERE agent_id = ? AND conversation_id = ? ORDER BY updated_at DESC LIMIT 1', [agentId, thread ?? '']);
    return row ? this.get(agentId, thread, row.engine as EngineId) : undefined;
  }

  /** Check a proposed fresh replacement before native injection and at commit. */
  fresh(engine: EngineId, ref: string): boolean {
    return !!ref.trim() && !this.db.get('SELECT 1 FROM engine_sessions WHERE engine = ? AND session_ref = ?', [engine, ref])
      && !unavailable(this.db, engine, ref, true);
  }

  /** Upsert. Without `contextWindow` the stored window is kept while the model stays the same. A replaced ref is recorded as superseded (B-048). */
  save(binding: SessionBinding, fence?: SessionFence): boolean {
    return this.db.tx(() => {
      if (!binding.ref.trim() || !Number.isSafeInteger(binding.generation)
        || !(fence ? fence.canWrite(this.db, binding) : !new LedgerStore(this.db).generation(binding.agentId, binding.conversationId)
          && !unavailable(this.db, binding.engine, binding.ref, false))) return false;
      this.write(binding);
      const current = this.get(binding.agentId, binding.conversationId, binding.engine);
      if (!same(current, binding) || current?.accountId !== binding.accountId) return false;
      fence?.accept(binding);
      return true;
    });
  }

  private write(binding: SessionBinding): void {
    const before = this.get(binding.agentId, binding.conversationId, binding.engine);
    if (before && before.ref !== binding.ref) this.supersede(before, binding.updatedAt);
    this.db.run(
      `INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, cursor_seq, generation, context_tokens, context_window, model, prompt_key, mode, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(agent_id, conversation_id, engine) DO UPDATE SET account_id = excluded.account_id, session_ref = excluded.session_ref,
         cursor_seq = excluded.cursor_seq, generation = excluded.generation, context_tokens = excluded.context_tokens,
         context_window = CASE WHEN excluded.context_window IS NOT NULL THEN excluded.context_window
           WHEN engine_sessions.model IS excluded.model THEN engine_sessions.context_window END,
         model = excluded.model, prompt_key = excluded.prompt_key, mode = excluded.mode, updated_at = excluded.updated_at`,
      [binding.agentId, binding.conversationId, binding.engine, binding.accountId ?? null, binding.ref, binding.cursorSeq,
        binding.generation, binding.contextTokens ?? null, binding.contextWindow ?? null, binding.model ?? null,
        binding.promptKey ?? null, binding.mode ?? null, binding.updatedAt],
    );
    if (before?.ref === binding.ref) return;
    for (const listener of [...(bindListeners.get(this.db) ?? [])]) { try { listener(binding); } catch { /* a listener never breaks a save */ } }
  }

  /** Inside the ledger replacement transaction. A failed switch back must
   * never resume a pre-hide prefix, even on a different engine. */
  replaceThread(binding: SessionBinding, previous?: SessionBinding): void {
    const { agentId, conversationId, engine, ref, generation, accountId } = binding;
    const current = this.get(agentId, conversationId, engine);
    if (current?.ref !== previous?.ref || current?.generation !== previous?.generation
      || !this.fresh(engine, ref)) throw new Error('Replacement is not fresh');
    this.write(binding);
    const others = this.db.all<{ engine: EngineId }>(
      'SELECT engine FROM engine_sessions WHERE agent_id = ? AND conversation_id = ? AND engine <> ?', [agentId, conversationId, engine]);
    for (const other of others) this.remove(agentId, conversationId, other.engine, binding.updatedAt);
    const selected = this.get(agentId, conversationId, engine);
    if (selected?.ref !== ref || selected.generation !== generation || selected.accountId !== accountId
      || others.some(other => this.get(agentId, conversationId, other.engine))) throw new Error('Replacement not bound');
  }

  /** B-048: records a ref the app created that no row binds any more (the sweep deletes it after the successor's first finished turn and 24 h). */
  private supersede(binding: SessionBinding, at: number, purge = false): void {
    const kv = new KvRepo(this.db);
    const key = identity(binding.engine, binding.ref);
    const fenced = purge || !!new LedgerStore(this.db).generation(binding.agentId, binding.conversationId);
    if (fenced) kv.set(HISTORY, key, 'retired', at);
    else kv.insert(HISTORY, key, 'previous', at);
    if (!unavailable(this.db, binding.engine, binding.ref, !fenced)) throw new Error('Session retirement was not recorded');
    if (purge) return; // the account purge owns cleanup, even when it fails
    try {
      const record: SupersededSession = {
        agentId: binding.agentId, conversationId: binding.conversationId, engine: binding.engine, ref: binding.ref, at,
        ...(binding.accountId ? { accountId: binding.accountId } : {}),
      };
      new KvRepo(this.db).set(SUPERSEDED_NS, supersededKey(record), record, at);
    } catch { /* bookkeeping only: the binding change goes on */ }
  }

  /**
   * B-080: the context window this engine last reported for `model` on any agent's thread – the window it really runs with
   * (Codex runs a model with another window than its API's); undefined when it never reported one.
   */
  reportedWindow(engine: EngineId, model: string): number | undefined {
    const row = this.db.get<{ context_window: number }>(
      'SELECT context_window FROM engine_sessions WHERE engine = ? AND model = ? AND context_window IS NOT NULL ORDER BY updated_at DESC LIMIT 1', [engine, model]);
    return row ? Number(row.context_window) : undefined;
  }

  /** Package C: keeps the engine's running cost total of session `ref` on the thread's row (the ref the finish binds may still come). */
  setCostTotal(agentId: string, thread: string | undefined, engine: EngineId, total: { ref: string; usd: number }): void {
    this.db.run('UPDATE engine_sessions SET cost_total = ?, cost_ref = ? WHERE agent_id = ? AND conversation_id = ? AND engine = ?',
      [total.usd, total.ref, agentId, thread ?? '', engine]);
  }

  /** Records the context window an engine reported for the bound session's model. */
  setContextWindow(agentId: string, thread: string | undefined, engine: EngineId, contextWindow: number): void {
    this.db.run('UPDATE engine_sessions SET context_window = ? WHERE agent_id = ? AND conversation_id = ? AND engine = ?',
      [Math.round(contextWindow), agentId, thread ?? '', engine]);
  }

  /** Drops the binding; its ref is recorded as superseded (B-048; `at`: when, default the row's last update). */
  remove(agentId: string, thread: string | undefined, engine: EngineId, at?: number): void {
    this.db.tx(() => this.retire(agentId, thread ?? '', engine, at));
  }

  /** An in-place cut requires sole ownership of the provider reference. */
  shared(binding: SessionBinding): boolean {
    return !!this.db.get(`SELECT 1 FROM engine_sessions WHERE engine = ? AND session_ref = ?
      AND NOT (agent_id = ? AND conversation_id = ?)`, [binding.engine, binding.ref, binding.agentId, binding.conversationId]);
  }

  /** Native history changed, but its projection did not commit. The provider
   * cannot participate in rollback. Quarantine the attempted ref even on a
   * clean thread and after a switch, never a successor using the same key. */
  retireRevert(expected: SessionBinding, at: number): void {
    this.db.tx(() => {
      const { agentId, conversationId, engine, ref } = expected;
      const current = this.get(agentId, conversationId, engine);
      if (current?.ref === ref && (!same(current, expected) || current.accountId !== expected.accountId)) return;
      // A new owner of the same ref must not inherit a global tombstone
      // or a sweep request. Remove only our exact old binding in that case.
      if (this.shared(expected)) {
        if (current?.ref === ref) this.unbind(current);
        return;
      }
      new KvRepo(this.db).set(HISTORY, identity(engine, ref), 'retired', at);
      if (!unavailable(this.db, engine, ref, false)) throw new Error('Revert retirement was not recorded');
      if (current?.ref === ref) {
        // Cleanup failure cannot roll back the durable refusal.
        try { this.remove(agentId, conversationId, engine, at); } catch { /* the fence still rejects the retired ref */ }
      }
    });
  }

  /** The explicit account purge retires even clean references before the first await. */
  retireAccount(engine: EngineId, account: string, at: number): number {
    return this.db.tx(() => {
      const rows = this.db.all<{ agent_id: string; conversation_id: string }>(
        'SELECT agent_id, conversation_id FROM engine_sessions WHERE engine = ? AND account_id = ?', [engine, account]);
      for (const row of rows) this.retire(row.agent_id, row.conversation_id, engine, at, true);
      return rows.length;
    });
  }

  private retire(agentId: string, thread: string, engine: EngineId, at?: number, purge = false): void {
    const before = this.get(agentId, thread, engine);
    if (!before) return;
    this.supersede(before, at ?? before.updatedAt, purge);
    this.unbind(before);
  }

  private unbind(before: SessionBinding): void {
    if (this.db.run(`DELETE FROM engine_sessions WHERE agent_id = ? AND conversation_id = ? AND engine = ?
      AND session_ref = ? AND generation = ? AND account_id IS ?`,
      [before.agentId, before.conversationId, before.engine, before.ref, before.generation, before.accountId ?? null]).changes !== 1)
      throw new Error('Session removal failed');
  }
}

/** The agent's native sessions here go: its next turn rebuilds them from the record (a move here, a record that changed under them). */
export function dropSessions(db: Db, agentId: string): void {
  const sessions = new SessionStore(db);
  for (const row of db.all<{ conversation_id: string; engine: string }>('SELECT conversation_id, engine FROM engine_sessions WHERE agent_id = ?', [agentId])) {
    sessions.remove(agentId, row.conversation_id, row.engine as EngineId);
  }
}

const waiting = new WeakMap<object, Map<string, () => void>>();

/** The agent's native sessions here go once no turn of it runs here (its runs' final status), so its next turn rebuilds them from the record. */
export function dropSessionsAfterTurn(s: Pick<RuntimeServices, 'db' | 'bus'>, agentId: string): void {
  const open = () => s.db.all<{ id: string }>(`SELECT id FROM runs WHERE agent_id = ? AND status IN ('queued', 'running')`, [agentId]).map((run) => run.id);
  if (!open().length) { dropSessions(s.db, agentId); return; }
  waiting.get(s.db)?.get(agentId)?.(); // one listener per agent
  const off = s.bus.on('run.upserted', (run) => {
    if (run.agentId !== agentId || open().length) return;
    stop();
    dropSessions(s.db, agentId);
  });
  const stop = () => { off(); waiting.get(s.db)?.delete(agentId); };
  let mine = waiting.get(s.db);
  if (!mine) waiting.set(s.db, (mine = new Map()));
  mine.set(agentId, stop);
}