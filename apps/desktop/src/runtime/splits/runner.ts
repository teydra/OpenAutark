// Running split groups (B-057 S3/S7/S11/S12/S13/S16): a group starts when its parent's turn ends (startGroup – B-080: it
// records the session that turn ended with, fork.ts recordedParent; decision 10 of 17.11.2026: a group whose call waits
// for its parts starts at that call – FIXES-3 B1: on Claude Code it records the session that turn runs on as it stood
// before it, the dispatcher's activity naming its engine and model) – parts without `after` are queued, the others wait;
// ready parts start on their own dispatcher lanes at once (pump → dispatcher.startSplit; no global limit, at most
// PARTS_AT_ONCE per agent (shared/model/splits.ts, no setting since 20.12.2026) – B-080: a part beyond that waits with QUEUED_TEXT as its reason, one write, cleared
// when it starts; 'busy' or 'refused' leaves them queued until a lane frees – the dispatcher's onLaneFree calls pump
// again). A group whose task is paused gets no new part until it resumes (pumpOnce; service.watch pumps). A split is marked running (attempt counted) before
// startSplit, so a lane that ends at once still finds it running; an answer other than 'started' puts it back.
// A run's end (onRunEnd): done; put back without counting the attempt when it did not really run (reconcile.ts putBack)
// or when no account could run it (SplitRunEnd.wait – it waits for one, holds.ts: the dispatcher's gate starts no lane until one can);
// queued again as well when it compacted last and goes on from its handover (ended.ts – no attempt used), or when it
// waits for a background command it started (commands.ts – it starts when one ends, or at a note to it: goOn);
// queued again once for a retryable failure (SPLIT_LIMITS.attempts – after the ended attempt's lane is gone: turn-finish
// reports from inside it, its end pumps again); else failed or stopped – and its origin wakes for it at once (gather.ts
// returned, also while its siblings work). Then the group advances: ready parts are
// queued, parts building on one that did not end done are skipped (in cascade), an ended group settles (gather.ts).
// A part that ended for good (done, failed after its last attempt, stopped) releases its native session at once – its
// engine unloads it while the siblings still run (release.ts); the results are read from the run journal only. A part
// queued again keeps it (the retry resumes it); a skipped part never ran. An attempt after a restart's put-back gets
// reconcile.ts RESTART_NOTE in its input (restarted – noted at its start, read by service.inputFor; kept through a hold or
// put-back that did not really run, dropped once an attempt ran).
// Worktree parts (worktree: true): before their first start in this process their folder is opened – git checks
// first (canIsolate; a refusal fails that part with git's reason, create cannot wait for git) – and that folder is the
// turn's cwd; one beyond WORKTREE_LIMITS on a disk without room for more waits with WORKTREE_QUEUED_TEXT until one closes;
// when the part ends (any way) its work is committed on its branch (finish) before it counts as ended.
// A part that stays with a chat or task (stays.ts) is queued again, at rest, whenever its turn is over (stay-life.ts
// stayTurn). It takes no place among the parts at work and starts when there is something for it (pumpOnce: a line, a note,
// a command's word), before parts that only wait for a place; it ends as it says so, or with its place (leavePlaces). Each
// pump first frees the places of parts that ended without letting go (stay-life.ts freeEnded).
// Stops (stop) follow the rules of stop.ts; this file ends or cuts the single part.
// Owns: those transitions, the in-process worktree folders and the per-agent cap. Never: runs a turn or changes results.

import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SPLIT_LIMITS, type Split, type SplitGroup, type SplitStatus } from '../../shared/model/splits.ts';
import { isPaused } from '../../shared/model/tasks.ts';
import type { Dispatcher } from '../contracts.ts';
import type { SplitRunEnd } from '../contracts/splits.ts';
import { LIVE_SPLITS, isTerminal, type SplitCore } from './core.ts';
import { COMMAND_WAIT } from './commands.ts';
import { NOTHING_BACK, turnsOf, waitsForCommand, wakesOrigin } from './ended.ts';
import { groupEnded, returned, settle } from './gather.ts';
import { MOVED_TEXT } from './handover.ts';
import { freeEnded, hush, letGo, placeOf, quiet, stayTurn, type StopHow, type StopQuery } from './stay-life.ts';
import { awaited, due, resting, stays } from './stays.ts';
import { PERSON_STOPPED, metBy, stopParts } from './stop.ts';
import { MOVED_AGAIN, MOVED_NOTE, PUT_BACK, RESTART_NOTE, mayPutBack, putBack, putBackByRestart } from './reconcile.ts';
import { SplitHolds, WAIT_TEXT } from './holds.ts';
import { recordedParent } from './fork.ts';
import { QUEUED_TEXT, WORKTREE_QUEUED_TEXT } from './results.ts';
import { PARTS_AT_ONCE } from '../../shared/model/splits.ts';
import { NO_ROOM, WORKTREE_LIMITS } from '../../shared/model/worktrees.ts';
import { PAID_FALLBACK_OFF } from '../accounts/paid-lock.ts';

const ENDED: Partial<Record<SplitStatus, string>> = { failed: 'failed', stopped: 'was stopped', skipped: 'was skipped' };

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class SplitRunner {
  private readonly core: SplitCore;
  private pumping = false;
  private again = false;
  /** Worktree parts whose folder is opening (still queued meanwhile) → their agent. */
  private readonly opening = new Map<string, string>();
  /** Worktree folders of parts opened in this process (their turns' cwd). */
  private readonly folders = new Map<string, string>();
  /** Worktree parts whose work is being committed (still running until that ends) → their agent and that step. */
  private readonly finishing = new Map<string, { agentId: string; done: Promise<void> }>();
  /** Parts whose current attempt runs after a restart put them back (their input says so – reconcile.ts RESTART_NOTE). */
  private readonly restarts = new Map<string, string>();

  /** Parts that waited for an account (holds.ts): queued; their next attempt says why it runs again. */
  readonly holds: SplitHolds;

  constructor(core: SplitCore) { this.core = core; this.holds = new SplitHolds((agentId) => this.dispatcher()?.accountsUsable?.(agentId) ?? true); }
  /** The worktree folder a part works in (opened in this process), else undefined. */
  folderOf(splitId: string): string | undefined { return this.folders.get(splitId); }
  /** A worktree step of this part is in flight (reconcile leaves it alone). */
  busy(splitId: string): boolean { return this.opening.has(splitId) || this.finishing.has(splitId); }
  /** Resolves when the work of this agent's parts being committed now is kept and those parts ended. */
  async committed(agentId: string): Promise<void> { await Promise.all([...this.finishing.values()].filter((step) => step.agentId === agentId).map((step) => step.done)); }
  /** The line of a part whose current attempt runs because a restart or a move put it back, else undefined. */
  restarted(splitId: string): string | undefined { return this.restarts.get(splitId); }
  private dispatcher(): Dispatcher | undefined { try { return this.core.deps.dispatcher(); } catch { return undefined; } }
  private readonly lost = (error: unknown): void => { this.core.deps.log.error('split worktree step failed', { error: message(error) }); }; // never unhandled

  // ---------------------------------------------------------------- group transitions (no emit: the caller emits)
  /** The parent's turn ended: a pending group runs. */
  startGroup(groupId: string): void {
    const group = this.core.repo.getGroup(groupId);
    if (!group || group.status !== 'pending') return;
    // B-080: what its 'fork' parts fork – the session the splitting turn ended with, whatever the parent's next turn does to it.
    let run;
    try { run = this.core.deps.runs.get(group.parentRunId); } catch { run = undefined; }
    let live;
    try { live = this.dispatcher()?.activity().find((item) => item.runId === group.parentRunId); } catch { live = undefined; }
    const parentSession = recordedParent(this.core.deps.db, run, group, live); // FIXES-3 B1: `live` – what a splitting turn that still runs is on
    this.core.repo.updateGroup(groupId, { status: 'running', startedAt: this.core.now(), ...(parentSession ? { parentSession } : {}) });
    this.advance(groupId);
  }

  /** A pending group that never starts: it and its splits are stopped with `reason`; how many splits. `quiet`: its origin's own turn was stopped. */
  stopPending(groupId: string, reason: string, quiet = false): number {
    const group = this.core.repo.getGroup(groupId);
    if (!group || group.status !== 'pending') return 0;
    let count = 0;
    const splits = this.core.repo.listSplits({ groupId });
    for (const split of splits) if (LIVE_SPLITS.includes(split.status)) { this.stopOne(split, reason); count++; }
    this.core.repo.updateGroup(groupId, { status: 'stopped', endedAt: this.core.now() });
    this.core.release(splits);
    if (!quiet) groupEnded(this.core, group, reason);
    return count;
  }

  /** Queues ready parts, skips those building on a part that did not end done (cascade), settles an ended group. */
  advance(groupId: string): boolean {
    const group = this.core.repo.getGroup(groupId);
    if (!group || group.status !== 'running') return false;
    const byIdx = new Map(this.core.repo.listSplits({ groupId }).map((split) => [split.idx, split]));
    const now = this.core.now();
    let moved = true;
    while (moved) {
      moved = false;
      for (const split of [...byIdx.values()]) {
        if (split.status !== 'pending') continue;
        const before = split.after.map((idx) => byIdx.get(idx)).filter((other): other is Split => other !== undefined);
        const blocker = before.find((other) => isTerminal(other.status) && other.status !== 'done');
        const patch = blocker
          ? { status: 'skipped' as const, endedAt: now, error: `Part #${blocker.idx}, which it builds on, ${ENDED[blocker.status] ?? blocker.status}.` }
          : before.every((other) => other.status === 'done' || !(isTerminal(other.status) || awaited(this.core.deps.db, other))) ? { status: 'queued' as const } : undefined;
        if (!patch) continue;
        const next = this.core.repo.updateSplit(split.id, patch);
        if (next) byIdx.set(next.idx, next);
        if (next?.status === 'skipped') returned(this.core, next.id);
        moved = true;
      }
    }
    return settle(this.core, groupId);
  }

  // ---------------------------------------------------------------- starting
  /** Starts ready parts while their agent has room and the dispatcher takes them (re-entrant calls run once more).
   *  Never inside an open transaction: a part started on rows that are then undone would run a second time. */
  pump(): void { this.core.deps.db.afterCommit(() => this.pumpNow()); }

  private pumpNow(): void {
    if (this.pumping) { this.again = true; return; }
    this.pumping = true;
    freeEnded(this.core);
    const changed = new Set<string>();
    try { do { this.again = false; this.pumpOnce(changed); } while (this.again); }
    catch (error) { this.core.deps.log.error('split pump failed', { error: message(error) }); }
    finally { this.pumping = false; }
    this.core.emit(changed);
  }

  private pumpOnce(changed: Set<string>): void {
    const dispatcher = this.dispatcher();
    if (!dispatcher?.startSplit) return; // no lanes (fakes, or not wired yet): parts wait
    const queued = this.core.repo.listSplits({ statuses: ['queued'] });
    if (!queued.length) return;
    const groups = new Map<string, SplitGroup | undefined>();
    const groupOf = (id: string) => (groups.has(id) ? groups.get(id) : groups.set(id, this.core.repo.getGroup(id)).get(id));
    const byAgent = new Map<string, Split[]>();
    for (const split of queued) (byAgent.get(split.agentId) ?? byAgent.set(split.agentId, []).get(split.agentId)!).push(split);
    const atOnce = this.core.deps.partsAtOnce ?? PARTS_AT_ONCE;
    const { db } = this.core.deps;
    const placed = new Map(stays(db).map((stay) => [stay.splitId, stay]));
    const called = (split: Split) => { const stay = placed.get(split.id); return stay !== undefined && due(db, stay); }; // somebody waits for its answer: before parts that only wait for room
    for (const [agentId, list] of byAgent) {
      const lanes = this.core.repo.listSplits({ agentId, statuses: ['running'] }).filter((split) => !this.finishing.has(split.id)).length;
      let running = lanes + [...this.opening.values()].filter((id) => id === agentId).length;
      let onLane = new Set<string>(); // a retry waits until its ended attempt's lane is gone (see the header)
      try { onLane = new Set((dispatcher.splitLanes?.(agentId) ?? []).map((lane) => lane.splitId)); } catch { /* no lane listing */ }
      for (const split of placed.size ? [...list.filter(called), ...list.filter((split) => !called(split))] : list) {
        if (this.busy(split.id) || onLane.has(split.id)) continue;
        const group = groupOf(split.groupId);
        const stay = placed.get(split.id);
        if (!group || group.status !== 'running' || this.paused(stay ? stay.taskId : group.taskId) || (stay?.rests ? quiet(this.core, stay) : this.core.commands.holds(split))) continue;
        if (running >= atOnce) { this.noteWaiting(split, changed); continue; }
        if (split.worktree && !this.folders.has(split.id)) {
          if (this.worktreesFull(group.cwd, groupOf)) { this.noteWaiting(split, changed, WORKTREE_QUEUED_TEXT); continue; }
          this.openFolder(split, group); running++; continue;
        }
        if (this.startOne(dispatcher, split) !== 'started') break; // busy or refused: this agent waits for a free lane
        running++;
        changed.add(split.groupId);
      }
    }
  }

  /** A part that waits for its background command, or rests, starts now: there is a word for it. */
  goOn(splitId: string): void {
    const split = this.core.repo.getSplit(splitId);
    if (!split || !resting(this.core.deps.db, split)) return;
    if (split.error === COMMAND_WAIT) {
      this.core.commands.goesOn(splitId);
      this.core.repo.updateSplit(splitId, { error: undefined });
    }
    this.pump();
  }

  /** A paused task (spend limit, brake, the person's Stop) gets no new part: its queued ones wait until it goes on. */
  private paused(taskId: string | undefined): boolean {
    const task = taskId ? this.core.services()?.tasks?.get(taskId) : undefined;
    return task !== undefined && isPaused(task);
  }

  /** B-080: a ready part beyond its agent's parts at once says why it waits (QUEUED_TEXT) – once; a reason already set stays. */
  private noteWaiting(split: Split, changed: Set<string>, why = QUEUED_TEXT): void {
    if (split.error) return;
    this.core.repo.updateSplit(split.id, { error: why });
    changed.add(split.groupId);
  }

  /** 2.1.40: beyond WORKTREE_LIMITS open worktrees the disk decides (git/worktree.ts checkCaps, roomyDisk) – without room there a
   *  worktree part waits for one of this process's folders to close (finishThenEnd / closeFolder pump again) instead of failing. */
  private worktreesFull(cwd: string | undefined, groupOf: (id: string) => SplitGroup | undefined): boolean {
    const open = [...this.opening.keys(), ...this.folders.keys()];
    if (open.length < WORKTREE_LIMITS.total) {
      const sameRepo = open.filter((id) => { const other = this.core.repo.getSplit(id); return other !== undefined && groupOf(other.groupId)?.cwd === cwd; });
      if (sameRepo.length < WORKTREE_LIMITS.perRepo) return false;
    }
    const dir = this.core.services()?.paths?.workspace ?? cwd;
    return !(dir !== undefined && this.core.deps.worktrees.roomy?.(dir));
  }

  private startOne(dispatcher: Dispatcher, split: Split): 'started' | 'busy' | 'refused' {
    const attempts = split.attempts + 1;
    if (putBackByRestart(split.error)) this.restarts.set(split.id, split.error === MOVED_AGAIN ? MOVED_NOTE : RESTART_NOTE); // read by inputFor while the lane builds the turn; kept until an attempt really ran (onRunEnd)
    if (split.error === COMMAND_WAIT || (resting(this.core.deps.db, split) && this.core.commands.hasWord(split.id))) this.core.commands.goesOn(split.id);
    this.core.repo.updateSplit(split.id, { status: 'running', attempts, startedAt: split.startedAt ?? this.core.now(), error: undefined });
    let result: 'started' | 'busy' | 'refused';
    try { result = dispatcher.startSplit!({ agentId: split.agentId, splitId: split.id }); } catch (error) {
      this.core.deps.log.warn('split not started', { splitId: split.id, error: message(error) });
      result = 'refused';
    }
    if (result === 'started') return result;
    const now = this.core.repo.getSplit(split.id);
    if (now?.status === 'running' && now.attempts === attempts) this.core.repo.updateSplit(split.id, { status: 'queued', attempts: split.attempts, startedAt: split.startedAt, error: split.error });
    return result;
  }

  /** Opens a worktree part's own folder (git checks first), then pumps again; a refusal fails the part – but one for lack of room waits while a folder is open that will close. */
  private openFolder(split: Split, group: SplitGroup): void {
    this.opening.set(split.id, split.agentId);
    const { worktrees } = this.core.deps;
    const open = async () => {
      const s = this.core.services();
      if (!s) throw new WorkforceError('unavailable', 'worktrees are not available here.');
      const reason = await worktrees.canIsolate(s, group.cwd ?? '');
      if (reason) throw new WorkforceError('conflict', reason);
      return worktrees.open(s, group, split);
    };
    open().then((opened) => {
      this.opening.delete(split.id);
      const now = this.core.repo.getSplit(split.id);
      if (now?.status === 'queued') { // not stopped meanwhile (a stopped part's folder is closed at the next open – git/split-worktree.ts)
        this.folders.set(split.id, opened.cwd);
        this.core.repo.updateSplit(split.id, { branch: { ...now.branch, name: opened.branch } });
        this.core.emit([split.groupId]);
      }
      this.pump();
    }, (error: unknown) => {
      this.opening.delete(split.id);
      const now = this.core.repo.getSplit(split.id);
      if (now?.status === 'queued' && error instanceof WorkforceError && error.details?.[NO_ROOM] === true && this.folders.size + this.opening.size > 0) {
        const changed = new Set<string>();
        this.noteWaiting(now, changed, WORKTREE_QUEUED_TEXT); // no pump here: the next close pumps
        this.core.emit(changed);
      } else if (now?.status === 'queued') {
        const text = message(error);
        this.core.repo.updateSplit(split.id, { status: 'failed', endedAt: this.core.now(), error: text.startsWith('Part #') ? text : `Part #${split.idx} got no worktree: ${text}` });
        this.core.release([split]); // an attempt before a restart may have left one
        returned(this.core, split.id);
        this.after(split.groupId);
      } else this.pump();
    }).catch(this.lost);
  }

  // ---------------------------------------------------------------- ending
  /** A split run ended (turn-finish of a split turn). */
  onRunEnd(splitId: string, ended: SplitRunEnd): void {
    const split = this.core.repo.getSplit(splitId);
    const { end, paused, stopped } = metBy(this.core, splitId, ended); // why, when a pause or a person's Stop cut it
    if (!split) return;
    if (split.status !== 'running' || this.finishing.has(splitId)) {
      // Already ended (stopped while it ran) or a second report: its lane is done now – a worktree part's work is kept.
      if (isTerminal(split.status) && this.folders.has(splitId)) this.closeFolder(split);
      const group = this.core.repo.getGroup(split.groupId);
      if (isTerminal(split.status) || group?.status === 'stopped' || group?.status === 'gathered') this.core.release([split]); // its turn saved its session again
      this.after(split.groupId);
      return;
    }
    const back = putBack(this.core, end) && mayPutBack(this.core, split); // did not really run: its attempt does not count
    // No account could run it (a limit or an outage): it waits for one without using its attempt (holds.ts).
    const held = !back && end.status === 'failed' && end.wait === true && end.retryable === true && this.holds.hold(splitId, split.agentId);
    const goesOn = end.goesOn === true; // its turn ended, its work did not: no attempt used either
    // Its turn came to its end: what it had in its input is read. While a command of it runs, or has news, it may wait for that.
    const turnOver = goesOn || end.status === 'done' || end.unfinished === true || end.error === NOTHING_BACK;
    this.core.commands.ran(splitId, turnOver);
    const stayed = back || held ? undefined : stayTurn(this.core, split, end, turnOver, paused);
    if (stayed === 'rests') {
      this.holds.clear(splitId);
      this.restarts.delete(splitId);
      if (paused !== undefined) hush(this.core, split, paused); // also after a turn that came to its end just before
      else if (stopped !== undefined || (end.status === 'stopped' && end.error === undefined)) this.core.commands.drop(splitId, stopped ?? PERSON_STOPPED);
      this.after(split.groupId);
      return;
    }
    if (stayed === 'done') { this.endWith(split, end.runId, { status: 'done' }); return; }
    if (paused !== undefined) hush(this.core, split, paused); // its work goes on after the pause; until then nothing of it runs
    else if (stopped !== undefined) this.core.commands.drop(splitId, stopped); // a person closed its task or gave it away: it waits for nothing there
    if (turnOver && !goesOn && !this.core.calledBack.has(splitId) && this.core.commands.open(splitId) && waitsForCommand(this.core.deps, splitId, end.runId)) {
      this.restarts.delete(splitId);
      this.core.repo.updateSplit(splitId, { status: 'queued', attempts: Math.max(0, split.attempts - 1), error: COMMAND_WAIT });
      this.after(split.groupId);
      return;
    }
    if (back || held || goesOn || (end.status !== 'done' && end.retryable && split.attempts < SPLIT_LIMITS.attempts)) {
      if (!back && !held) this.restarts.delete(splitId); // an ordinary retry: this attempt ran (a put-back or a hold keeps the restart note)
      this.core.repo.updateSplit(splitId, { status: 'queued', ...(back || held || goesOn ? { attempts: Math.max(0, split.attempts - 1) } : {}),
        // 30.11.2026: a part the cost lock holds shows that reason (and how it goes on), not "a usage limit or an outage"
        error: held ? (end.error?.includes(PAID_FALLBACK_OFF) ? end.error : WAIT_TEXT) : end.error ?? (back ? PUT_BACK : 'The attempt failed; the part runs once more.') });
      this.after(split.groupId);
      return;
    }
    // A part its origin called back was asked to stop with what it has: "Not finished" is no failure then, and what builds on it goes on.
    this.endWith(split, end.runId, end.status === 'done' || (end.unfinished === true && this.core.calledBack.has(splitId)) ? { status: 'done' }
      : { status: end.status === 'stopped' ? 'stopped' : 'failed', error: end.error ?? (end.status === 'stopped' ? 'Stopped.' : 'The part failed.') });
  }

  /** The part ended for good. */
  private endWith(split: Split, runId: string, outcome: { status: SplitStatus; error?: string }): void {
    this.holds.clear(split.id);
    this.restarts.delete(split.id);
    letGo(this.core, split); // it failed or was stopped while it stayed somewhere
    this.core.release([split]); // nothing resumes its session: it leaves its engine now, while its siblings still run
    if (outcome.status === 'stopped') this.core.commands.drop(split.id, outcome.error ?? PERSON_STOPPED); // the person stopped its turn, not the part: the same holds
    if (this.folders.has(split.id) || (split.status !== 'running' && split.branch?.name)) { this.finishThenEnd(split, runId, outcome); return; }
    this.core.repo.updateSplit(split.id, { status: outcome.status, endedAt: this.core.now(), error: outcome.error, notify: this.wakes(split, runId) });
    returned(this.core, split.id);
    this.after(split.groupId);
  }

  /** Parts whose place is gone (stay-life.ts placeOf): one at work ends its turn first (onRunEnd), one at rest is done now, with its last words. */
  leavePlaces(): void {
    for (const stay of stays(this.core.deps.db)) {
      const split = this.core.repo.getSplit(stay.splitId);
      const place = placeOf(this.core, stay);
      if (place === 'open' || !split || isTerminal(split.status) || split.status === 'running' || this.busy(split.id)) continue;
      letGo(this.core, split, place);
      const last = turnsOf(this.core.deps, split.id).at(-1);
      if (stay.restedAt !== undefined && last) this.endWith(split, last.id, { status: 'done' });
      else this.after(split.groupId);
    }
  }

  /** Whether this part's end wakes its origin (ended.ts wakesOrigin) – asked once, as it ends: its call back is used up then. */
  private wakes(split: Split, runId: string): boolean {
    const called = this.core.calledBack.get(split.id);
    this.core.calledBack.delete(split.id);
    return wakesOrigin(this.core.deps.runs, split, runId, called);
  }

  /** A worktree part's work is committed on its branch (with its diff stat) before the part counts as ended (also at boot). */
  finishThenEnd(split: Split, runId: string, outcome: { status: SplitStatus; error?: string }): void {
    const done = this.commit(split).then(({ stat, failed }) => {
      this.finishing.delete(split.id);
      this.folders.delete(split.id);
      const now = this.core.repo.getSplit(split.id);
      if (now && !isTerminal(now.status)) {
        const lost = failed !== undefined && outcome.status === 'done';
        this.core.repo.updateSplit(split.id, {
          status: lost ? 'failed' : outcome.status, endedAt: this.core.now(), notify: this.wakes(now, runId),
          error: lost ? `Its work could not be committed on ${now.branch?.name ?? 'its branch'}: ${failed}` : outcome.error,
          ...(stat && now.branch ? { branch: { ...now.branch, stat } } : {}),
        });
      }
      this.core.release([split]); // a report while its work was committed may have saved its session again
      returned(this.core, split.id);
      this.after(split.groupId);
    }).catch(this.lost);
    this.finishing.set(split.id, { agentId: split.agentId, done });
  }

  /** A part that ended while it ran (stopped): its folder is committed and closed in the background. */
  private closeFolder(split: Split): void {
    this.folders.delete(split.id);
    this.commit(split).then(({ stat }) => {
      const now = this.core.repo.getSplit(split.id);
      if (stat && now?.branch) { this.core.repo.updateSplit(split.id, { branch: { ...now.branch, stat } }); this.core.emit([split.groupId]); }
    }).catch(this.lost);
  }

  private async commit(split: Split): Promise<{ stat?: string; failed?: string }> {
    const s = this.core.services();
    if (!s) return { failed: 'worktrees are not available here' };
    try { return await this.core.deps.worktrees.finish(s, split); } catch (error) {
      this.core.deps.log.warn('split worktree not finished', { splitId: split.id, error: message(error) });
      return { failed: message(error) };
    }
  }

  /** A part of this group changed: what follows for the group, for the turn that waits for it and for the queue. */
  after(groupId: string): void {
    this.advance(groupId);
    this.core.waits.look(); // decision 10: a turn waiting for these parts inside its own turn goes on when they ended
    this.core.emit([groupId]);
    this.pump();
  }

  // ---------------------------------------------------------------- stopping
  /** Stops splits (stop.ts); an empty query: every pending or running group. Returns how many splits stopped. */
  stop(q: StopQuery, by: string, reason?: string, how: StopHow = {}): number {
    const { count, changed } = stopParts(this.core, {
      end: (split, why) => this.stopOne(split, why), cut: (split) => this.cutLane(split),
      finishing: (id) => this.finishing.has(id), advance: (id) => this.advance(id),
    }, q, by, reason, how);
    if (count) this.core.deps.log.info('splits stopped', { count, by: by === HUMAN_ID ? 'person' : by });
    this.core.waits.look(); // decision 10: a stopped part ends the wait of the turn that split it
    this.core.emit(changed);
    this.pump();
    return count;
  }

  /** Aborts the part's turn on its lane; false when none runs. */
  private cutLane(split: Split): boolean {
    try { return this.dispatcher()?.stopSplit?.(split.id, 'human') ?? false; } catch (error) {
      this.core.deps.log.warn('split lane not stopped', { splitId: split.id, error: message(error) });
      return false;
    }
  }

  private stopOne(split: Split, why: string): void {
    this.holds.clear(split.id);
    if (split.status === 'running') this.cutLane(split);
    if (why !== MOVED_TEXT) letGo(this.core, split); // a moved part stays where it stayed, on its new PC (handover.ts)
    this.core.repo.updateSplit(split.id, { status: 'stopped', endedAt: this.core.now(), error: why });
    this.restarts.delete(split.id);
    this.core.calledBack.delete(split.id);
    this.core.commands.drop(split.id, why);
    if (split.status === 'running') return; // its lane's late end releases its session (onRunEnd)
    if (this.folders.has(split.id)) this.closeFolder(split); // opened, never started
    this.core.release([split]); // a waiting retry's session from its earlier attempt
  }
}
