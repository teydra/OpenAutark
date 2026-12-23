// How often in a row a crash or a kill of the app cut off the same work (22.12.2026, to-do 3.1.37). A turn that is cut off is
// taken up again at the next start – so a turn that itself brings the app down began again at every start without end, and
// each round cost quota. One count for a task's turns and a chat's, one record per agent and work ('turn_cuts' in kv):
//  - `same` counts the cuts in the same place. The place is the last tool call the run's journal holds: a turn that got
//    further died somewhere else, and its count starts at one again. CRASH_CUTS of them are enough.
//  - `total` counts every such cut until a turn on that work ends. A turn that dies somewhere else each time goes on longer,
//    but not for ever: CUTS_AT_MOST.
// A turn that ends in any way clears the record. A quit, an update or the PC's shutdown stops its turns itself
// (runs/journal.ts) and counts nothing. A turn that had no run yet (it still waited for its turn's memory or its plan) or, on
// a phone, no place for its program yet may have been only a bystander: it counts towards CUTS_AT_MOST alone.
// What happens then: a task pauses (tasks/ownership.ts recover), any other turn is held (held-turns.ts).
// Owns: the record. Never: reads or writes a wake, pauses anything.

import { createHash } from 'node:crypto';
import type { Origin } from '../../shared/model/origin.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { groupKey } from './dispatch-groups.ts';

/** Cuts in a row in the same place after which the work no longer starts by itself. */
export const CRASH_CUTS = 3;
/** Cuts in a row wherever they fell. */
export const CUTS_AT_MOST = 2 * CRASH_CUTS;

const NS = 'turn_cuts';
interface Cuts { place?: string; same: number; total: number }

/** The work a turn is about: its task, else its chat (or the source of its event) – per agent. */
export function cutKey(turn: { agentId: string; conversationId?: string; taskId?: string; origin?: Origin }): string {
  return `${turn.agentId}\u0000${turn.taskId ? `task:${turn.taskId}` : groupKey(turn)}`;
}

/** Where the run was when it was cut off: a digest of its last tool call, '' before the first; undefined: it had no run yet. */
function placeOf(s: Pick<RuntimeServices, 'runs'>, runId: string): string | undefined {
  if (!s.runs.get(runId)) return undefined;
  const call = s.runs.items(runId).findLast((item) => item.kind === 'tool_call');
  return call ? createHash('sha256').update(JSON.stringify([call.name, call.data.args])).digest('base64url').slice(0, 22) : '';
}

/** One more cut of `key` by a crash; how many it were in a row once that is enough, else 0. `waited`: it waited for its program's place. */
export function countCut(s: Pick<RuntimeServices, 'db' | 'runs' | 'clock'>, key: string, runId: string, waited = false): number {
  const kv = new KvRepo(s.db);
  const was = kv.get<Cuts>(NS, key) ?? { same: 0, total: 0 };
  const place = waited ? undefined : placeOf(s, runId);
  const now: Cuts = place === undefined ? { ...was, total: was.total + 1 }
    : { place, same: place === was.place ? was.same + 1 : 1, total: was.total + 1 };
  kv.set(NS, key, now, s.clock.now());
  return now.same >= CRASH_CUTS || now.total >= CUTS_AT_MOST ? now.total : 0;
}

/** A turn on it ended, or it was paused or held: what comes next has all its tries. */
export function forgetCuts(db: Db, key: string): void {
  new KvRepo(db).delete(NS, key);
}
