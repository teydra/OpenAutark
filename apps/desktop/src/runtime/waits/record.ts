// One record for everything an agent sleeps on: an alarm clock has only `at`, a wait has a `source`, a wait with a latest
// moment has both. One kv row each, so a restart loses none. A secret stands in it only as its handle (the arguments are kept
// as the agent gave them), and what a source gave is masked before it gets here (the registry does, tools/registry.ts invoke).
// Owns: the row and where it is kept. Never: looks at a source or tells anyone (service.ts, deliver.ts).

import type { WatchSource } from '../../shared/model/tasks.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';

export const WAITS_NS = 'waits';
/** Longest value kept, so that a condition sees the whole of it; a longer one keeps its end, where the news of a log stands. */
export const VALUE_MAX = 400_000;

/** A call of one of the agent's own tools, run again and again – or once, and each line it prints is a value (`listen`). */
export interface WaitSource {
  tool: string;
  args: Record<string, unknown>;
  listen?: true;
  /** A person was asked for it when it was set, and allowed it. */
  asked?: true;
}

export interface Wait {
  id: string;
  agentId: string;
  /** Set by a part: it is the one that is told (splits/commands.ts). */
  splitId?: string;
  taskId?: string;
  conversationId?: string;
  /** The mode and the PC of the turn that set it: its source is called as that turn would call it. */
  mode: string;
  deviceId?: string;
  /** What the agent said to itself. */
  note: string;
  /** When it rings; beside a source the latest moment. */
  at?: number;
  /** The time it was set for, when rounds without any effect moved `at` later (service.ts notBefore). */
  wished?: number;
  /** An alarm that comes again: "daily", "weekdays", "30m" (shared/model/repeat.ts). */
  every?: string;
  source?: WaitSource;
  /** What a task watches (its `when`): the task keeps the setting, this row what was last seen of it (on/tasks.ts). */
  on?: WatchSource;
  /** How often a source is read. */
  everyMs?: number;
  /** The condition as code (when.ts); absent: the value changed, and for a listener every line. */
  when?: string;
  /** Stays after it came. */
  again?: true;
  /** Set by a step for what its `waitFor` could not stay for (go-on.ts). */
  step?: true;
  made: number;
  /** The value last seen, and whether the condition held for it. */
  value?: string;
  held?: boolean;
  /** The exit code its command had at the first look, when it was not 0: that one is no failure. */
  code?: number;
  /** Looks that failed in a row, and when the agent was told of it. */
  fails?: number;
  toldAt?: number;
  /** When it last came and how far apart it comes now; what came closer than that waits in `more` until `holdUntil`. */
  rang?: number;
  gapMs?: number;
  more?: string[];
  missed?: number;
  holdUntil?: number;
}

export function waits(db: Db): Wait[] {
  return new KvRepo(db).list<Wait>(WAITS_NS).flatMap(({ value }) => (value?.id && value.agentId ? [value] : [])).sort((a, b) => a.made - b.made);
}

export const waitsOf = (db: Db, agentId: string, splitId?: string): Wait[] => waits(db).filter((wait) => wait.agentId === agentId && wait.splitId === splitId);

export const waitById = (db: Db, id: string): Wait | undefined => new KvRepo(db).get<Wait>(WAITS_NS, id);

export const keepWait = (db: Db, wait: Wait, now: number): void => new KvRepo(db).set(WAITS_NS, wait.id, wait, now);

export const dropWait = (db: Db, id: string): boolean => new KvRepo(db).delete(WAITS_NS, id);

/** Every so many minutes or hours: a look again and again, not a habit such as "daily". */
export const comesOften = (every: string): boolean => /^\d+\s*[mh]$/.test(every);

/** The end of a long text. */
export const clipEnd = (value: string, max: number): string => (value.length > max ? `…${value.slice(1 - max)}` : value);
