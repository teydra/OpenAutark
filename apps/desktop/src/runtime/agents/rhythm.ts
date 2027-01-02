// How often an agent is woken while nothing comes of it: one rhythm for every agent and every mode. Each of its own turns that
// changed nothing makes the next pause longer, 1, 2, 4, 8 … minutes; a turn that changed something, or that a person asked for,
// makes it short again. Whoever wants to wake an agent without news asks here how long to wait: its own alarms and the line of
// Full Autark (agents/go-on.ts). News – a message, or what it waits for – never waits.
// Owns: the count and the pause. Never: wakes an agent or moves an alarm.

import type { RuntimeServices } from '../contracts.ts';
import { isShellCall } from '../engines/call-rules.ts';
import { KvRepo } from '../store/kv.ts';
import { effectful, type ToolUse } from './turn-types.ts';

const NS = 'agents.rhythm';
const MINUTE = 60_000;

/** `empty`: turns in a row that changed nothing; `at`: when the last turn ended. */
interface Rhythm { empty: number; at?: number }

/** How long the next wake without news waits after this many turns in a row that changed nothing. */
export const pauseAfter = (empty: number, max: number): number => (empty < 1 ? 0 : Math.min(max, MINUTE * 2 ** Math.min(empty - 1, 20)));

/** One of its own turns ended: 'moved' it changed something or a person asked for it, 'empty', or 'cut' before its end, which counts as neither. `before`: when the one before ended. */
export function turnCounted(s: Pick<RuntimeServices, 'db' | 'clock'>, agentId: string, how: 'moved' | 'empty' | 'cut'): { empty: number; before?: number } {
  const kv = new KvRepo(s.db);
  const was = kv.get<Rhythm>(NS, agentId) ?? { empty: 0 };
  const at = s.clock.now();
  const empty = how === 'cut' ? was.empty : how === 'moved' ? 0 : was.empty + 1;
  kv.set(NS, agentId, { empty, at } satisfies Rhythm, at);
  return { empty, ...(was.at !== undefined ? { before: was.at } : {}) };
}

/**
 * Whether a turn changed something, for the rhythm. Talk is none: a message, a note, a task touched – or an agent that reports
 * "nothing new" each round would go round without a pause. A command in a turn nobody asked for and no news began (an alarm,
 * the line of Full Autark) counts as a look: what it did cannot be told from outside, and looking is what such turns mostly do.
 */
export const changedSomething = (tools: readonly ToolUse[], reason: string): boolean => tools.some((use) => effectful(use) && (use.native || use.category !== 'think')
  && !((reason === 'schedule' || reason === 'review') && isShellCall(use.name)));
