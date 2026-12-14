// ContextLedger (B-048 E1): the single source of what an agent's working context in a thread is (13.11.2026: its main
// thread spans every chat; a split's part has its own – F26: a forked part's starts as a copy of its parent's up to the split, fork()) – ids, order,
// token estimates, titles, marks (keep / condensed / hidden), pins, what the native session holds (applied)
// and the way back to every original. The agent marks its own items (context.fold, fold.ts), code leans and fits them
// (window.ts), the native rebuild (agents/rebuild.ts) reads view(), the agent restores through context.restore (tools/builtin/context.ts).
// Owns: the contract's methods over store.ts, capture (capture.ts), originals (originals.ts), the view
// (view.ts) and retention (retention.ts: after ordinary marks, a bounded start-up pass, a removed chat), the person's
// Forget (forget.ts: copies cleared, originals that mention it pruned – rpc knowledge.forget calls it); the
// person's edit retitles a message's rows (and lifts a condensed/hidden mark set before the edit: the new text
// shows again), a deleted message's rows keep none of its words and leave the view; a restore pins from the
// running turn even before that turn captured anything – for PIN_TURNS turns, or for good with `keep` (B-050 K5:
// pinned_until = KEEP_PIN, at most KEEP_TOKENS per agent and chat – beyond that a keep pins for PIN_TURNS turns;
// `keep: false` ends a pin for good, so the subconscious may condense the item again); a plain restore never shortens a
// pin that holds longer. B-049 F9: a nested item (a call inside a code-mode script, store.ts) shows as `nested` and is
// left out of what a rebuild would change (needsRebuild) and never marked by the subconscious: the native session never held it.
// The agent's own fold (owner 29.11.2026, context/ledger/fold.ts): handover() pins the hand-over a run wrote (its checkpoint
// items) for good; a checkpoint is never condensed or hidden by any mark but the agent's own ('fold'). foldPending() says a
// mark of the agent's own waits for its session. lines() is the thread's chat lines,
// the others' and the agent's own posted words, which share one reach.
// Never: posts, routes or rebuilds sessions itself; treats ledger text as instructions; lets a capture
// failure reach the journal or the turn.

import type { ContextLedger, LedgerRun, RebuildNeed, RuntimeServices } from '../../contracts.ts';
import { createHash } from 'node:crypto';
import type { LedgerProjection, LedgerVersionRow } from '../../contracts/ledger.ts';
import {
  estimateTokens, KIND_PREFIX, ledgerTitle, liveTokens, PIN_TURNS, type FileObservation, type LedgerItem,type LedgerKind, type LedgerMark, type LedgerView, type LedgerViewItem, type NewLedgerItem,
} from '../../../shared/model/context-ledger.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { renderContext } from '../delta.ts';
import { redactText, renderMessages } from '../render.ts';
import { LedgerCapture, observation } from './capture.ts';
import { callArgsOf, originalOf, readJournal, messageAccess, neutralTitle, readMessage, hydrate, omission, omitted, unresolved, SOURCE_UNAVAILABLE } from './originals.ts';
import { forgetChat, prune, pruneAll, type RetentionDeps } from './retention.ts';
import { forgetInLedger, type LedgerForget } from './forget.ts';
import { LedgerStore, toItem, type LedgerRow, type ReplayChange } from './store.ts';
import { goneWithScript, viewItem, VIEW_OWN_OUTPUT_CHARS, type ViewDeps } from './view.ts';

/** Condensed texts and mark reasons are capped (a condensed text is keywords, never a second original). */
const CONDENSED_CHARS = 4000;
const REASON_CHARS = 300;
/** original(): the whole original up to this many characters (context.restore caps per call itself). */
const ORIGINAL_CHARS = 1_000_000;
/** The restore stamp costs about this much (shared/model/context-ledger.ts compactStamp). */
const STAMP_TOKENS = 20;
/** B-050 K5: a pin for good (a turn count no chat reaches; fold.ts reads it as pinned too). */
export const KEEP_PIN = Number.MAX_SAFE_INTEGER;
/**
 * B-050 K5: at most this many tokens per agent and chat are kept for good; a keep beyond it pins for PIN_TURNS turns.
 * 17.11.2026: 15,000 at two characters per token (shared CHARS_PER_TOKEN) – the same ~30k characters the 10,000 held at three.
 */
export const KEEP_TOKENS = 15_000;

export interface LedgerOptions {
  services: () => RuntimeServices;
  /** Tests: a smaller retention budget (bytes). */
  budget?: number;
}

const versionRow = ({ itemId, kind, state, createdAt, nested, fileObservation }: LedgerItem): LedgerVersionRow => ({ itemId, kind, state, createdAt, nested, fileObservation });

export class ContextLedgerService implements ContextLedger {
  private readonly options: LedgerOptions;
  private captureCache: LedgerCapture | undefined;

  constructor(options: LedgerOptions) {
    this.options = options;
  }

  private get s(): RuntimeServices {
    return this.options.services();
  }

  private get store(): LedgerStore {
    return new LedgerStore(this.s.db, this.s.files);
  }

  private get capturing(): LedgerCapture {
    return (this.captureCache ??= new LedgerCapture({
      db: this.s.db, store: this.store, chats: this.s.chats, files: this.s.files, log: this.s.log,
      record: (agentId, conversationId, item) => this.record(agentId, conversationId, item),
      mark: (agentId, conversationId, marks) => this.mark(agentId, conversationId, marks),
      renderMessage: (message, agentId, thread) => this.renderMessage(message, agentId, thread),
    }));
  }

  private renderMessage(message: Message, agentId: string, thread: string): string {
    const ctx = renderContext(this.s, agentId);
    ctx.readQuote = (id, chatId) => {
      const target = this.store.quoteMeta(agentId, thread, id);
      const access = target && messageAccess(this.s.db, target, chatId);
      return typeof access === 'object' ? readMessage(this.s.chats, access) : undefined;
    };
    const lines = renderMessages(ctx, [message], { images: false }).lines;
    return redactText(this.s, lines.join('\n'));
  }

  private redact = (text: string): string => redactText(this.s, text);

  private journal(rows: LedgerRow[], explicit = false, max = 0) {
    return readJournal(this.s.db, rows, explicit, { files: this.s.files, max, redact: this.redact });
  }

  private viewDeps(thread: string, rows: LedgerRow[], max = 0, explicit = false): ViewDeps {
    return { journal: this.journal(rows, explicit, max), db: this.s.db, files: this.s.files, chats: this.s.chats, redact: this.redact, renderMessage: (message, agentId) => this.renderMessage(message, agentId, thread) };
  }

  private previews({ journal }: Pick<ViewDeps, 'journal'>, rows: LedgerRow[]) {
    this.store.previews(rows.filter(row => row.state !== 'hidden' && journal.has(row) && !omission(journal, row)
      && (row.kind === 'tool' || row.kind === 'skill' || row.kind === 'file')));
  }

  private retention(): RetentionDeps {
    return { db: this.s.db, store: this.store, files: this.s.files, log: this.s.log, now: () => this.s.clock.now(), budget: this.options.budget };
  }

  record(agentId: string, conversationId: string, item: NewLedgerItem): LedgerItem {
    const tokens = Math.max(0, Math.round(item.tokens ?? estimateTokens(item.text)));
    const title = ledgerTitle(item.title ?? item.text, item.kind);
    const row = this.s.db.tx(() => {
      const known = item.ref ? this.store.byRef(agentId, conversationId, item.ref) : undefined;
      if (known) {
        this.previews({ journal: this.journal([known]) }, [known]);
        return this.store.refresh(known, { title, tokens, ...(item.bytes !== undefined ? { bytes: Math.max(0, Math.round(item.bytes)) } : {}) });
      }
      return this.store.insert({
        agent_id: agentId, conversation_id: conversationId, kind: item.kind,
        run_id: item.runId ?? null, created_at: item.createdAt ?? this.s.clock.now(), tokens, title,
        origin_engine: item.origin?.engine ?? null, origin_model: item.origin?.model ?? null, ref: item.ref ?? null, bytes: Math.max(0, Math.round(item.bytes ?? 0)),
      });
    });
    const access = messageAccess(this.s.db, row);
    return this.item(row, this.turns(agentId, conversationId), access === 'echo' ? SOURCE_UNAVAILABLE : access);
  }

  /** Old ledgers may still contain status echoes. Check once, without reading message bodies. */
  private project(rows: LedgerRow[], turns: number, journal = this.journal(rows)): LedgerItem[] {
    return rows.flatMap((row) => {
      const access = messageAccess(this.s.db, row);
      return access === 'echo' || omitted(journal, row) ? [] : this.item(row, turns, access, journal);
    });
  }

  /** A row as callers see it; title and condensed text redacted on the way out (a secret saved after the capture). */
  private item(row: LedgerRow, turns: number, access: ReturnType<typeof messageAccess>, journal = this.journal([row])): LedgerItem {
    const item = toItem(row, turns);
    if (typeof access === 'string') return {
      agentId: item.agentId, conversationId: item.conversationId, itemId: item.itemId,
      kind: item.kind, order: item.order, createdAt: item.createdAt, tokens: item.tokens,
      title: access, state: item.state, origin: {}, pruned: true,
      ...(item.pinnedUntil !== undefined ? { pinnedUntil: item.pinnedUntil } : {}),
      ...(item.markedBy ? { markedBy: item.markedBy } : {}),
    };
    const held = omission(journal, row);
    // record() needs a write receipt even when this row cannot be listed.
    // A visible marker, in contrast, carries no original token estimate.
    if (omitted(journal, row) || (held && !held.name)) return {
      agentId: item.agentId, conversationId: item.conversationId, itemId: item.itemId,
      kind: item.kind, order: item.order, createdAt: item.createdAt, state: item.state,
      tokens: held ? 0 : item.tokens, title: held?.text ?? '', origin: {}, ...(held?.reason === 'blocked' ? { pruned: true } : {}),
    };
    if (unresolved(journal, row)) {
      item.tokens = 0;
      delete item.pinnedUntil;
    }
    if (held) return { ...item, title: held.text, pruned: true, condensed: undefined, markReason: undefined };
    if (row.state === 'hidden' && row.pruned_at === null && row.ref?.startsWith('item:'))
      return { ...item, title: journal.get(row)?.name ?? '[Hidden item]', condensed: undefined, markReason: undefined };
    item.title = neutralTitle(access) ?? this.redact(item.title);
    if (item.condensed) item.condensed = this.redact(item.condensed);
    return item;
  }

  items(agentId: string, conversationId: string, opts: { fields: 'versions' }): LedgerVersionRow[];
  items(agentId: string, conversationId: string, opts?: { since?: number; kinds?: LedgerKind[] }): LedgerItem[];
  items(agentId: string, conversationId: string, opts: { since?: number; kinds?: LedgerKind[]; fields?: 'versions' } = {}): LedgerItem[] | LedgerVersionRow[] {
    const rows = this.store.rows(agentId, conversationId, opts.since, opts.kinds);
    const deps = this.viewDeps(conversationId, rows);
    if (opts.fields !== 'versions') this.previews(deps, rows);
    const journal = deps.journal;
    this.store.observations(journal);
    // 'versions' picks fields that hold none of a row's words; every row that carries text goes through item(), which redacts it.
    if (opts.fields === 'versions') return rows.filter(row => !unresolved(journal, row)).map((row) => versionRow(toItem(row, 0)));
    const turns = this.turns(agentId, conversationId);
    return this.project(rows, turns, journal);
  }

  /** Notices use admitted keys only, never titles or condensed text. */
  noticeMarks(agentId: string, conversationId: string): Array<Pick<LedgerItem, 'itemId' | 'state'>> {
    const rows = this.store.noticeRows(agentId, conversationId);
    const journal = this.journal(rows);
    return rows.filter(row => !row.nested && !unresolved(journal, row))
      .map(row => ({ itemId: row.item_id, state: row.state }));
  }

  pinnedIds(agentId: string, conversationId: string, since: number): string[] {
    return this.store.pinnedIds(agentId, conversationId, since, this.turns(agentId, conversationId));
  }

  mark(agentId: string, conversationId: string, marks: LedgerMark[], expected?: ReadonlyMap<string, LedgerMark['state']>): number {
    if (!marks.length) return 0;
    const restoring = marks.every(mark => mark.by === 'restore' && mark.state === 'keep' && mark.itemId.startsWith(KIND_PREFIX.message));
    let written = 0;
    const now = this.s.clock.now();
    this.s.db.tx(() => {
      const turns = this.turns(agentId, conversationId);
      let kept = this.store.pinnedTokens(agentId, conversationId, KEEP_PIN, restoring);
      for (const mark of marks) {
        const row = this.store.row(agentId, conversationId, String(mark.itemId ?? '').trim().toLowerCase(), restoring);
        if (!row) continue;
        // Recheck automatic plans under the write lock, including ones delayed
        // by file stats. A fit may hide a condensation only if it saw that state.
        if (mark.by === 'window' || mark.by === 'stale' || mark.by === 'agent') {
          if (row.state === 'hidden' || (row.pinned_until !== null && row.pinned_until >= turns)) continue;
          if (expected && expected.get(row.item_id) !== row.state) continue;
          if (row.state !== 'keep' && !(mark.by === 'window' && mark.state === 'hidden' && expected)) continue;
        }
        if (!restoring && (row.pc != null || row.ref?.startsWith('item:') || mark.by === 'restore' || mark.by === 'subconscious')) {
          const journal = this.journal([row], mark.by === 'restore');
          if (row.pc != null && omitted(journal, row)) continue;
          if (mark.by === 'restore' && journal.missing?.has(row)) continue;
          this.previews({ journal }, [row]);
        }
        if (mark.by === 'subconscious' && Number(row.nested)) continue; // B-049 F9: nothing to save – the context never held it
        if (row.kind === 'checkpoint' && mark.state !== 'keep' && mark.by !== 'fold') continue; // a hand-over stays whole until the agent folds it itself
        const condensed = (mark.condensed?.trim() || row.condensed || '').slice(0, CONDENSED_CHARS);
        if (mark.state === 'condensed' && !condensed) continue; // nothing to show in its place
        let pinnedUntil: number | undefined;
        if (mark.by === 'restore') {
          const held = Number(row.pinned_until ?? 0);
          const tokens = liveTokens({ tokens: Number(row.tokens), nested: Boolean(Number(row.nested)) }); // B-049 F9: a nested item takes no room
          if (held >= KEEP_PIN) pinnedUntil = mark.keep === false ? turns : KEEP_PIN; // keep: false lets it go (pinned this turn only)
          else if (mark.keep && kept + tokens <= KEEP_TOKENS) pinnedUntil = KEEP_PIN; // within the room kept for good
          else pinnedUntil = Math.max(turns + PIN_TURNS, held);
          kept += (pinnedUntil >= KEEP_PIN ? tokens : 0) - (held >= KEEP_PIN ? tokens : 0);
        }
        if (!written) this.store.beforeMarks(agentId, conversationId, marks.flatMap(change => change.by === 'fold' && change.state === 'hidden'
          ? [String(change.itemId ?? '').trim().toLowerCase()] : []), now);
        written++;
        this.store.setMark(row, {
          state: mark.state, condensed: restoring || !mark.condensed?.trim() ? undefined : condensed, by: mark.by, reason: String(mark.reason ?? '').slice(0, REASON_CHARS), at: now,
          ...(pinnedUntil !== undefined ? { pinnedUntil } : {}),
        });
      }
    });
    // Restoring cannot add retention pressure. A sweep here could open unrelated journal data.
    if (restoring) return written;
    try { prune(this.retention(), agentId, conversationId); } catch (error) { this.s.log.warn('context ledger retention failed', { agentId, conversationId, error: String(error) }); }
    return written;
  }

  /** The thread's chat lines in order: the others' lines and the agent's own words it posted in a chat (they share one reach). */
  lines(agentId: string, conversationId: string, options?: { visibleOnly?: boolean }): LedgerItem[] {
    if (options?.visibleOnly) {
      const turns = this.turns(agentId, conversationId);
      return this.project(this.store.visibleLineRows(agentId, conversationId), turns);
    }
    const posted = this.store.postedItems(agentId, conversationId);
    const turns = this.turns(agentId, conversationId);
    const rows = this.store.rows(agentId, conversationId, undefined, ['message', 'assistant'])
      .filter((row) => row.kind === 'message' || posted.has(row.item_id));
    return this.project(rows, turns);
  }

  handover(agentId: string, conversationId: string, runId: string): string[] {
    const written = this.store.rows(agentId, conversationId).filter((row) => row.kind === 'checkpoint' && row.run_id === runId && row.state === 'keep');
    for (const row of written) this.store.pin(row, KEEP_PIN);
    return written.map((row) => row.item_id);
  }

  foldPending(agentId: string, conversationId: string): boolean {
    return this.store.foldPending(agentId, conversationId);
  }

  original(agentId: string, conversationId: string, itemId: string): { text: string; pruned: boolean; args?: string; withheld?: 'blocked' | 'unverified'; gone?: true } | undefined {
    const row = this.store.originalRow(agentId, conversationId, itemId.trim().toLowerCase());
    if (!row) return undefined;
    const deps = this.viewDeps(conversationId, [row], ORIGINAL_CHARS, true);
    this.previews(deps, [row]);
    hydrate(deps.db, deps.journal, [row]);
    const found = originalOf(deps, row, ORIGINAL_CHARS);
    if (!found) return undefined;
    const args = found.pruned || found.withheld ? undefined : callArgsOf(deps, row);
    return { text: found.text, pruned: found.pruned, ...(found.withheld ? { withheld: found.withheld } : {}), ...(found.gone ? { gone: true as const } : {}), ...(args ? { args } : {}) };
  }

  view(agentId: string, conversationId: string): LedgerView {
    return this.renderView(agentId, conversationId, this.store.viewRows(agentId, conversationId)).view;
  }

  projection(agentId: string, conversationId: string): LedgerProjection {
    const { through, version, count } = this.store.revision(agentId, conversationId);
    const render = () => {
      const { view, complete, covered } = this.renderView(agentId, conversationId, this.store.viewRows(agentId, conversationId));
      // Read failures propagate, unlike the best-effort stateless marksOf.
      const notice = this.noticeMarks(agentId, conversationId);
      const changes = this.store.pendingRevisions(agentId, conversationId);
      // A hide is an intentional absence, including rows never loaded by
      // viewRows. All other changes need positive, per-item render coverage.
      const validated = changes.every(row => row.state === 'hidden' || covered.has(row.itemId));
      return { view, notice, changes, complete: complete && validated };
    };
    const projection = render();
    const digest = ({ view, notice, changes }: typeof projection) => {
      const hash = createHash('sha256');
      hash.update(JSON.stringify([through, notice, changes]));
      for (const item of view) hash.update(JSON.stringify(item));
      return hash.digest('hex');
    };
    const sent = digest(projection);
    const current = () => {
      const now = this.store.revision(agentId, conversationId);
      return now.through === through && now.version === version && now.count === count;
    };
    return { through, ...projection, unchanged: (agent, thread, verify) => {
      if (!projection.complete || agent !== agentId || thread !== conversationId || !current()) return false;
      if (!verify) return true;
      const check = render();
      return check.complete && sent === digest(projection) && sent === digest(check) && current();
    } };
  }

  private renderView(agentId: string, conversationId: string, rows: LedgerRow[]) {
    let complete = true;
    const deps = this.viewDeps(conversationId, rows, VIEW_OWN_OUTPUT_CHARS);
    const out: LedgerViewItem[] = [];
    const gone = goneWithScript(deps, rows);
    const covered = new Set<string>();
    // Only *verified* nested calls can disappear with a hidden script.
    for (const row of rows) if (gone.has(row.item_id) && row.nested && !unresolved(deps.journal, row)) covered.add(row.item_id);
    const visible = rows.filter(row => row.state !== 'hidden' && !gone.has(row.item_id));
    this.previews(deps, visible);
    complete = hydrate(deps.db, deps.journal, visible);
    deps.incomplete = () => { complete = false; };
    for (const row of visible) {
      let unavailable = false;
      deps.unavailable = () => { unavailable = true; };
      try {
        const item = viewItem(deps, row);
        if (item) {
          out.push(item);
          // A visible change needs content. Neither a blocked legacy notice
          // nor a placeholder for an unverified pair can carry that change.
          const pair = deps.journal.get(row);
          const retained = !pair?.managed || (item.call?.managed && item.call.name === pair.name && item.call.callId === pair.callId);
          if (retained && !unavailable && !omission(deps.journal, row) && row.pruned_at === null && !deps.journal.missing?.has(row))
            covered.add(row.item_id);
        } else if (messageAccess(deps.db, row) === 'echo') covered.add(row.item_id);
        else if (!omitted(deps.journal, row)) complete = false;
      } catch (error) {
        complete = false;
        this.s.log.warn('context ledger view item failed', { agentId, conversationId, itemId: row.item_id, error: String(error) });
      }
    }
    return { view: out, complete, covered };
  }

  traceView(agentId: string, conversationId: string, limit: number): LedgerView {
    return this.renderView(agentId, conversationId, this.store.traceRows(agentId, conversationId, limit)).view;
  }

  fileCalls(agentId: string, conversationId: string): Array<{ itemId: string; observation: FileObservation }> {
    return this.store.unobservedCalls(agentId, conversationId).flatMap((call) => {
      const seen = observation(call.name, call.args);
      return seen ? [{ itemId: call.item_id, observation: seen }] : [];
    });
  }

  pendingStale(agentId: string, conversationId: string, since?: number): string[] {
    return this.admitted(conversationId, this.store.pendingStale(agentId, conversationId, since))
      .flatMap(row => row.condensed ? [this.redact(row.condensed)] : []); // goes into the turn as it is; a path may hold a secret
  }

  private admitted(thread: string, rows: LedgerRow[]) {
    if (!rows.some(row => row.pc != null || row.ref?.startsWith('item:'))) return rows;
    const deps = this.viewDeps(thread, rows);
    this.previews(deps, rows);
    return rows.filter(row => !omitted(deps.journal, row));
  }

  needsRebuild(agentId: string, conversationId: string, from = 0): RebuildNeed | undefined {
    // B-049 F9: a nested row (a call inside a code-mode script) is never in the native session – its mark changes nothing there.
    // B-080: nor does a row before the part the session holds (window.ts): its mark waited there for good (628 refused rebuilds, live 05.–08.11.).
    return this.rebuildNeed(this.admitted(conversationId, this.store.changed(agentId, conversationId, from)));
  }

  private rebuildNeed(changed: readonly ReplayChange[]): RebuildNeed | undefined {
    if (!changed.length) return undefined;
    const count = { condensed: 0, hidden: 0, restored: 0 };
    let saves = 0;
    for (const row of changed) {
      const tokens = Number(row.tokens);
      const condensedCost = estimateTokens(row.condensed ?? '') + STAMP_TOKENS;
      const held = row.applied === 'hidden' ? 0 : row.applied === 'condensed' ? condensedCost : tokens;
      const next = row.state === 'hidden' ? 0 : row.state === 'condensed' ? condensedCost : tokens;
      saves += held - next;
      if (row.state === 'keep') count.restored++;
      else count[row.state]++;
    }
    const parts = (Object.entries(count) as Array<[string, number]>).filter(([, n]) => n > 0).map(([what, n]) => `${n} ${what}`);
    return { since: Number(changed[0].order), reason: `${parts.join(', ')} since the last rebuild`, saves };
  }

  rebuilt(agentId: string, conversationId: string, proof: LedgerProjection): void {
    this.store.applied(agentId, conversationId, proof);
  }

  fork(agentId: string, from: string, to: string, runId: string): number {
    return this.store.copy(agentId, from, to, runId);
  }

  capture(run: LedgerRun): void {
    if (!run.thread || !run.agentId) return;
    try { this.capturing.attach(run); } catch (error) { this.s.log.warn('context ledger capture failed', { runId: run.runId, error: String(error) }); }
  }

  /** Is this run attached (tests, diagnostics)? */
  attached(runId: string): LedgerRun | undefined {
    return this.captureCache?.attached(runId);
  }

  holds(runId: string): boolean {
    return this.attached(runId) !== undefined;
  }

  start(): () => void {
    const bus = this.s.bus;
    const stops = [
      bus.on('run.item', (item) => this.capturing.onItem(item)),
      bus.on('run.upserted', (run) => this.capturing.onRun(run)),
      bus.on('conversation.removed', ({ id }) => {
        try { forgetChat(this.retention(), id); } catch (error) { this.s.log.warn('context ledger: removed chat not cleared', { conversationId: id, error: String(error) }); }
      }),
      // The person's edit or delete reaches the ledger: no title keeps words that are gone.
      bus.on('message.removed', ({ id, conversationId }) => {
        try { this.store.forgetMessage(id, this.s.clock.now()); } catch (error) { this.s.log.warn('context ledger: deleted message not cleared', { conversationId, error: String(error) }); }
      }),
      bus.on('message.updated', (message) => {
        try { this.messageChanged(message); } catch (error) { this.s.log.warn('context ledger: edited message not updated', { conversationId: message.conversationId, error: String(error) }); }
      }),
    ];
    const pass = setImmediate(() => {
      try { pruneAll(this.retention()); } catch (error) { this.s.log.warn('context ledger start-up retention failed', { error: String(error) }); }
    });
    (pass as { unref?: () => void }).unref?.();
    return () => { clearImmediate(pass); for (const stop of stops) stop(); };
  }

  private messageChanged(message: Message): void {
    for (const row of this.store.byMessage(message.id)) {
      const access = messageAccess(this.s.db, row, message.conversationId);
      if (typeof access !== 'object') continue;
      const line = this.renderMessage(message, row.agent_id, row.conversation_id);
      const title = neutralTitle(access) ?? ledgerTitle(line.replace(/^\[[^\]\n]{1,200}\]\s*/, ''), `Message #${message.seq}`);
      if (title !== row.title) this.store.retitle(row, title, estimateTokens(line));
      // Condensed or hidden before this edit: the mark described the old words – the new text shows again.
      if (row.state !== 'keep' && row.pruned_at === null && message.editedAt !== undefined && Number(row.marked_at ?? 0) <= message.editedAt) this.store.reopen(row, this.s.clock.now());
    }
  }

  /** The agent's turn count in the chat (the unit of a pin): the turns that captured items, plus its running turn
   *  when that one captured nothing yet (a continuation without new lines that restores first – else the pin ends a turn early). */
  turns(agentId: string, conversationId: string): number {
    const counted = this.store.turns(agentId, conversationId);
    const running = this.captureCache?.attachedFor(agentId, conversationId) ?? [];
    return counted + (running.some((runId) => !this.store.hasRun(agentId, conversationId, runId)) ? 1 : 0);
  }

  /** The person's Forget – the ledger's copies and the originals that mention it (forget.ts). */
  forget(match: (text: string) => boolean): LedgerForget {
    return forgetInLedger(this.retention(), match);
  }
}
