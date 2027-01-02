// The one way a wait reaches its agent, whatever it waited for: the same words, into the turn that runs or as a new turn.
// The wake is written first, under the wait's own key, and the running turn is offered its words (agents/read-wakes.ts): what
// that turn read goes with its end, and what nobody read starts a turn. A part is told as it is of its commands
// (splits/commands.ts). A person's stop or pause holds here as for every wake: it waits in the queue until they let go.
// Owns: that order. Never: decides whether a wait has come (service.ts).

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/splits.ts';
import { isFinished } from '../../shared/model/tasks.ts';
import { SPLIT_TERMINAL } from '../../shared/model/splits.ts';
import { offerWake } from '../agents/read-wakes.ts';
import { KvRepo } from '../store/kv.ts';
import type { Wait } from './record.ts';

export const waitKey = (id: string): string => `wait:${id}`;
/** Which waits have a wake in the queue: a wake row does not tell its key. One row per wait, `<agent> <wait>`. */
const TOLD_NS = 'waits.told';
const DAY_MS = 24 * 60 * 60_000;

/** Writes the wake; the function it returns offers it to the running turn, once the caller's transaction is through.
 *  `goesOn`: the wait stays set and may come again. */
export function deliver(s: RuntimeServices, wait: Wait, text: string, goesOn: boolean): () => void {
  if (wait.splitId && toldPart(s, wait.splitId, wait.id, text, goesOn)) return () => {};
  const task = wait.taskId ? s.tasks.get(wait.taskId) : undefined;
  const open = task && !isFinished(task.status) ? task.id : undefined; // a finished task takes no wake: the agent itself is told
  const place = open ? { taskId: open } : wait.conversationId ? { conversationId: wait.conversationId } : {};
  const key = waitKey(wait.id);
  const note = wait.taskId && !wait.on ? `${text}\n(I set this in ${wait.taskId}.)` : text;
  s.wakes.wake({ agentId: wait.agentId, reason: 'schedule', coalesceKey: key, note, ...place });
  new KvRepo(s.db).set(TOLD_NS, `${wait.agentId} ${wait.id}`, key, s.clock.now());
  return () => offerWake(s, { agentId: wait.agentId, anywhere: true }, key, note, () => true);
}

/** A turn of the agent starts (agents/dispatcher.ts): what came before it and is not its own subject it reads as well, instead
 *  of after it – it may work for an hour. What the turn itself took from the queue is its input already. */
export function offerWaiting(s: RuntimeServices, agentId: string): void {
  try {
    const kv = new KvRepo(s.db);
    for (const { key: row, value: key, updatedAt } of kv.list<string>(TOLD_NS, `${agentId} `)) {
      const note = s.wakes.noteKey?.(agentId, key);
      if (note) offerWake(s, { agentId, anywhere: true }, key, note, () => true);
      else if (s.clock.now() - updatedAt > DAY_MS) kv.delete(TOLD_NS, row); // read; a turn that failed would have put it back by now
    }
  } catch (error) { s.log?.warn('waiting alarms were not offered to the turn that starts; they come after it', { agentId, error: String(error) }); }
}

/** The part that set it reads it; false when that part is over, and then its agent does. */
function toldPart(s: RuntimeServices, splitId: string, id: string, text: string, goesOn: boolean): boolean {
  if (!goesOn) return s.splits?.commandEnded?.(splitId, id, text) ?? false;
  const part = s.splits?.get(splitId);
  if (!part || SPLIT_TERMINAL.includes(part.split.status) || !s.splits?.commandNews) return false;
  s.splits.commandNews(splitId, id, text);
  return true;
}
