// Ends a stopped Codex turn, also one not active yet, and holds the thread's next turn until it is over. Measured 23.12.2026
// with codex 0.180.0: Codex answers turn/start before the turn is active (median 9 ms, up to 1.2 s) and refuses
// turn/interrupt until then with "no active turn to interrupt"; sent once, 117 of 306 early Stops were lost and those turns
// ran on unseen. So such a refusal is asked again: at the turn's turn/started, else after PACE.stop, until Codex accepts, the
// turn has completed, the connection is closed or ASKS_MAX is reached. And a turn/start sent while a turn still runs joins
// that turn (same id): the person's next message was cut with the stopped one. So it waits here first (threadFree).
// It listens on the connection itself, because a turn stopped before turn/start answered has no handler any more.
// Owns: these asks, their timer (it never keeps the process alive) and which threads still end a stopped turn.
// Never: ends the caller's wait (turn.ts does) or a process.

import { PACE, againIn } from '../../../shared/flow/again.ts';
import { realTimers } from '../../flow/timers.ts';
import { isRecord, str } from '../shared.ts';
import { orStopped } from './helper-thread.ts';
import { RpcError, type RpcClient } from './rpc.ts';

type Rpc = Pick<RpcClient, 'request' | 'onNotification'>;

/** About a minute of asking at PACE.stop. */
export const ASKS_MAX = 125;

/** Codex's words while the turn is not active yet: none runs, or the thread's turn before it still does. */
const NOT_ACTIVE = /no active turn|expected active turn id/i;

/** Per connection: the threads with a stopped turn that still runs, and its end. */
const ending = new WeakMap<Rpc, Map<string, Promise<unknown>>>();

/** `turn`: its id, or that of a turn/start still open. */
export function interruptTurn(rpc: Rpc, threadId: string, turn: string | Promise<string | undefined>): void {
  const threads = ending.get(rpc) ?? new Map<string, Promise<unknown>>();
  ending.set(rpc, threads);
  const all: Promise<unknown> = Promise.all([threads.get(threadId), untilOver(rpc, threadId, turn)])
    .then(() => { if (threads.get(threadId) === all) threads.delete(threadId); });
  threads.set(threadId, all);
}

/** Waits until no stopped turn runs on the thread any more; false when `signal` stops the waiting turn itself. */
export async function threadFree(rpc: Rpc, threadId: string, signal: AbortSignal): Promise<boolean> {
  const before = ending.get(rpc)?.get(threadId);
  if (before) await orStopped(before, signal).catch(() => undefined);
  return !signal.aborted;
}

function untilOver(rpc: Rpc, threadId: string, turn: string | Promise<string | undefined>): Promise<void> {
  return new Promise((resolve) => {
    const completed = new Set<unknown>(); // a turn can be over before its id is read
    let turnId: string | undefined;
    let asks = 0;
    let over = false;
    let timer: unknown;
    const end = () => { over = true; realTimers.clear(timer); unlisten(); resolve(); };
    const ask = () => {
      timer = undefined;
      asks++;
      // No timer: Codex answers an accepted interrupt only once the turn has ended, which took minutes on a starved PC.
      rpc.request('turn/interrupt', { threadId, turnId }, 0).then(end, (error: unknown) => {
        if (over) return;
        if (!(error instanceof RpcError) || !NOT_ACTIVE.test(error.message) || asks >= ASKS_MAX) return end();
        timer = realTimers.set(ask, againIn(asks, PACE.stop));
      });
    };
    const unlisten = rpc.onNotification(({ method, params }) => {
      const id = isRecord(params.turn) ? str(params.turn.id) : undefined;
      if (!id) return;
      if (method === 'turn/completed') {
        completed.add(id);
        if (id === turnId) end();
      } else if (method === 'turn/started' && id === turnId && timer !== undefined) { realTimers.clear(timer); ask(); }
    });
    const begin = (id: string | undefined) => { turnId = id; if (!id || completed.has(id)) end(); else ask(); };
    if (typeof turn === 'string') begin(turn);
    else turn.then(begin, end);
  });
}
