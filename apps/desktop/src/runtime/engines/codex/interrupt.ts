// Ends a stopped Codex turn inside Codex and keeps its thread from every later turn until it is over. Measured 23.12.2026
// with codex 0.180.0: turn/start is answered before the turn is active (median 9 ms, up to 1.2 s), and until then
// turn/interrupt is refused; sent once, 117 of 306 early Stops were lost and those turns ran on unseen. So a refused ask is
// sent again: at the turn's turn/started, else after PACE.stop. A turn/start sent while a turn still runs joins that turn.
// One rule: a thread is free only when turn/completed came for the stopped turn, or the connection closed. An accepted ask, a
// refusal or the last ask free nothing. The next message waits STOP_WAIT_MS, then its session is renewed (engine.ts); a turn
// not over STOP_END_MS after its Stop restarts the app-server between turns (server.ts recycle), which closes the connection.
// It listens on the connection itself, because a turn stopped before turn/start answered has no handler any more.
// Owns: these asks, their timers (they never keep the process alive) and which threads still end a stopped turn.
// Never: ends the caller's wait (turn.ts does) or a process.

import { PACE, againIn } from '../../../shared/flow/again.ts';
import { realTimers } from '../../flow/timers.ts';
import { isRecord, str } from '../shared.ts';
import { orStopped } from './helper-thread.ts';
import { RpcError, type RpcClient } from './rpc.ts';
import type { CodexServer } from './server.ts';

type Rpc = Pick<RpcClient, 'request' | 'onNotification' | 'onClose'>;

/** About a minute of asking at PACE.stop. */
export const ASKS_MAX = 125;
/** One ask's answer: Codex accepts an interrupt only once the turn has ended, which can take long on a starved PC. */
const ASK_MS = 60_000;
/** The next message on the thread waits this long for the stopped turn. */
export const STOP_WAIT_MS = 30_000;
/** From the Stop: a turn (or a turn/start never answered) not over by then restarts the app-server. */
export const STOP_END_MS = 5 * 60_000;

/** Per connection: the threads with a stopped turn that still runs, and its end. */
const ending = new WeakMap<object, Map<string, Promise<unknown>>>();

/** The end of the thread's stopped turn, undefined when none runs. */
export function stoppedTurn(rpc: object, threadId: string): Promise<unknown> | undefined { return ending.get(rpc)?.get(threadId); }

/** Waits for the thread's stopped turn: false when it still runs after STOP_WAIT_MS; rejects when `signal` stops the waiting turn. */
export async function threadFree(rpc: object, threadId: string, signal: AbortSignal): Promise<boolean> {
  const before = stoppedTurn(rpc, threadId);
  if (!before) return true;
  let timer: unknown;
  const late = new Promise<boolean>((resolve) => { timer = realTimers.set(() => resolve(false), STOP_WAIT_MS); });
  try { return await orStopped(Promise.race([before.then(() => true), late]), signal); } finally { realTimers.clear(timer); }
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
  let next: unknown;
  let deadline: unknown;
  let unclose = () => {};
  let resolve!: () => void;
  const ended = new Promise<void>((done) => { resolve = done; });
  const end = () => { over = true; realTimers.clear(next); realTimers.clear(deadline); unlisten(); unclose(); resolve(); };
  const ask = () => {
    next = undefined;
    asks++;
    rpc.request('turn/interrupt', { threadId, turnId }, ASK_MS).catch(() => {
      if (!over && asks < ASKS_MAX) next = realTimers.set(ask, againIn(asks, PACE.stop));
    });
  };
  const unlisten = rpc.onNotification(({ method, params }) => {
    const id = params.threadId === threadId && isRecord(params.turn) ? str(params.turn.id) : undefined;
    if (!id) return;
    if (method === 'turn/completed') {
      completed.add(id);
      if (stopped && id === turnId) end();
    } else if (method === 'turn/started' && id === turnId && next !== undefined) { realTimers.clear(next); ask(); }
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
      const threads = ending.get(rpc) ?? new Map<string, Promise<unknown>>();
      ending.set(rpc, threads);
      const all: Promise<unknown> = Promise.all([threads.get(threadId), ended]).then(() => { if (threads.get(threadId) === all) threads.delete(threadId); });
      threads.set(threadId, all);
      deadline = realTimers.set(() => { realTimers.clear(next); next = undefined; asks = ASKS_MAX; server.recycle('a stopped turn did not end'); }, STOP_END_MS);
      if (typeof turn === 'string') begin(turn);
      else turn.then(begin, (error: unknown) => { if (error instanceof RpcError) end(); }); // Codex refused the turn/start: no turn runs
    },
    leave() { if (!stopped) end(); },
  };
}
