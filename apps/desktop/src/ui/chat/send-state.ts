// The send state of a person's line written while an agent works (redesign PR 5, DESIGN.md §2.4-B, copied from
// OpenClaw's queue row as a state, not a queue): "Wird gleich berücksichtigt" while the agent it is for is still in the
// turn that was running when the line went out, then "Berücksichtigt" once the receipt says 'seen' – the agent had the
// line in a model call (receipts.ts: its member cursor reached the line). No new backend: the running runs
// (lib/working.ts runsIn) and the receipt are all it reads. A line sent while nobody worked keeps its plain ticks; a
// line whose turn ended without reading it (stopped, or the agent runs on another PC) shows nothing more – never a
// guess. "Berücksichtigt" shows only for lines this window saw waiting (`waited`), so an old chat is not full of it.
// Owns: that rule and the window's memory of waiting lines. Never: draws (MessageItem.tsx) or decides a receipt.

import type { Message } from '../../shared/model/chat.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { Receipt } from './receipts.ts';

export type SendState = { state: 'pending' | 'done'; agentId: string };

type Line = Pick<Message, 'id' | 'createdAt' | 'mentions'>;
type Run = Pick<AgentActivity, 'agentId' | 'startedAt'>;

/** The lines this window showed as waiting, with the agent they waited for (a line once seen waiting may say "Berücksichtigt"). */
const waitedLines = new Map<string, string>();

/**
 * The send state of an own, stored line (`receipt` set – receipts.ts gives none to other lines) while `runs` work for
 * its chat. `waited`: the window's memory (tests pass their own).
 */
export function sendStateFor(line: Line, receipt: Receipt | undefined, runs: readonly Run[], waited: Map<string, string> = waitedLines): SendState | undefined {
  if (!receipt) return undefined;
  const before = waited.get(line.id);
  if (receipt === 'seen') return before ? { state: 'done', agentId: before } : undefined;
  // An agent it is for (named, or any agent of the chat when it names none) is at work: in the turn that ran when the line
  // went out, or – once it waited – in the next one, which takes it in.
  const run = runs.find((item) => (!line.mentions.length || line.mentions.includes(item.agentId)) && (item.startedAt <= line.createdAt || before === item.agentId));
  if (!run) return undefined;
  waited.set(line.id, run.agentId);
  return { state: 'pending', agentId: run.agentId };
}
