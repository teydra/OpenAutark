// Reading a stream of the journal from where the tagger stands: a chat's messages in their order, or an
// agent's (or a split part's) finished turns in the order they ended – only the turns this PC ran (store/ranges.ts
// OWN_TURNS). A position is [seq] in a chat and [ended_at, run rowid, item seq] in a run log, so a long turn can be taken
// in pieces. Read only, row by row from the journal – nothing is copied anywhere.
// Owns: which rows come next and what they are called. Never: tags or writes anything.

import type { Db } from '../db/database.ts';
import type { Run } from '../../shared/model/runs.ts';
import { parseStream, type Range, type RangeScope } from '../../shared/model/ranges.ts';
import { MessageRepo } from '../chat/message-repo.ts';
import { OWN_TURNS, type RangeRepo } from '../store/ranges.ts';
import { RunItemRepo, RunRepo } from '../store/runs.ts';
import { chatLines, cut, runLines, type Line } from './lines.ts';
import type { ScopeOf } from './scope.ts';

export interface StreamContext {
  db: Db;
  start: RangeRepo['start'];
  scopeOf: ScopeOf;
  /** This PC's device id. */
  self: string;
  /** The name of an agent, a person or the owner. */
  nameOf(id: string): string;
  modelName(id: string): string;
}

export interface Entry {
  line: Line;
  /** Where the stream stands once this line is taken. */
  at: number[];
  scope: RangeScope;
  taskId?: string;
  /** Who said or did it, as a range names them. */
  by: string;
}

export interface Read {
  entries: Entry[];
  /** Where the stream stands after everything read, also rows that made no line. */
  end: number[];
  /** There is more to read after `end`. */
  more: boolean;
  /** This cursor consumed a row whose scope could not be resolved. Close the prior piece before going on. */
  boundary?: true;
  /** Scope of the consumed block when it made no lines. A foreign silent block is still a hard boundary. */
  skippedScope?: RangeScope;
}

const CHAT_ROWS = 200;
const RUNS_A_READ = 20;

/** Every page stays above the session's initial rowids, including the first read of a newly marked stream. */
export function readStream(ctx: StreamContext, stream: string, after: readonly number[], limit: number): Read {
  const parsed = parseStream(stream)!;
  return parsed.kind === 'chat' ? readChat(ctx, parsed.id, after) : readRuns(ctx, parsed.kind, parsed.id, after, limit);
}

function readChat(ctx: StreamContext, conversationId: string, after: readonly number[]): Read {
  // Seek past the startup rowid. The conversation/seq index would walk the chat from its first message.
  const rows = ctx.db.all<{ id: string; seq: number; state: string; kind: string }>(
    `SELECT id, seq, state, kind FROM messages NOT INDEXED WHERE conversation_id = ? AND rowid > ? AND created_at >= ?
       AND seq > ? ORDER BY seq LIMIT ?`,
    [conversationId, ctx.start.messages, ctx.start.at, after[0] ?? 0, CHAT_ROWS]);
  const messages = new MessageRepo(ctx.db);
  const room = ctx.db.get<{ id: string }>('SELECT id FROM tasks WHERE id = ?', [conversationId])?.id;
  const entries: Entry[] = [];
  let end = [...after];
  let scanned: RangeScope | undefined;
  const finish = (more: boolean): Read => ({ entries, end, more, ...(!entries.length && scanned ? { skippedScope: scanned } : {}) });
  for (const row of rows) {
    if (row.state === 'streaming') return finish(false);
    const at = [Number(row.seq)];
    const message = row.kind === 'text' || row.kind === 'answer' ? messages.get(row.id) : undefined;
    if (message) {
      const scope = ctx.scopeOf(ctx.db, message);
      if (!scope) return entries.length ? finish(true) : { entries, end: at, more: true, boundary: true };
      if (scanned && scope !== scanned) return finish(true);
      scanned = scope;
      const line = chatLines([message])[0];
      const taskId = message.taskId ?? room;
      if (line) entries.push({ line, at, scope, by: ctx.nameOf(message.authorId), ...(taskId ? { taskId } : {}) });
    }
    end = at;
  }
  return finish(rows.length === CHAT_ROWS);
}

/** "part of agent · model · high": a later reader weighs what a part found by what ran it. */
function partLabel(ctx: StreamContext, run: Run): string {
  const split = run.splitId ? ctx.db.get<{ model: string | null; effort: string | null }>('SELECT model, effort FROM splits WHERE id = ?', [run.splitId]) : undefined;
  const asked = split?.model && !['check', 'chain', 'judgment'].includes(split.model) ? split.model : undefined;
  const model = run.model ?? asked;
  const effort = run.effort ?? split?.effort ?? undefined;
  return [`part of ${ctx.nameOf(run.agentId)}`, model ? ctx.modelName(model) : '', effort ?? ''].filter(Boolean).join(' · ');
}

function aboutOf(run: Run): string {
  return run.taskId ? 'task turn' : run.conversationId ? 'chat turn' : '';
}

function readRuns(ctx: StreamContext, kind: 'agent' | 'part', id: string, after: readonly number[], limit: number): Read {
  const [ended = ctx.start.at, rowid = 0, seq = 0] = after;
  const own = kind === 'agent' ? 'agent_id = ? AND split_id IS NULL' : 'split_id = ?';
  const rows = ctx.db.all<{ pos: number; id: string; ended_at: number }>(
    `SELECT rowid AS pos, id, ended_at FROM runs WHERE ${own} AND ended_at IS NOT NULL AND status NOT IN ('queued', 'running')
       AND ${OWN_TURNS} AND rowid > ? AND started_at >= ?
       AND NOT EXISTS (SELECT 1 FROM run_items WHERE run_id = runs.id AND created_at < ?)
       AND (ended_at > ? OR (ended_at = ? AND rowid >= ?)) ORDER BY ended_at, rowid LIMIT ?`,
    [id, ctx.self, ctx.start.runs, ctx.start.at, ctx.start.at, ended, ended, rowid, RUNS_A_READ]);
  const runs = new RunRepo(ctx.db);
  const items = new RunItemRepo(ctx.db);
  const entries: Entry[] = [];
  let end = [...after];
  let scanned: RangeScope | undefined;
  const finish = (more: boolean): Read => ({ entries, end, more, ...(!entries.length && scanned ? { skippedScope: scanned } : {}) });
  for (const row of rows) {
    if (entries.length >= limit) return finish(true);
    const run = runs.get(row.id)!;
    const prefix = [Number(row.ended_at), Number(row.pos)];
    const resumed = prefix[0] === ended && prefix[1] === rowid;
    const done = resumed ? seq : 0;
    const fresh = items.list(run.id).filter((item) => item.seq > done);
    // The inclusive SQL cursor re-reads one turn. It can be empty, or fully consumed from the last read.
    if (!fresh.length && resumed) continue;
    const at = [...prefix, fresh.at(-1)?.seq ?? 0];
    const scope = ctx.scopeOf(ctx.db, run);
    if (!scope) return entries.length ? finish(true) : { entries, end: at, more: true, boundary: true };
    if (scanned && scope !== scanned) return finish(true);
    scanned = scope;
    const by = kind === 'agent' ? ctx.nameOf(run.agentId) : partLabel(ctx, run);
    const seqOf = new Map(fresh.map((item) => [item.id, item.seq]));
    for (const line of runLines(run, fresh, aboutOf(run))) {
      entries.push({ line, at: [...prefix, seqOf.get(line.last)!], scope, by, ...(run.taskId ? { taskId: run.taskId } : {}) });
    }
    end = at;
  }
  return finish(rows.length === RUNS_A_READ);
}

/** The last lines of this piece, restricted to its own span and scope. Missing endpoints yield no context. */
export function tailOf(ctx: StreamContext, range: Pick<Range, 'stream' | 'fromItem' | 'toItem' | 'scope'>, lines = 4): string[] {
  const parsed = parseStream(range.stream)!;
  let found: Line[] = [];
  if (parsed.kind === 'chat') {
    const messages = new MessageRepo(ctx.db);
    const first = messages.get(range.fromItem);
    const last = messages.get(range.toItem);
    if (first?.conversationId === parsed.id && last?.conversationId === parsed.id) {
      const rows = ctx.db.all<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = ? AND seq BETWEEN ? AND ?
        AND rowid > ? AND created_at >= ? AND kind IN ('text', 'answer') ORDER BY seq DESC LIMIT ?`,
        [parsed.id, first.seq, last.seq, ctx.start.messages, ctx.start.at, lines]);
      const inScope = rows.reverse().map((row) => messages.get(row.id))
        .filter((message): message is NonNullable<typeof message> => Boolean(message && ctx.scopeOf(ctx.db, message) === range.scope));
      found = chatLines(inScope);
    }
  } else {
    const items = new RunItemRepo(ctx.db);
    const first = items.get(range.fromItem);
    const last = items.get(range.toItem);
    const run = last && new RunRepo(ctx.db).get(last.runId);
    if (first && last && run && ctx.scopeOf(ctx.db, run) === range.scope) {
      const from = first.runId === last.runId ? first.seq : 0;
      const slice = items.list(run.id).filter((item) => item.seq >= from && item.seq <= last.seq);
      found = runLines(run, slice, '');
    }
  }
  return found.slice(-lines).map((line) => cut(line.text, 220));
}

/** Structural context only: metadata titles, display names and roles have no independent provenance here. */
export function headerOf(db: Db, stream: string): string {
  const parsed = parseStream(stream)!;
  if (parsed.kind === 'agent') return 'an agent work log';
  if (parsed.kind === 'part') return 'a split-part work log';
  return db.get('SELECT 1 FROM tasks WHERE id = ?', [parsed.id]) ? 'a task thread' : 'a chat';
}
