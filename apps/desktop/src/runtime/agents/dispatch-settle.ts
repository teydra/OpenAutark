// Close a crashed or stuck run and mark unfinished calls unknown. After an abort the
// engine has one minute to return the lane; late completion cannot settle its wakes twice.
// Owns: last-resort cleanup. Never: decides what runs next.

import type { RuntimeServices } from '../contracts.ts';
import { RunItemRepo } from '../store/runs.ts';
import { mailMarker } from '../tools/mail-scope.ts';
import type { RunEntry } from './dispatch-runs.ts';

/** How long an aborted turn may take to end before it is released. */
export const RELEASE_MS = 60_000;
export const CRASH_NOTE = 'The turn failed unexpectedly.';
export const RELEASED_NOTE = 'The turn did not stop; it was released.';

// One grace period per lane. If only the attempt was cut, return its error for failover.
// A whole-turn Stop takes precedence, without extending an already running deadline.
export function armRelease(services: RuntimeServices, entry: RunEntry, ms: number, release: () => void): void {
  const parent = entry.controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => { clearTimeout(timer); timer = undefined; };
  const arm = (expired: () => void) => {
    timer ??= setTimeout(() => parent.aborted ? release() : expired(), ms);
    timer.unref?.();
  };
  parent.addEventListener('abort', () => arm(release), { once: true });
  void entry.finished.then(clear);
  entry.control.waitForAttempt = async (pending, signal) => {
    let cut!: () => void;
    const timeout = new Promise<never>((_, reject) => {
      cut = () => arm(() => {
        markCut(services, entry.runId);
        reject(signal.reason);
      });
      if (signal.aborted) cut();
      else signal.addEventListener('abort', cut, { once: true });
    });
    try { return await Promise.race([pending, timeout]); }
    finally {
      signal.removeEventListener('abort', cut);
      if (!parent.aborted) clear();
    }
  };
}

/**
 * #17: a main-lane executor threw – its parts hear how it ended (after the person's Stop: stopped, never failed, so no
 * unread part wakes the stopped agent); a failed bubble is posted and a task turn that was still open gets its
 * after-turn handling. A mail's run has neither: its wake goes back (turn-wakes.ts).
 */
export function settleCrash(services: RuntimeServices, entry: RunEntry, wasOpen: boolean): void {
  try { services.splits?.afterParentTurn(entry.runId, entry.control.stopKind === 'human' ? 'stopped' : 'failed'); } catch (error) { services.log.warn('splits of a crashed turn not settled', { runId: entry.runId, error: String(error) }); }
  if (mailMarker(entry.origin)) return;
  if (wasOpen) failedBubble(services, entry); // a turn whose finish ran posted its own answer
  if (!entry.taskId || !wasOpen || entry.control.stopKind || entry.split) return;
  try {
    services.ownership.afterTurn({ agentId: entry.agentId, taskId: entry.taskId, runId: entry.runId, outcome: 'failed', progressed: false, note: CRASH_NOTE });
  } catch (error) {
    services.log.warn('after-turn of a crashed turn failed', { taskId: entry.taskId, error: String(error) });
  }
}

/** #18: the turn did not end after its abort – close its run, name its cut calls; the caller frees the slot. */
export function abandonRun(services: RuntimeServices, entry: RunEntry): void {
  const stopKind = entry.control.stopKind;
  services.log.warn('turn did not stop after its abort; released', { agentId: entry.agentId, runId: entry.runId, stopKind });
  try { services.runs.item(entry.runId, { kind: 'note', data: { released: true, ...(stopKind ? { stopKind } : {}) }, effectStatus: 'none' }); } catch { /* journal is best effort */ }
  const open = closeOpenRun(services, entry.runId, 'interrupted', RELEASED_NOTE);
  markCut(services, entry.runId);
  if (entry.split) return; // B-057: a split lane has no bubble, groups or task – its release tells the split service (dispatch-runs.ts)
  // B-057: the groups this turn split start now – or, after the person's Stop, never (S13); its late finish finds none pending.
  try { services.splits?.afterParentTurn(entry.runId, stopKind === 'human' ? 'stopped' : 'failed'); } catch (error) { services.log.warn('splits of a released turn not settled', { runId: entry.runId, error: String(error) }); }
  if (!entry.taskId || !open || stopKind !== 'human') return; // urgent/shutdown: its wakes come back with the task
  try {
    services.ownership.afterTurn({ agentId: entry.agentId, taskId: entry.taskId, runId: entry.runId, outcome: 'stopped', taken: entry.control.taken, progressed: false, note: RELEASED_NOTE });
  } catch (error) {
    services.log.warn('after-turn of a released turn failed', { taskId: entry.taskId, error: String(error) });
  }
}

/** A run its own finish never closed (a crash, a release) ends here; true when it was still open. */
export function closeOpenRun(services: RuntimeServices, runId: string, status: 'failed' | 'interrupted', error: string): boolean {
  let open = false;
  try {
    const run = services.runs.get(runId);
    open = run?.status === 'running' || run?.status === 'queued';
    if (open) services.runs.finish(runId, { status, endedAt: services.clock.now(), error });
  } catch (cause) {
    services.log.warn('open run not closed', { runId, status, error: String(cause) });
  }
  return open;
}

/** Native calls without a result and our calls still pending become 'unknown' in the journal. */
function markCut(services: RuntimeServices, runId: string): void {
  try {
    for (const item of new RunItemRepo(services.db).markOwnUnknown([runId])) services.bus.emit('run.item', item);
    for (const item of services.runs.items(runId)) {
      if (item.kind === 'tool_call' && item.effectStatus === 'pending') services.runs.updateItem(item.id, { effectStatus: 'unknown' });
    }
  } catch (error) {
    services.log.warn('cut calls of a released turn not marked', { runId, error: String(error) });
  }
}

/** #17: the crashed turn's failed bubble with Retry at the end of its chat (13.11.2026: a run has no row there to end). */
function failedBubble(services: RuntimeServices, entry: RunEntry): void {
  if (!entry.conversationId || entry.split || entry.control.stopKind) return;
  try {
    services.chats.postAgentMessage(entry.conversationId, entry.agentId, entry.runId, { body: '', state: 'failed', meta: { error: CRASH_NOTE } });
  } catch (error) {
    services.log.warn('failed bubble not posted', { runId: entry.runId, error: String(error) });
  }
}
