// An agent sleeps: nothing runs for it until something wakes it. One state for every mode and every way into it: it chose so
// (wake.me {sleep: true}), or its turn ended and that alone lets it sleep (agents/go-on.ts). Whatever wakes it ends it: its next
// turn (agents/turn.ts), or words that still reach the running one (agents/dispatch-steer.ts). Kept in the database, so a
// restart changes nothing.
//   By which run – a turn's end asks whether that turn chose sleep; an older sleep, or one of a turn in a call, is not its answer.
//   Not over a message that did not go out – the send and the sleep may stand in one step, in either order: the sleep is
//   taken back, or not taken once (`notSent`, `missedSend`).
// Owns: the state. Never: what wakes an agent (waits/deliver.ts, wakes/), or whether a turn's end is sleep.

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

type Store = Pick<RuntimeServices, 'db' | 'clock'>;

const NS = 'agents.asleep';

/** `by`: the run that chose it. */
export interface Sleep { since: number; by?: string }

export const sleepOf = (s: Pick<Store, 'db'>, agentId: string): Sleep | undefined => new KvRepo(s.db).get<Sleep>(NS, agentId);

export function fallAsleep(s: Store, agentId: string, by?: string): void {
  const since = s.clock.now();
  new KvRepo(s.db).set(NS, agentId, { since, ...(by ? { by } : {}) } satisfies Sleep, since);
}

/** Awake again; with `by` only from the sleep that run chose. Whether it slept. */
export function wakeUp(s: Pick<Store, 'db'>, agentId: string, by?: string): boolean {
  const kv = new KvRepo(s.db);
  const sleep = kv.get<Sleep>(NS, agentId);
  if (!sleep || (by !== undefined && sleep.by !== by)) return false;
  return kv.delete(NS, agentId);
}

/** Runs whose last message did not go out and that have not been told so at a sleep yet. */
const missed = new Set<string>();
const RUNS = 200;

/** A message of this run did not go out: it stays awake. Whether it had chosen sleep already: the send's own result says so then, and the next sleep counts. */
export function notSent(s: Pick<Store, 'db'>, agentId: string, runId: string): boolean {
  missed.delete(runId);
  if (wakeUp(s, agentId, runId)) return true;
  missed.add(runId);
  while (missed.size > RUNS) missed.delete(missed.values().next().value!);
  return false;
}

/** Its last message did not go out (taken: the next sleep is its decision); also called once one went out. */
export const missedSend = (runId: string): boolean => missed.delete(runId);
