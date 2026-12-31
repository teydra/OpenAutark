// Deletes the native engine sessions (Claude Code transcripts, Codex threads) that nothing resumes any more: a part's session
// once the part ended, one the agent's next session replaced. Without it they stay on the disk for good (23.12.2026: 1.5–1.9 GB
// a day on one PC; an earlier sweep went on 14.12.2026).
// What may go comes from the marks alone (managed_paths, engines/managed-path.ts): a row there is a session this company's
// runtime opened itself, on this PC. A login's home is shared by the companies of this PC, so a file without a mark here is
// somebody else's and is neither looked at nor counted. Of the marked ones stay:
// - a session a binding names (engine_sessions), whatever its age;
// - one written in the last KEEP_MS (Codex: CODEX_KEEP_MS), or since the oldest turn that still runs began (a running run's
//   row names neither its account nor its session, so every running turn counts);
// - the parent session of a split group that is not over: its 'fork' parts may start from it much later (splits/fork.ts);
// - any of an account that is not ours to clean: a detected login, a home outside this app's, another device's.
// The engine checks again at the file itself (Engine.deleteSession with StaleSession: its last write, its folder) and drops the
// mark once it is gone. While another company folder here may be a raw copy of this one, nothing goes: the copy holds the same
// marks and may be bound to a session this company let go (accounts/company-copies.ts).
// It runs when a turn ended, at most once in EVERY_MS – no timer, nothing at the start.
// Claude Code's sessions are files and nothing else. Codex keeps records of a thread beside its file, and only its app-server
// clears them; the sweep never starts one. So first the files of all the due ones go, in every login of this app and with no
// server (Engine.staleFiles, 31.12.2026: a login without turns had kept 1.9 GB). Then a server that runs clears its records, until
// SWEEP_MS is over; the marks of the others wait for a later sweep. Codex reads all files of the login for each of these, so few
// files make it fast: 7.7 s for one thread among 1,500 files, 0.1 s among 20. Random order, so that one that gets no answer
// blocks no others for good. Neither engine waits on the other.
// Owns: which sessions go and when. Never: deletes a file itself, reads a transcript, starts a process for it.

import type { Clock, Logger, RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Engine, StaleSession } from '../engines/types.ts';
import type { Account, EngineId } from '../../shared/model/providers.ts';
import type { Run } from '../../shared/model/runs.ts';

/** How long a session nobody is bound to stays after its last write. */
export const KEEP_MS = 24 * 60 * 60 * 1000;
/** The same for Codex: finished parts leave over a thousand a day on a busy PC, and each file there slows every thread/delete. */
export const CODEX_KEEP_MS = 60 * 60 * 1000;
/** At most one sweep of an engine's sessions in this time. */
export const EVERY_MS = 60 * 60 * 1000;
/** Codex is asked to clear no further thread after this time. */
export const SWEEP_MS = 60 * 1000;

const WORKERS = 8;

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
  /** Why another company folder here may be a copy of this one (accounts/company-copies.ts); undefined: none is. */
  copy: () => string | undefined;
  /** The folders this company's turns run in: its workspace and its agents' home projects. */
  folders: () => string[];
  /** Exact recorded folders of parts (including closed worktrees). */
  worktrees?: () => string[];
  /** Where this app's logins of an engine lie on this PC, each in its own folder. */
  stores: (engine: EngineId) => string[];
  /** The order Codex is asked in (Math.random; tests pass their own). */
  random?: () => number;
}

interface Row { account_id: string; session_ref: string; transcript_bytes: number | null }

export class SessionSweep {
  private readonly d: SessionSweepDeps;
  private readonly last = new Map<EngineId, number>(); // when it was swept
  private off: (() => void) | undefined;
  private stopped = false;
  private told: string | undefined; // the copy the log named last
  private heldSince: number | undefined;
  private readonly work = { claude: Promise.resolve<unknown>(undefined), codex: Promise.resolve<unknown>(undefined) };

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
  settled(): Promise<unknown> { return Promise.all(Object.values(this.work)); }

  private ended(run: Pick<Run, 'endedAt' | 'status'>): void {
    if (run.endedAt === undefined || run.status === 'running' || run.status === 'queued') return;
    this.due('claude');
    this.due('codex');
  }

  private due(engine: 'claude' | 'codex'): void {
    const now = this.d.clock.now();
    const last = this.last.get(engine);
    if (last !== undefined && now - last < EVERY_MS) return;
    this.last.set(engine, now);
    this.work[engine] = this.work[engine].then(() => this.sweep(engine)).catch((error) => this.d.log?.warn('old engine sessions not cleaned', { engine, error: String(error) }));
  }

  /** The marked sessions of `engine` that may go now, the oldest first. */
  stale(engine: EngineId): { rows: Row[]; before: number } {
    const running = this.d.db.get<{ at: number | null }>("SELECT min(started_at) AS at FROM runs WHERE status = 'running'")?.at;
    const now = this.d.clock.now();
    const before = Math.min(now - (engine === 'codex' ? CODEX_KEEP_MS : KEEP_MS), running ?? Infinity);
    const held = running != null && running < now - 2 * KEEP_MS ? running : undefined;
    if (held !== undefined && held !== this.heldSince) this.d.log?.warn('running turn holds old engine sessions', { since: held });
    this.heldSince = held;
    const rows = this.d.db.all<Row>(
      'SELECT account_id, session_ref, transcript_bytes FROM managed_paths WHERE engine = ? AND device_id = ? AND updated_at < ? ORDER BY updated_at',
      [engine, this.d.device(), before]);
    if (!rows.length) return { before, rows };
    // Read the two lists once for the pick. The engine asks again at the file: both can change during the sweep.
    const bound = new Set(this.d.db.all<{ session_ref: string }>('SELECT session_ref FROM engine_sessions').map((r) => r.session_ref));
    const parents = this.d.db.all<{ parent_session: string }>('SELECT parent_session FROM split_groups WHERE ended_at IS NULL AND parent_session IS NOT NULL');
    const own = new Set(this.d.accounts().filter((entry) => entry.provider === engine).map((entry) => entry.id));
    return { before, rows: rows.filter((row) => own.has(row.account_id)
      && !bound.has(row.session_ref) && !parents.some((p) => p.parent_session.includes(row.session_ref))) };
  }

  /** Its mark is still as old, no thread is bound to it, and no open split group forks from it. */
  private free(engine: EngineId, { account_id, session_ref }: Row, before: number): boolean {
    return this.d.db.get(`SELECT 1 FROM managed_paths
      WHERE engine = ? AND account_id = ? AND session_ref = ? AND device_id = ? AND updated_at < ?
      AND NOT EXISTS (SELECT 1 FROM engine_sessions WHERE session_ref = ?)
      AND NOT EXISTS (SELECT 1 FROM split_groups WHERE ended_at IS NULL AND instr(parent_session, ?) > 0)`,
    [engine, account_id, session_ref, this.d.device(), before, session_ref, session_ref]) !== undefined;
  }

  async sweep(engineId: EngineId): Promise<{ deleted: number; failed: number }> {
    const done = { deleted: 0, failed: 0 };
    const engine = this.d.engine(engineId);
    if (this.stopped || !engine?.deleteSession) return done;
    const { rows, before } = this.stale(engineId);
    if (!rows.length) return done;
    const copy = this.d.copy();
    if (copy && copy !== this.told) this.d.log?.warn('old engine sessions stay', { reason: copy });
    this.told = copy ?? this.told;
    if (copy) return done;
    const accounts = new Map(this.d.accounts().map((account) => [account.id, account]));
    const folders = this.d.folders();
    const worktrees = Object.freeze(this.d.worktrees?.() ?? []);
    const remove = engine.deleteSession.bind(engine);
    const drop = engine.staleFiles ? await engine.staleFiles(this.d.stores(engineId)) : undefined;
    let bytes = 0;
    let why: unknown;
    const staleOf = (row: Row): StaleSession => {
      const home = accounts.get(row.account_id)!.home;
      // A plan can move to another login during a sweep. Check whose it is again before Codex clears its records.
      return { before, folders, worktrees, free: () => !this.stopped && this.free(engineId, row, before) && (!drop
        || this.d.accounts().some((a) => a.id === row.account_id && a.provider === engineId && a.home === home)) };
    };
    const count = (size: number) => { done.deleted++; bytes += size; };
    /** Takes each of `list` in turn, `workers` at once; one that fails is counted and the others go on. */
    const each = async (list: Row[], workers: number, step: (row: Row) => Promise<void>, until = Infinity) => {
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(workers, list.length) }, async () => {
        while (!this.stopped && next < list.length && this.d.clock.now() < until) {
          const row = list[next++]!;
          try { await step(row); } catch (error) { done.failed++; why ??= error; }
        }
      }));
    };
    if (!drop) {
      await each(rows, WORKERS, async (row) => {
        if (await remove(accounts.get(row.account_id)!, row.session_ref, staleOf(row)) === 'deleted') count(row.transcript_bytes ?? 0);
      });
    } else {
      const gone: Row[] = [];
      await each(rows, WORKERS, async (row) => {
        const size = await drop(row.session_ref, staleOf(row));
        if (size) count(size);
        if (size !== undefined) gone.push(row);
      });
      const random = this.d.random ?? Math.random;
      const order = gone.map((row) => ({ row, at: random() })).sort((a, b) => a.at - b.at).map(({ row }) => row);
      const silent = new Set<string>(); // accounts whose server did not answer: no more requests this sweep
      await each(order, 1, async (row) => {
        if (silent.has(row.account_id)) return;
        try { await remove(accounts.get(row.account_id)!, row.session_ref, staleOf(row)); } catch (error) {
          if (!(error as { answered?: boolean }).answered) silent.add(row.account_id);
          throw error;
        }
      }, this.d.clock.now() + SWEEP_MS);
    }
    if (done.deleted) this.d.log?.info('old engine sessions deleted', { engine: engineId, count: done.deleted, mb: Math.round(bytes / 1048576) });
    if (done.failed) this.d.log?.warn('old engine sessions not deleted', { engine: engineId, count: done.failed, error: String(why) });
    return done;
  }
}
