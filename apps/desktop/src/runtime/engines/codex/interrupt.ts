// Ends a stopped Codex turn inside Codex and keeps its thread from every later turn until it is over. Measured 23.12.2026
// with codex 0.180.0: turn/start is answered before the turn is active (median 9 ms, up to 1.2 s), and until then
// turn/interrupt is refused; sent once, 117 of 306 early Stops were lost and those turns ran on unseen. So a refused ask is
// sent again: at the turn's turn/started, else after PACE.stop. A turn/start sent while a turn still runs joins that turn.
// One rule: a thread is free only when turn/completed came for the stopped turn, or the connection closed. An accepted ask, a
// refusal or the last ask free nothing. The next message waits STOP_WAIT_MS, then its session is renewed (engine.ts); a turn
// not over STOP_END_MS after its Stop restarts the app-server between turns (server.ts recycle), which closes the connection.
// It listens on the connection itself, because a turn stopped before turn/start answered has no handler any more.
// A thread that leaves the app-server after its stopped turn (background.ts) is held the same way until it has left.
// Owns: these asks, their timers (they never keep the process alive) and which threads are held.
// Never: ends the caller's wait (turn.ts does) or a process.

import { PACE, againIn } from '../../../shared/flow/again.ts';
import { realTimers } from '../../flow/timers.ts';
import { isRecord, str } from '../shared.ts';
import { orStopped } from './helper-thread.ts';
import { RpcError, type RpcClient } from './rpc.ts';
import type { CodexServer } from './server.ts';

type Rpc = Pick<RpcClient, 'request' | 'onNotification' | 'onClose'>;

/** About a minute of asking at PACE.stop; after it only the turn's turn/started asks once more. */
export const ASKS_MAX = 125;
/** One ask's answer: Codex accepts an interrupt only once the turn has ended, which can take long on a starved PC. */
const ASK_MS = 60_000;
/** The next message on the thread waits this long for the stopped turn. */
export const STOP_WAIT_MS = 30_000;
/** From the Stop: a turn (or a turn/start never answered) not over by then restarts the app-server. */
export const STOP_END_MS = 5 * 60_000;

/** Per connection: the threads with a stopped turn that still runs (or leaving after it), and the end of that. */
const ending = new WeakMap<object, Map<string, Promise<void>>>();

/** Holds the thread from its next message until `work` is over, after whatever holds it already. */
export function holdThread(rpc: object, threadId: string, work: Promise<unknown>): Promise<void> {
  const threads = ending.get(rpc) ?? new Map<string, Promise<void>>();
  ending.set(rpc, threads);
  const all: Promise<void> = Promise.all([threads.get(threadId), work]).then(() => { if (threads.get(threadId) === all) threads.delete(threadId); });
  threads.set(threadId, all);
  return all;
}

/** The threads held now. */
export function heldThreads(rpc: object): string[] { return [...ending.get(rpc)?.keys() ?? []]; }

/** The end of the thread's stopped turn, undefined when none runs. */
export function stoppedTurn(rpc: object, threadId: string): Promise<void> | undefined { return ending.get(rpc)?.get(threadId); }

/** Waits until nothing holds the thread, also what came while it waited: false when held after STOP_WAIT_MS in all; rejects when `signal` stops the waiting turn. */
export async function threadFree(rpc: object, threadId: string, signal: AbortSignal): Promise<boolean> {
  let held = stoppedTurn(rpc, threadId);
  if (!held) return true;
  let timer: unknown;
  const late = new Promise<boolean>((resolve) => { timer = realTimers.set(() => resolve(false), STOP_WAIT_MS); });
  try {
    for (; held; held = stoppedTurn(rpc, threadId)) if (!(await orStopped(Promise.race([held.then(() => true), late]), signal))) return false;
    return true;
  } finally { realTimers.clear(timer); }
}

/**
 * Follows one turn from before its turn/start, so no turn/completed is missed. `stop` ends it in Codex (its id, or that of a
 * turn/start still open; a second Stop changes nothing); `leave`: the caller is done – a stopped turn is followed on.
 */
export function followTurn(server: Pick<CodexServer, 'recycle'>, rpc: Rpc, threadId: string): { stop(turn: string | Promise<string | undefined>): void; leave(): void } {
  const completed = new Set<string>(); // a turn can be over before its id is read
  let turnId: string | undefined;
  let asks = 0;
  let stopped = false;
  let over = false;
  let idle = false; // the last ask was refused and none is under way
  let started = false; // a turn/started since the last ask went out
  let next: unknown;
  let deadline: unknown;
  let unclose = () => {};
  let resolve!: () => void;
  const ended = new Promise<void>((done) => { resolve = done; });
  const end = () => { over = true; realTimers.clear(next); realTimers.clear(deadline); unlisten(); unclose(); resolve(); };
  const ask = () => {
    realTimers.clear(next);
    idle = started = false;
    asks++;
    rpc.request('turn/interrupt', { threadId, turnId }, ASK_MS).catch(() => {
      if (over) return;
      idle = true;
      if (started) ask();
      else if (asks < ASKS_MAX) next = realTimers.set(ask, againIn(asks, PACE.stop));
    });
  };
  const unlisten = rpc.onNotification(({ method, params }) => {
    const id = params.threadId === threadId && isRecord(params.turn) ? str(params.turn.id) : undefined;
    if (!id) return;
    if (method === 'turn/completed') {
      completed.add(id);
      if (stopped && id === turnId) end();
    } else if (method === 'turn/started' && id === turnId) {
      started = true;
      if (idle) ask(); // now Codex can take it, also after the last ask
    }
  });
  unclose = rpc.onClose(end);
  const begin = (id: string | undefined) => {
    turnId = id;
    if (id && completed.has(id)) end();
    else if (id && !over) ask();
  };
  return {
    stop(turn) {
      if (stopped || over) return;
      stopped = true;
      void holdThread(rpc, threadId, ended);
      deadline = realTimers.set(() => { realTimers.clear(next); asks = ASKS_MAX; server.recycle('a stopped turn did not end'); }, STOP_END_MS);
      if (typeof turn === 'string') begin(turn);
      else turn.then(begin, (error: unknown) => { if (error instanceof RpcError) end(); }); // Codex refused the turn/start: no turn runs
    },
    leave() { if (!stopped) end(); },
  };
}
