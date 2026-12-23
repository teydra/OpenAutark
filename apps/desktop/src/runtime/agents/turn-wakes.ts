// One rule for a turn's claims, even across a restart. The queue already stores the work,
// its attempts and due date. Only the link from run to claims and a person's Stop were missing.
// Owns: finish or return those exact wakes. Never: invents a second wake or retries a sent reply.

import { againIn, PACE } from '../../shared/flow/again.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { mailMarker } from '../tools/mail-scope.ts';
import type { RunEntry } from './dispatch-runs.ts';
import type { Lap } from '../system/laps.ts';
import { restartNote } from './restart-note.ts';

const CLAIMS = 'turnClaims';
type Claim = { ids: string[]; stopped: boolean; mail: boolean };

export function againAt(attempts: number, now: number): number {
  return now + againIn(attempts, PACE.work);
}

function claimOf(e: RunEntry): Claim {
  return { ids: e.wakeIds, stopped: e.control.stopKind === 'human', mail: mailMarker(e.origin) };
}

export function saveClaim(s: RuntimeServices, e: RunEntry): void {
  try { if (s.db) new KvRepo(s.db).set(CLAIMS, e.runId, claimOf(e), s.clock.now()); }
  catch (error) { s.log.warn('turn claim not linked; original wake still queued', { runId: e.runId, error: String(error) }); }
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
  s.db.tx(() => { settle(); new KvRepo(s.db).delete(CLAIMS, e.runId); });
}

// Before taking new work, close unfinished runs, return their original claims and sweep
// claims made before a run could be assigned (including those from older versions). `lap` hears when the first two steps end.
export function recoverTurns(s: RuntimeServices, lap?: Lap) {
  return s.db.tx(() => {
    const runs = s.runs.reconcile();
    lap?.('runs');
    const kv = new KvRepo(s.db);
    let wakes = 0;
    for (const { key: id, value: claim } of kv.list<Claim>(CLAIMS)) {
      if (ended(s, id, claim, s.runs.get(id)?.status)) {
        s.wakes.done(claim.ids);
        runs.runIds = runs.runIds.filter(run => run !== id);
      } else {
        s.wakes.release(claim.ids, undefined, false, restartNote({ cause: 'restart' }));
        wakes += claim.ids.length;
      }
      kv.delete(CLAIMS, id);
    }
    lap?.('claims');
    return { runs, wakes: wakes + s.wakes.reconcile() };
  });
}
