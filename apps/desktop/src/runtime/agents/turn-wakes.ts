// One rule for a turn's claims, even across a restart. The queue already stores the work,
// its attempts and due date. Only the link from run to claims and a person's Stop were missing.
// A turn that a crash cut off again and again (turn-cuts.ts) does not go back into the clock: its task pauses
// (tasks/ownership.ts), or its wakes are held until a person takes them up (held-turns.ts).
// A person's Stop is kept in the claim before its task's work ends (`owed`), and a "Stop all" in its latch (work-stop.ts):
// what a crash cut off in the middle of either, the next start ends – nothing the person stopped goes on by itself.
// Owns: finish or return those exact wakes. Never: invents a second wake or retries a sent reply.

import { againIn, PACE } from '../../shared/flow/again.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { cutByShutdown } from '../runs/journal.ts';
import { CRASH_ERROR } from '../store/runs.ts';
import { isFinished, isPaused } from '../../shared/model/tasks.ts';
import { mailMarker } from '../tools/mail-scope.ts';
import { HELD_AT } from '../wakes/queue.ts';
import type { RunEntry } from './dispatch-runs.ts';
import type { Lap } from '../system/laps.ts';
import { unfinishedStop } from './work-stop.ts';
import { restartNote } from './restart-note.ts';
import { countCut, cutKey, forgetCuts } from './turn-cuts.ts';

const CLAIMS = 'turnClaims';
/** `work`: what its cuts are counted by; a claim of an older version has none and is not counted. `waited`: on a phone, it waits
 *  for a place for its program (dispatch-runs.ts writes the claim again when that begins and ends). `owed`: RunEntry.owed. */
type Claim = { ids: string[]; stopped: boolean; mail: boolean; waited?: true; owed?: true; work?: { key: string; agentId: string; taskId?: string } };
/** A task whose turn a crash cut off once too often, and how many times in a row. */
export interface StuckTask { taskId: string; times: number }

export function againAt(attempts: number, now: number): number {
  return now + againIn(attempts, PACE.work);
}

function claimOf(e: RunEntry): Claim {
  return {
    ids: e.wakeIds, stopped: e.control.stopKind === 'human', mail: mailMarker(e.origin), ...(e.queued === 'programs' ? { waited: true as const } : {}), ...(e.owed ? { owed: true as const } : {}),
    ...(e.split ? {} : { work: { key: cutKey(e), agentId: e.agentId, ...(e.taskId ? { taskId: e.taskId } : {}) } }), // a part has its own bound (splits/reconcile.ts)
  };
}

export function saveClaim(s: RuntimeServices, e: RunEntry): void {
  try { if (s.db) new KvRepo(s.db).set(CLAIMS, e.runId, claimOf(e), s.clock.now()); }
  catch (error) { s.log.warn('turn claim not linked; original wake still queued', { runId: e.runId, error: String(error) }); }
}

/** What a person's Stop writes is kept whole or not at all, so a crash leaves no half of it. When it cannot be kept whole it is
 *  written again piece by piece, because the Stop holds either way: `write` may run twice. */
export function keepWhole<T>(s: Pick<RuntimeServices, 'log'> & Partial<Pick<RuntimeServices, 'db'>>, write: () => T): T {
  if (!s.db) return write();
  try { return s.db.tx(write); } catch (error) {
    s.log.warn('a Stop was not kept whole', { error: String(error) });
    return write();
  }
}

/** What the person's Stop does to the turn's task (tasks/ownership.ts stopped); false when that failed. */
function stopWork(s: RuntimeServices, runId: string, { agentId, taskId }: { agentId: string; taskId?: string }): boolean {
  try { if (taskId) s.ownership.stopped({ agentId, taskId }); return true; }
  catch (error) { s.log?.warn('the work of a stopped turn not ended', { taskId, runId, error: String(error) }); return false; }
}

/** Ends the work of a turn the person stopped, once: a task they take up again meanwhile stays open when the turn ends. */
export function endStoppedWork(s: RuntimeServices, e: RunEntry): void {
  if (!e.owed || !stopWork(s, e.runId, e)) return;
  delete e.owed;
  saveClaim(s, e);
}

function ended(s: RuntimeServices, id: string, c: Claim, status?: string): boolean {
  return c.stopped || status === 'done' || status === 'skipped' ||
    (c.mail && s.runs.items(id).some(item => item.kind === 'note' && item.data.mailReplyAttempted === true));
}

// An unexplained failure gets one more try only with a clean journal. Never guess about a tool.
function cleanFailure(s: RuntimeServices, e: RunEntry): boolean {
  const status = e.outcome?.status;
  return e.attempts === 1 && !e.outcome?.manual && (status === 'failed' || status === 'interrupted') &&
    s.runs.get(e.runId)?.status === status && s.runs.items?.(e.runId)?.every(item =>
      item.kind !== 'tool_call' && item.kind !== 'effect' && !item.data.declined && !item.data.answer) === true;
}

export function settleWakes(s: RuntimeServices, e: RunEntry, usable?: (agentId: string) => boolean): void {
  const settle = () => {
    const claim = claimOf(e);
    const out = e.outcome;
    if (out?.declined || ended(s, e.runId, claim, out?.status)) return s.wakes.done(claim.ids);
    if (e.control.stopKind) return s.wakes.release(claim.ids, undefined, false,
      e.control.stopKind === 'shutdown' ? restartNote({ cause: 'restart' }) : e.taskId ? restartNote({ cause: 'cut' }) : undefined);
    const event = claim.mail || (!e.conversationId && !e.taskId);
    if (!out?.wait && !(event && out?.status === 'failed') && !cleanFailure(s, e)) return s.wakes.done(claim.ids);
    const now = s.clock.now();
    const due = usable?.(e.agentId) === false ? now : againAt(e.attempts, now);
    s.wakes.release(claim.ids, due, false, out?.wait?.note ?? (event ? undefined : restartNote({ cause: 'cut' })));
  };
  if (!s.db) return settle();
  s.db.tx(() => {
    settle();
    new KvRepo(s.db).delete(CLAIMS, e.runId);
    if (!e.split && e.control.stopKind !== 'shutdown') forgetCuts(s.db, cutKey(e)); // it ended and the app still runs
  });
}

// Before taking new work, close unfinished runs, return their original claims and sweep
// claims made before a run could be assigned (including those from older versions). `stuck`: see StuckTask.
// After a "Stop all" that Autark ended in the middle of, every turn from before counts as stopped.
// `lap` hears when the first two steps end.
export function recoverTurns(s: RuntimeServices, lap?: Lap) {
  return s.db.tx(() => {
    const kv = new KvRepo(s.db);
    const claims = kv.list<Claim>(CLAIMS);
    const quit = new Set(claims.filter(({ key }) => cutByShutdown(s.db, key)).map(({ key }) => key)); // before reconcile takes that list
    const runs = s.runs.reconcile();
    lap?.('runs');
    const all = unfinishedStop(s);
    const before = new Set([...claims.map(({ key }) => key), ...runs.runIds]).size;
    const stuck: StuckTask[] = [];
    let wakes = 0;
    for (const { key: id, value: claim } of claims) {
      if (all || ended(s, id, claim, s.runs.get(id)?.status)) {
        if ((all || claim.owed) && claim.work) stopWork(s, id, claim.work);
        s.wakes.done(claim.ids);
        runs.runIds = runs.runIds.filter(run => run !== id);
      } else {
        const run = s.runs.get(id);
        const crashed = run ? run.error === CRASH_ERROR : !quit.has(id);
        const times = claim.work && crashed ? countCut(s, claim.work.key, id, claim.waited) : 0;
        const held = times > 0 && !ownTask(s, claim.work!);
        if (held) { forgetCuts(s.db, claim.work!.key); s.log?.warn('turn held: the app stopped in the middle of it', { runId: id, agentId: claim.work!.agentId, times }); }
        else if (times > 0) stuck.push({ taskId: claim.work!.taskId!, times });
        s.wakes.release(claim.ids, held ? HELD_AT : undefined, false, restartNote({ cause: 'restart' }));
        if (!held) wakes += claim.ids.length;
      }
      kv.delete(CLAIMS, id);
    }
    if (all) {
      for (const id of runs.runIds) { // a turn without a claim; a part's stops with the event
        const run = s.runs.get(id);
        if (run && !run.splitId) stopWork(s, id, run);
      }
      runs.runIds = [];
      all.finish(before);
    }
    lap?.('claims');
    return { runs, wakes: wakes + s.wakes.reconcile(), stuck };
  });
}

/** Whether the turn was the owner's on its open task: that one pauses as a whole. */
function ownTask(s: RuntimeServices, work: { agentId: string; taskId?: string }): boolean {
  const task = work.taskId ? s.tasks?.get(work.taskId) : undefined;
  return task !== undefined && !isFinished(task.status) && !isPaused(task) && task.assigneeKind === 'agent' && task.assigneeId === work.agentId;
}
