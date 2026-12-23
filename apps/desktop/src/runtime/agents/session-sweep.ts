// Deletes the native engine sessions (Claude Code transcripts, Codex threads) that nothing resumes any more: a part's session
// once the part ended, one the agent's next session replaced. Without it they stay on the disk for good (23.12.2026: 1.5–1.9 GB
// a day on one PC; an earlier sweep went on 14.12.2026).
// What may go comes from the marks alone (managed_paths, engines/managed-path.ts): a row there is a session this company's
// runtime opened itself, on this PC. A login's home is shared by the companies of this PC, so a file without a mark here is
// somebody else's and is neither looked at nor counted. Of the marked ones stay:
// - a session a binding names (engine_sessions), whatever its age;
// - one written in the last KEEP_MS, or since the oldest turn that still runs began (a running run's row names neither its
//   account nor its session, so every running turn counts);
// - the parent session of a split group that is not over: its 'fork' parts may start from it much later (splits/fork.ts);
// - any of an account that is not ours to clean: a detected login, a home outside this app's, another device's.
// The engine checks again at the file itself (Engine.deleteSession with StaleSession) and drops the mark once it is gone.
// It runs when a turn ended, at most once in EVERY_MS – no timer, nothing at the start. Codex deletes through its app-server, so
// an account's threads go after a Codex turn of it, when the server is up anyway; the sweep never starts one.
// Owns: which sessions go and when. Never: deletes a file itself, reads a transcript, starts a process for it.

import type { Clock, Logger, RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Engine, StaleSession } from '../engines/types.ts';
import type { Account, EngineId } from '../../shared/model/providers.ts';
import type { Run } from '../../shared/model/runs.ts';

/** How long a session nobody is bound to stays after its last write. */
export const KEEP_MS = 24 * 60 * 60 * 1000;
/** At most one sweep of an engine's sessions in this time. */
export const EVERY_MS = 60 * 60 * 1000;

export interface SessionSweepDeps {
  db: Db;
  clock: Clock;
  bus?: RuntimeServices['bus'];
  log?: Logger;
  /** This PC's device id, as the marks hold it. */
  device: () => string;
  /** The accounts whose home is this app's own on this PC (privacy/native-history.ts ownHome). */
  accounts: () => Account[];
  engine: (id: EngineId) => Engine | undefined;
  /** The folders this company's turns run in: its workspace and its agents' home projects. */
  folders: () => string[];
}

interface Row { account_id: string; session_ref: string; transcript_bytes: number | null }

export class SessionSweep {
  private readonly d: SessionSweepDeps;
  private readonly last = new Map<string, number>(); // 'claude' or 'codex:<account>' → when it was swept
  private off: (() => void) | undefined;
  private stopped = false;
  private work: Promise<unknown> = Promise.resolve();

  constructor(deps: SessionSweepDeps) {
    this.d = deps;
  }

  start(): void {
    this.off ??= this.d.bus?.on('run.upserted', (run) => this.ended(run));
  }

  stop(): void {
    this.stopped = true;
    this.off?.();
    this.off = undefined;
  }

  /** The sweeps under way (tests, the real run). */
  settled(): Promise<unknown> { return this.work; }

  private ended(run: Pick<Run, 'endedAt' | 'status' | 'engine' | 'accountId'>): void {
    if (run.endedAt === undefined || run.status === 'running' || run.status === 'queued') return;
    this.due('claude', () => this.sweep('claude'));
    const account = run.accountId;
    if (run.engine === 'codex' && account) this.due(`codex:${account}`, () => this.sweep('codex', account));
  }

  private due(key: string, sweep: () => Promise<unknown>): void {
    const now = this.d.clock.now();
    const last = this.last.get(key);
    if (last !== undefined && now - last < EVERY_MS) return;
    this.last.set(key, now);
    this.work = this.work.then(sweep).catch((error) => this.d.log?.warn('old engine sessions not cleaned', { error: String(error) }));
  }

  /** The marked sessions of `engine` (of one account) that may go now, the oldest first. */
  stale(engine: EngineId, account?: string): { rows: Row[]; before: number } {
    const running = this.d.db.get<{ at: number | null }>("SELECT min(started_at) AS at FROM runs WHERE status = 'running'")?.at;
    const before = Math.min(this.d.clock.now() - KEEP_MS, running ?? Infinity);
    const rows = this.d.db.all<Row>(
      'SELECT account_id, session_ref, transcript_bytes FROM managed_paths WHERE engine = ? AND device_id = ? AND updated_at < ? ORDER BY updated_at', [engine, this.d.device(), before]);
    const own = new Set(this.d.accounts().filter((entry) => entry.provider === engine).map((entry) => entry.id));
    return { before, rows: rows.filter((row) => own.has(row.account_id) && (!account || row.account_id === account) && this.free(engine, row, before)) };
  }

  /** Its mark is still as old, no thread is bound to it, and no open split group forks from it. */
  private free(engine: EngineId, { account_id, session_ref }: Row, before: number): boolean {
    const has = (sql: string, args: (string | number)[]) => this.d.db.get(`SELECT 1 AS yes FROM ${sql} LIMIT 1`, args) !== undefined;
    return has('managed_paths WHERE engine = ? AND account_id = ? AND session_ref = ? AND updated_at < ?', [engine, account_id, session_ref, before])
      && !has('engine_sessions WHERE session_ref = ?', [session_ref])
      && !has('split_groups WHERE ended_at IS NULL AND instr(parent_session, ?) > 0', [session_ref]);
  }

  async sweep(engineId: EngineId, only?: string): Promise<{ deleted: number; failed: number }> {
    const done = { deleted: 0, failed: 0 };
    const engine = this.d.engine(engineId);
    if (this.stopped || !engine?.deleteSession) return done;
    const { rows, before } = this.stale(engineId, only);
    if (!rows.length) return done;
    const accounts = new Map(this.d.accounts().map((account) => [account.id, account]));
    const folders = this.d.folders();
    let bytes = 0;
    let why: unknown;
    for (const row of rows) {
      if (this.stopped) break;
      const account = accounts.get(row.account_id);
      if (!account) continue;
      const stale: StaleSession = { before, folders, free: () => !this.stopped && this.free(engineId, row, before) };
      try {
        if (await engine.deleteSession(account, row.session_ref, stale) !== 'deleted') continue;
        done.deleted++;
        bytes += row.transcript_bytes ?? 0;
      } catch (error) {
        done.failed++;
        why ??= error;
        if (engineId === 'codex') break; // its server does not answer: the next sweep tries again
      }
    }
    if (done.deleted) this.d.log?.info('old engine sessions deleted', { engine: engineId, count: done.deleted, mb: Math.round(bytes / 1048576) });
    if (done.failed) this.d.log?.warn('old engine sessions not deleted', { engine: engineId, count: done.failed, error: String(why) });
    return done;
  }
}
