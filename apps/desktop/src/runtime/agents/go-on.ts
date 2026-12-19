// Full Autark (security/full-autark.ts): a manager's turn that ended is followed by its next one, without anyone writing.
// Not after <idle/> (its own decision to stop), the person's Stop (it rests until a person's line, answer or resume), a
// limit or an error (those wakes go back by themselves, turn-finish.ts waitAfter), in a call or in a split part; and not
// while something is already set to wake it: a due wake, its running parts, a background command. A turn without any
// effect counts; after EMPTY_TURNS in a row nothing more is sent, so it never spins.
// The wake is a plain 'review' one: people's lines run before it, it outlives a restart, and the account, memory and pause
// gates hold it like any other.
// Owns: that decision and its wake. Never: who the mode is for, or the prompt text.

import type { RuntimeServices } from '../contracts.ts';
import { inFullAutark } from '../security/full-autark.ts';
import { KvRepo } from '../store/kv.ts';
import { anyBackground } from '../tools/builtin/command.ts';

const NS = 'full_autark.turns';
const KEY = 'full-autark';
export const EMPTY_TURNS = 3;
export const GO_ON_NOTE = 'Full Autark: my last turn ended, so this one began by itself. I go on with the next step that brings the work forward – open tasks, what is still missing from what I was asked, what the goal needs next. What I already told the person I do not tell again. If I decide to stop, my last line is <idle/>.';

export interface EndedTurn {
  agentId: string;
  conversationId?: string;
  stop: 'done' | 'interrupted' | 'limit' | 'error';
  /** The person pressed Stop. */
  stopped: boolean;
  /** It ended with <idle/>. */
  idle: boolean;
  /** A split part's turn, or one in a call. */
  aside: boolean;
  /** It did something (turn-types.ts effectful). */
  effect: boolean;
  /** A person asked for it: their line, answer or resume. */
  asked: boolean;
}

interface Kept { rests?: boolean; empty?: number }

/** Sends the agent's next turn when the mode asks for one; whether it did. */
export function goOn(s: RuntimeServices, turn: EndedTurn): boolean {
  if (turn.aside || !inFullAutark(s, turn.agentId)) return false;
  const kv = new KvRepo(s.db);
  const now = s.clock.now();
  const keep = (value: Kept) => kv.set(NS, turn.agentId, value, now);
  if (turn.stopped) {
    keep({ rests: true });
    s.wakes.cancelKey?.(turn.agentId, KEY);
    return false;
  }
  if (turn.stop !== 'done') return false;
  const was = kv.get<Kept>(NS, turn.agentId) ?? {};
  if (was.rests && !turn.asked) return false;
  const empty = turn.effect || turn.asked ? 0 : (was.empty ?? 0) + 1;
  keep({ empty });
  if (turn.idle || empty >= EMPTY_TURNS || wakesAnyway(s, turn.agentId, now)) return false;
  s.wakes.wake({ agentId: turn.agentId, reason: 'review', coalesceKey: KEY, note: GO_ON_NOTE, ...(turn.conversationId ? { conversationId: turn.conversationId } : {}) });
  return true;
}

/** Something due or running wakes it as it is; that turn's end comes back here. */
function wakesAnyway(s: RuntimeServices, agentId: string, now: number): boolean {
  return s.wakes.list(agentId).some((wake) => wake.claimedAt === undefined && wake.dueAt <= now)
    || (s.dispatcher?.activity() ?? []).some((run) => run.agentId === agentId && run.split !== undefined)
    || anyBackground(agentId);
}
