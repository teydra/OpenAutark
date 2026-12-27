// What the split service's parts share (B-057): its dependencies, the status sets of the lifecycle, the clock, an
// agent's name for texts and the 'split.upserted' emit. The lifecycle of a group: 'pending' (created by the parent's
// agents.split call) → 'running' (the parent's turn ended) → 'settled' (every split terminal; the parent was woken once)
// → 'gathered' (a parent turn with the results ended 'done'); or 'stopped' (the person stopped it, or the turn that split).
// A split: 'pending' (its group waits, or the parts it builds on run) → 'queued' (ready, waiting for a lane) →
// 'running' (on its lane) → 'done' | 'failed' | 'stopped' | 'skipped' (a part it builds on did not end done).
// Owns: those sets, the dependencies' shape, the emit, the session release call, the open waits of turns that split
// with `wait` (wait.ts), the parts' background commands (commands.ts) and which results a turn has read or was shown. Never: a lifecycle step itself (runner.ts, gather.ts).

import type { Bus } from '../bus.ts';
import type { Clock, Dispatcher, Logger, OrgService, RunJournal, RuntimeServices, WakeQueue } from '../contracts.ts';
import '../contracts/splits.ts'; // the dispatcher's lane members, RunJournal.listBySplit
import type { Db } from '../db/database.ts';
import { SPLIT_TERMINAL, splitThread, type Split, type SplitGroup, type SplitGroupStatus, type SplitStatus } from '../../shared/model/splits.ts';
import type { SplitRepo } from '../store/splits.ts';
import { releaseSessions, type ReleasedSession } from './release.ts';
import { SplitWaits } from './wait.ts';
import { awaited } from './stays.ts';
import { PartCommands } from './commands.ts';
import type { canIsolate, finishSplitWorktree, mergeSplit, openSplitWorktree, sweepSplitWorktrees } from '../git/split-worktree.ts';
import type { roomyDisk } from '../git/worktree.ts';
import { groupViews } from './views.ts';

/** What the split service works with (compose/splits.ts). The dispatcher and the whole record are late-bound. */
export interface SplitServiceDeps {
  db: Db;
  bus: Bus;
  clock: Clock;
  log: Logger;
  /** split_groups / splits rows. */
  repo: SplitRepo;
  /** The run journal (split runs: listBySplit; the parent's run). */
  runs: RunJournal;
  /** The parent's fan-in wake. */
  wakes: WakeQueue;
  org: OrgService;
  /** Late-bound: the dispatcher's lanes (startSplit, stopSplit, splitLanes). */
  dispatcher: () => Dispatcher;
  /** Late-bound: the services record for helpers that take it (worktrees, budget, chats, catalog). */
  services: () => RuntimeServices;
  /** `worktree: true` parts (git/split-worktree.ts – git runs processes, so it is injected); `sweep`: the boot recovery's close of ended parts' folders;
   *  `roomy`: the disk of a folder has room for worktrees beyond WORKTREE_LIMITS (absent: it has not). */
  worktrees: { canIsolate: typeof canIsolate; open: typeof openSplitWorktree; finish: typeof finishSplitWorktree; merge: typeof mergeSplit; sweep?: typeof sweepSplitWorktrees; roomy?: typeof roomyDisk };
  /** Tests only: a smaller bound than PARTS_AT_ONCE (shared/model/splits.ts), so a queued part needs no 101 parts. */
  partsAtOnce?: number;
}

/** Groups with work in flight. */
export const BUSY_GROUPS: readonly SplitGroupStatus[] = ['pending', 'running'];
/** Groups not yet gathered or stopped (splits.list `active`). */
export const OPEN_GROUPS: readonly SplitGroupStatus[] = ['pending', 'running', 'settled'];
/** Splits that have not ended. */
export const LIVE_SPLITS: readonly SplitStatus[] = ['pending', 'queued', 'running'];

export const isTerminal = (status: SplitStatus): boolean => SPLIT_TERMINAL.includes(status);

export class SplitCore {
  readonly deps: SplitServiceDeps;
  readonly repo: SplitRepo;
  /** Decision 10: the turns that wait for their parts inside their own turn (service.waitFor). */
  readonly waits: SplitWaits;
  /** The ended parts each running turn read inside itself (a waited call, agents.split_results, a result told at its next step): gathered when it ends done. */
  readonly read = new Map<string, string[]>();
  /** Ended parts a turn has in its input ("Split results") and that are not gathered yet: a running turn is not told them again. */
  readonly shown = new Set<string>();
  /** Parts at work that their origin called back (agents.split_tell {end}), and whether with "wake". */
  readonly calledBack = new Map<string, boolean>();
  /** Parts that stay whose turn is being cut, why, and whether its work goes on `later` (a pause, all work stopped) or not (a person's Stop), until that turn's end is here (stop.ts metBy). After a restart in between a paused turn runs again anyway, and the person's Stop stands in the stay (stays.ts stopped). */
  readonly cuts = new Map<string, { why: string; later: boolean }>();
  /** 2.1.177: the background commands parts started, until their end was read. */
  readonly commands: PartCommands;

  constructor(deps: SplitServiceDeps) {
    this.deps = deps;
    this.repo = deps.repo;
    this.waits = new SplitWaits((splitId) => this.repo.getSplit(splitId), (split) => awaited(deps.db, split));
    this.commands = new PartCommands(deps, (runId, splitIds) => this.noteRead(runId, splitIds));
  }

  now(): number { return this.deps.clock.now(); }

  /** Run `runId` was shown these ended parts (see `read`); what it returns takes that back, for a run that goes on without the session that read it. */
  noteRead(runId: string, splitIds: readonly string[]): () => void {
    this.read.set(runId, [...(this.read.get(runId) ?? []), ...splitIds]);
    return () => {
      const left = this.read.get(runId);
      for (const id of splitIds) { const at = left?.lastIndexOf(id) ?? -1; if (at >= 0) left!.splice(at, 1); } // one reading of each: another one stands
    };
  }

  /** The agent's name for texts ('This agent' when it is unknown). */
  agentName(agentId: string): string {
    try { return this.deps.org.get(agentId)?.name ?? 'This agent'; } catch { return 'This agent'; }
  }

  /** 'split.upserted' for each of these groups (their full views), once what changed them is kept; never throws. */
  emit(groupIds: Iterable<string>): void {
    const ids = [...new Set(groupIds)];
    if (ids.length) this.deps.db.afterCommit(() => this.announce(ids));
  }

  private announce(ids: string[]): void {
    try {
      const groups = ids.map((id) => this.repo.getGroup(id)).filter((group): group is SplitGroup => group !== undefined);
      for (const view of groupViews(this.deps, groups)) this.deps.bus.emit('split.upserted', view);
    } catch (error) {
      this.deps.log.warn('split update not announced', { groups: ids.length, error: String(error) });
    }
  }

  /** The native sessions of these splits go (release.ts – a part that ended for good, a gathered or stopped group's) and leave their engine's memory; never throws. */
  release(splits: ReadonlyArray<Pick<Split, 'id' | 'agentId'>>): void {
    try { releaseSessions(this.deps.db, splits, (session) => this.unload(session)); } catch (error) { this.deps.log.warn('split sessions not released', { splits: splits.length, error: String(error) }); }
  }

  /** A part that stays came to rest: its session leaves a shared engine process, its row stays, so the next turn goes on in it. */
  rest(split: Pick<Split, 'id' | 'agentId'>): void {
    try {
      const rows = this.deps.db.all<{ engine: string; account: string | null; ref: string }>(
        'SELECT engine, account_id AS account, session_ref AS ref FROM engine_sessions WHERE agent_id = ? AND conversation_id = ?', [split.agentId, splitThread(split.id)]);
      for (const { engine, account, ref } of rows) this.unload({ engine, ...(account ? { accountId: account } : {}), ref } as ReleasedSession);
    } catch (error) { this.deps.log.warn('split session not unloaded', { splitId: split.id, error: String(error) }); }
  }

  /** A released session leaves a shared engine process (Engine.unload – a Codex app-server's loaded thread); in the background. */
  private unload(session: ReleasedSession): void {
    const s = this.services();
    if (!s || !session.accountId) return;
    const lost = (error: unknown) => this.deps.log.warn('split session not unloaded', { engine: session.engine, error: String(error) });
    try {
      const engine = s.engines.get(session.engine);
      const account = s.accounts.get(session.accountId);
      if (engine?.unload && account) engine.unload(account, session.ref).catch(lost);
    } catch (error) { lost(error); }
  }

  /** The services record, or undefined while it is not wired (fakes). */
  services(): RuntimeServices | undefined {
    try { return this.deps.services(); } catch { return undefined; }
  }
}
