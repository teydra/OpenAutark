// The end of a main-lane turn for the check-in (round 04.12.2026, DESIGN-2 §3). turnEnded runs the one decision table where
// the dispatcher settles a turn (agents/dispatch-runs.ts finish, after the turn's wakes are settled), for every end of a
// main-lane turn – done, failed, skipped, cut, crashed or released; a split lane never comes here. In this order:
//   the person's Stop → the check-in ends, the count starts over · `back` (its wakes went back into the queue: a retry, a
//   restart line, a shutdown, an urgent hand-over), a call turn or 'skipped' → nothing (a waiting check-in stays) · the agent
//   paused or archived → the check-in ends · 'done' with <idle/> and no open loop (loops.ts) → idle: the check-in ends, the
//   count starts over · parts of the agent still at work → the check-in ends (their end starts its next turn) · MAX_ASKS
//   fruitless check-ins in a row or MAX_CHAIN with no other wake → stuck: the check-in ends, stuckAt is set, nobody is told ·
//   anything else – no mark, a mark over an open loop, failed, crashed, cut → one check-in on the chat/task of the turn that
//   ended, due checkInWait on (check-in.ts).
// So nothing pings inside a running turn – a long command, parts at work, the engine's own background work: the check-in is
// armed only where a turn ends, the dispatcher never starts a second main-lane turn of an agent, and every end moves the row,
// so its wait counts from the agent's last turn end.
// The count: a check-in turn (every wake of it a check-in, nothing riding along) that ended 'done' and did something starts
// `asks` over, one that did nothing or failed adds one; a turn any other wake started starts asks and chain over and clears
// stuck. armIfOpen gives an agent with open loops and nothing queued its check-in: at the person's Resume (now,
// rpc/handlers/org.ts) and at the runtime's start (PACE.quiet.first on, main.ts – an app closed mid-turn).
// Owns: that table, the count's changes and armIfOpen. Never: throws into the dispatcher, reads the turn's text
// (turn-finish.ts reads the mark), or wakes anyone but the agent itself.
// 04.12.2026 (owner): a failed, crashed or cut turn with nothing to restart it gets its check-in too (before, it left silence
// until the morning pass); a stuck agent's lead and the person are not told – the standstill rule reaches the lead.

import type { RuntimeServices } from '../contracts.ts';
import type { StopKind, TurnOutcome } from '../agents/turn-types.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { roomOf } from '../tasks/thread.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { openLoops } from './loops.ts';
import { MAX_ASKS, MAX_CHAIN, armCheckIn, checkInNote, checkInWait, endCheckIn, isCheckInWake, readState, writeState, type IdleState } from './check-in.ts';

/** What turnEnded needs of a main-lane turn the dispatcher settles (its RunEntry). */
export interface EndedTurn {
  agentId: string;
  /** The turn's chat (a task's turn: its room). */
  conversationId?: string;
  taskId?: string;
  /** Why the dispatcher aborted it ('human': the person's Stop). */
  stopKind?: StopKind;
  /** Its wakes went back into the queue (a retry, a restart line, a shutdown, an urgent hand-over) – they bring it back. */
  back?: boolean;
  /** Every wake that started it was a check-in (check-in.ts isCheckInWake) and nothing rode along. */
  checkIn?: boolean;
}

/** What the table reads of a turn's outcome; a crash is { status: 'failed', error }, a turn released or never started 'interrupted'. */
export type IdleOutcome = Pick<TurnOutcome, 'status' | 'idle' | 'worked' | 'unanswered' | 'call' | 'error' | 'declined'>;

/** The decision table of the header for a turn that ended. Never throws: a turn's bookkeeping goes on. */
export function turnEnded(services: RuntimeServices, turn: EndedTurn, outcome: IdleOutcome): void {
  try { decide(services, turn, outcome); } catch (error) {
    services.log?.warn('check-in bookkeeping failed', { agentId: turn.agentId, error: String(error) });
  }
}

function decide(s: RuntimeServices, turn: EndedTurn, outcome: IdleOutcome): void {
  const { agentId } = turn;
  if (turn.stopKind === 'human') { endCheckIn(s.wakes, agentId); writeState(s, agentId, undefined); return; }
  if (turn.back || outcome.call || outcome.status === 'skipped') return;
  const agent = s.org.get(agentId);
  if (!agent || agent.status === 'paused' || agent.archivedAt !== undefined) { endCheckIn(s.wakes, agentId); return; }
  const done = outcome.status === 'done';
  const state = counted(readState(s, agentId), turn, done && outcome.worked === true);
  const loops = openLoops(s, agentId, outcome.unanswered);
  if (done && outcome.idle && !loops.length) { endCheckIn(s.wakes, agentId); writeState(s, agentId, undefined); return; }
  if (partsRunning(s, agentId)) { endCheckIn(s.wakes, agentId); writeState(s, agentId, state); return; }
  if (state.asks >= MAX_ASKS || state.chain >= MAX_CHAIN) {
    endCheckIn(s.wakes, agentId);
    writeState(s, agentId, { ...state, stuckAt: s.clock.now() }); // no check-in follows: the next wake from anyone clears it (counted)
    return;
  }
  // The early look follows a turn a person's line was waiting on – never a check-in's own turn, so it comes once.
  const personWaits = outcome.unanswered !== undefined && !turn.checkIn;
  const note = checkInNote({ loops, asks: state.asks, idle: outcome.idle === true, failed: !done, ...(outcome.error ? { error: outcome.error } : {}) });
  armCheckIn(s.wakes, agentId, { dueAt: s.clock.now() + checkInWait(state.asks, personWaits), note, ...placeOf(s, turn) });
  writeState(s, agentId, state);
}

/** The count after this turn (see the header); `moved`: it ended 'done' and a call of it did something. */
function counted(before: IdleState | undefined, turn: EndedTurn, moved: boolean): IdleState {
  if (!turn.checkIn) return { asks: 0, chain: 0 };
  const base = before ?? { asks: 0, chain: 0 };
  return { asks: moved ? 0 : base.asks + 1, chain: base.chain + 1 };
}

/** Where the check-in wakes the agent: the turn's task (its room is where a task's turn runs anyway), else its chat. */
function placeOf(s: RuntimeServices, turn: EndedTurn): { conversationId?: string; taskId?: string } {
  if (!turn.taskId) return turn.conversationId ? { conversationId: turn.conversationId } : {};
  let room: string | undefined;
  try { const task = s.tasks.get(turn.taskId); room = task ? roomOf(task) : undefined; } catch { room = undefined; }
  return { taskId: turn.taskId, ...(turn.conversationId && turn.conversationId !== room ? { conversationId: turn.conversationId } : {}) };
}

/** Parts of the agent still at work (split groups pending or running, from every thread); false when unknown. */
function partsRunning(s: RuntimeServices, agentId: string): boolean {
  try { return (s.splits?.activeOn?.(agentId, MAIN_THREAD) ?? []).length > 0; } catch { return false; }
}

/**
 * Gives an agent with open loops its check-in on the first open task, due at `dueAt` – when this PC runs it, it is neither
 * paused, archived nor stuck (its check-ins ended), and no other wake is queued and no turn of it runs; a waiting check-in
 * due later moves to `dueAt`, one due earlier stays. True when one was armed. Never throws.
 */
export function armIfOpen(services: RuntimeServices, agentId: string, dueAt: number): boolean {
  try {
    const agent = services.org.get(agentId);
    if (!agent || agent.status === 'paused' || agent.archivedAt !== undefined || homeElsewhere(services, agentId)) return false;
    const state = readState(services, agentId);
    if (state?.stuckAt !== undefined) return false;
    const wakes = services.wakes.list(agentId);
    if (wakes.some((wake) => wake.claimedAt !== undefined || !isCheckInWake(wake))) return false; // something brings it back, or it runs
    if (wakes.some((wake) => wake.dueAt <= dueAt)) return false; // its check-in comes sooner
    const loops = openLoops(services, agentId);
    const first = loops.find((loop) => loop.kind === 'task');
    if (first?.kind !== 'task') return false;
    armCheckIn(services.wakes, agentId, { dueAt, note: checkInNote({ loops, asks: state?.asks ?? 0 }), taskId: first.id });
    return true;
  } catch (error) {
    services.log?.warn('check-in for open work not armed', { agentId, error: String(error) });
    return false;
  }
}
