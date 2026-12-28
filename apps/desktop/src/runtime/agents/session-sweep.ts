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
// The engine checks again at the file itself (Engine.deleteSession with StaleSession: its last write, its folder) and drops the
// mark once it is gone. While another company folder here may be a raw copy of this one, nothing goes: the copy holds the same
// marks and may be bound to a session this company let go (accounts/company-copies.ts).
// It runs when a turn ended, at most once in EVERY_MS – no timer, nothing at the start. Codex deletes through its app-server, so
// an account's threads go after a Codex turn of it, when the server is up anyway; the sweep never starts one. Codex reads all
// rollouts of the login for each delete (1.3–3.2 s among 1,000 on 23.12.2026), so a Codex sweep ends after SWEEP_MS and takes the
// due ones in random order: those Codex refuses (a fork still reads them) then block no others for good, however many they are
// and however often the app starts, and one whose fork has gone gets its turn among any number of new ones.
// Claude walks all the due marks with a few file operations in flight at once: on a busy PC 20 seconds may not get through
// even an hour’s new marks. Neither engine waits on the other.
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
/** A Codex sweep starts no further delete after this time. */
export const SWEEP_MS = 20 * 1000;

const CLAUDE_WORKERS = 8;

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
  /** The order of a sweep (Math.random; tests pass their own). */
  random?: () => number;
}

interface Row { account_id: string; session_ref: string; transcript_bytes: number | null }

export class SessionSweep {
  private readonly d: SessionSweepDeps;
  private readonly last = new Map<string, number>(); // 'claude' or 'codex:<account>' → when it was swept
  private readonly unanswered = new Map<string, string>(); // Codex account → last thread whose request got no answer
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

  private ended(run: Pick<Run, 'endedAt' | 'status' | 'engine' | 'accountId'>): void {
    if (run.endedAt === undefined || run.status === 'running' || run.status === 'queued') return;
    this.due('claude');
    const account = run.accountId;
    if (run.engine === 'codex' && account) this.due('codex', account);
  }

  private due(engine: 'claude' | 'codex', account?: string): void {
    const key = account ? `${engine}:${account}` : engine;
    const now = this.d.clock.now();
    const last = this.last.get(key);
    if (last !== undefined && now - last < EVERY_MS) return;
    this.last.set(key, now);
    this.work[engine] = this.work[engine].then(() => this.sweep(engine, account)).catch((error) => this.d.log?.warn('old engine sessions not cleaned', { error: String(error) }));
  }

  /** The marked sessions of `engine` (of one account) that may go now, the oldest first. */
  stale(engine: EngineId, account?: string): { rows: Row[]; before: number } {
    const running = this.d.db.get<{ at: number | null }>("SELECT min(started_at) AS at FROM runs WHERE status = 'running'")?.at;
    const now = this.d.clock.now();
    const before = Math.min(now - KEEP_MS, running ?? Infinity);
    const held = running != null && running < now - 2 * KEEP_MS ? running : undefined;
    if (held !== undefined && held !== this.heldSince) this.d.log?.warn('running turn holds old engine sessions', { since: held });
    this.heldSince = held;
    const rows = this.d.db.all<Row>(
      'SELECT account_id, session_ref, transcript_bytes FROM managed_paths WHERE engine = ? AND device_id = ? AND updated_at < ?'
        + (account ? ' AND account_id = ?' : '') + ' ORDER BY updated_at',
      [engine, this.d.device(), before, ...(account ? [account] : [])]);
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

  async sweep(engineId: EngineId, only?: string): Promise<{ deleted: number; failed: number }> {
    const done = { deleted: 0, failed: 0 };
    const engine = this.d.engine(engineId);
    if (this.stopped || !engine?.deleteSession) return done;
    const { rows, before } = this.stale(engineId, only);
    if (!rows.length) return done;
    const copy = this.d.copy();
    if (copy && copy !== this.told) this.d.log?.warn('old engine sessions stay', { reason: copy });
    this.told = copy ?? this.told;
    if (copy) return done;
    const accounts = new Map(this.d.accounts().map((account) => [account.id, account]));
    const folders = this.d.folders();
    const worktrees = Object.freeze(this.d.worktrees?.() ?? []);
    const remove = engine.deleteSession.bind(engine);
    let bytes = 0;
    let why: unknown;
    const began = this.d.clock.now();
    const isClaude = engineId === 'claude';
    const rollouts = isClaude ? undefined : { directories: new Map<string, string[]>(), remaining: 16_384 };
    const random = this.d.random ?? Math.random;
    const previous = engineId === 'codex' && only ? this.unanswered.get(only) : undefined;
    if (previous && only) this.unanswered.delete(only);
    let next = 0;
    const worker = async () => {
      while (!this.stopped && (isClaude || this.d.clock.now() - began < SWEEP_MS)) {
        if (next >= rows.length) break;
        // Deal just the prefix we reach, in place. A single slow reply can use the whole sweep.
        if (!isClaude && next + 1 < rows.length) {
          let pick = next + Math.floor(random() * (rows.length - next));
          // Give another thread first chance after a timeout, without excluding the slow one.
          if (next === 0 && rows[pick]!.session_ref === previous) pick = (pick + 1) % rows.length;
          [rows[next], rows[pick]] = [rows[pick]!, rows[next]!];
        }
        const row = rows[next++]!;
        const account = accounts.get(row.account_id);
        if (!account) continue;
        // A plan can move while Codex cleans its background commands. Check ownership again before deletion.
        const home = account.home;
        const free = () => !this.stopped && this.free(engineId, row, before) && (isClaude
          || this.d.accounts().some((a) => a.id === row.account_id && a.provider === engineId && a.home === home));
        const stale: StaleSession = { before, folders, worktrees, rollouts, free };
        try {
          if (await remove(account, row.session_ref, stale) !== 'deleted') continue;
          done.deleted++;
          bytes += row.transcript_bytes ?? 0;
        } catch (error) {
          done.failed++;
          why ??= error;
          if (engineId === 'codex' && !(error as { answered?: boolean }).answered) {
            if (only) this.unanswered.set(only, row.session_ref);
            break; // no more requests to an unresponsive server this sweep
          }
        }
      }
    };
    await Promise.all(Array.from({ length: isClaude ? Math.min(rows.length, CLAUDE_WORKERS) : 1 }, worker));
    if (done.deleted) this.d.log?.info('old engine sessions deleted', { engine: engineId, count: done.deleted, mb: Math.round(bytes / 1048576) });
    if (done.failed) this.d.log?.warn('old engine sessions not deleted', { engine: engineId, count: done.failed, error: String(why) });
    return done;
  }
}
