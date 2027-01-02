// 25.12.2026 (6.1.39): what an agent's own turn reads of a wake that still waits – how its background command or cloud job
// ended – must not come again in a turn of its own. It reads it by a call (readWake) or is told at its next step (offerWake).
// The wake itself stays until that turn is done (turn-finish.ts, settleRead): a turn that fails, is stopped or dies with
// Autark may have lost what it read, and then the wake brings it, as if nobody had read it. A part has its own way to the
// same end (splits/commands.ts, given).
// Owns: which words of waiting wakes a turn has read. Never: takes a wake from a turn that ended in any other way, or a word
// that is newer than the one that was read.

import type { RuntimeServices } from '../contracts.ts';
import type { ToolContext } from '../tools/types.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { foldedSince } from './compact.ts';
import type { TurnControl } from './turn-types.ts';
import { letGo } from '../waits/let-go.ts';

/** Offers `note`, which stands in the wake under `key`, to the agent's own turn when it works on this very task or chat now: it
 *  reads it at its next step. `holds`: it is still what there is to say. A turn on other work is left alone – unless `anywhere`:
 *  what the agent itself set to be told of (waits/deliver.ts), and then the turn does not stay with a running call first –, and one that compacted would not remember it, also when it did
 *  so between the offer and the reading: there the wake brings it. */
export function offerWake(s: RuntimeServices, to: { agentId: string; taskId?: string; conversationId?: string; anywhere?: true }, key: string, note: string, holds: () => boolean): void {
  const lost = (reason: unknown) => s.log?.debug('the note of a wake did not reach the running turn; the wake brings it', { agentId: to.agentId, key, error: String(reason) });
  try {
    const turn = s.dispatcher?.activity?.().find((item) => item.agentId === to.agentId && !item.split);
    const here = turn && (to.taskId ? turn.taskId === to.taskId : to.conversationId && !turn.taskId && turn.conversationId === to.conversationId);
    if (!turn || !(to.anywhere || here)) return;
    const read = () => s.dispatcher.wakesRead?.(turn.runId);
    const unread = () => holds() && s.wakes.hasKey?.(to.agentId, key) !== false && read()?.get(key) !== note && !foldedSince(s.db, to.agentId, MAIN_THREAD, turn.startedAt);
    s.dispatcher.tell?.(to.agentId, turn.runId, () => (unread() ? note : ''), undefined, () => {
      if (!unread()) return undefined;
      read()?.set(key, note);
      return () => { if (read()?.get(key) === note) read()?.delete(key); };
    }).then((how) => { if (to.anywhere && how === 'all') letGo(turn.runId); }).catch(lost);
  } catch (reason) { lost(reason); }
}

/** For a call of the agent's own turn that reads it now: the note of the wake that waits under `key`; undefined when none does,
 *  and for a part, whose origin has not read it then. */
export function readWake(ctx: Pick<ToolContext, 'agent' | 'runId' | 'split' | 'services'>, key: string): string | undefined {
  if (!ctx.agent || ctx.split) return undefined;
  const note = ctx.services.wakes?.noteKey?.(ctx.agent.id, key);
  if (note) ctx.services.dispatcher?.wakesRead?.(ctx.runId)?.set(key, note);
  return note;
}

/** The turn is done: the wakes whose word it read go. Before anything looks at what still waits for the agent. */
export function settleRead(s: Pick<RuntimeServices, 'wakes' | 'log'>, agentId: string, control: Pick<TurnControl, 'wakesRead'>): void {
  for (const [key, note] of control.wakesRead ?? []) {
    try { s.wakes.readKey?.(agentId, key, note); } catch (error) { s.log?.warn('a wake that was read stays; its note comes again', { agentId, key, error: String(error) }); }
  }
}
