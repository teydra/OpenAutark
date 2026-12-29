// A turn that no longer starts by itself, because the app stopped in the middle of it again and again (turn-cuts.ts, to-do
// 3.1.37). Its wakes stay in the queue with everything they carry and a due time no clock reaches (wakes/queue.ts HELD_AT),
// so nothing of it is lost. The person reads one line about it, with one tap that takes it up again (messages.retry on that
// line); a new line of a person in that chat does the same, and so does whatever a person or a colleague sends that agent
// about the same chat, task or event (wakes/queue.ts wake).
// The line stands in the chat it is about – or, where no person reads that one (a room of agents, an event without a chat),
// in the person's 1:1 with the agent, and names what it is about. It is the app's own line: an agent's would count as the
// agent having read the chat.
// One rule for the lines, as for the away lines (dispatch-wait-lines.ts): settleHeld compares them (kv 'held-lines', one per
// agent and work, the message's id) with what is held now, writes what is missing and takes away what is over. A held line of
// a chat that another turn has answered meanwhile is over too.
// Owns: that line and taking the work up again. Never: counts cuts, runs a turn, or touches a wake that is not held.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import type { Message } from '../../shared/model/chat.ts';
import { isPaused } from '../../shared/model/tasks.ts';
import { heldOf, type HeldTurn } from '../../shared/model/held-turn.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/numbers.ts';
import type { Wake } from '../contracts/wakes.ts';
import { findOrCreateDirect } from '../chat/direct.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { KvRepo } from '../store/kv.ts';
import { roomOf } from '../tasks/thread.ts';
import { rankOf } from '../wakes/rank.ts';
import { goOn } from './team-rest.ts';
import { AUTOMATIC_REASONS, groupWakes, isStaleMessageGroup, wakeIds, type WakeGroup } from './dispatch-groups.ts';
import { hasPerson } from './dispatch-steer.ts';

const NS = 'held-lines';
type HeldDeps = Pick<RuntimeServices, 'db' | 'chats' | 'wakes' | 'clock' | 'org' | 'tasks'> & Partial<Pick<RuntimeServices, 'log' | 'people' | 'numbers'>>;

/** In the chat itself; `name`: the agent. */
export const heldText = (name: string): string => `Autark kept stopping while ${name} was working on this, so ${name} has paused it. Nothing is lost: take it up again, or write a new message here.`;
/** In the person's 1:1 with the agent, for work in a place they do not read. */
export const heldElsewhereText = (name: string, what: string): string => `Autark kept stopping while ${name} was working on ${what}, so ${name} has paused it. Nothing is lost: take it up again when you like.`;

/** Held work no turn would do any more: a chat another turn has answered, or a look at a task that is no longer the agent's to do. */
function over(s: HeldDeps, agentId: string, group: WakeGroup): boolean {
  if (!group.taskId) return isStaleMessageGroup(s.chats, agentId, group);
  if (group.wakes.every((wake) => AUTOMATIC_REASONS.has(wake.reason))) return true;
  const task = s.tasks.get(group.taskId);
  return !task || (isPaused(task) && group.wakes.every((wake) => rankOf(wake.reason) > 0));
}

/** Writes the line about `group` where a person reads it; its message id. */
function write(s: HeldDeps, agentId: string, name: string, group: WakeGroup): string {
  const task = group.taskId ? s.tasks.get(group.taskId) : undefined;
  const chat = group.conversationId ?? (task ? roomOf(task) : undefined);
  const here = chat !== undefined && hasPerson(s, chat);
  const title = task?.title ?? (chat === undefined ? group.origin?.label : s.chats.get(chat)?.title);
  const held: HeldTurn = {
    agentId, ...(group.conversationId ? { conversationId: group.conversationId } : {}), ...(group.taskId ? { taskId: group.taskId } : {}),
    ...(!group.conversationId && !group.taskId && group.origin ? { source: group.origin.source, label: group.origin.label } : {}),
  };
  const text = here ? heldText(name) : heldElsewhereText(name, title ? `“${excerpt(title, 60)}”` : 'something in the background');
  return s.chats.status(here ? chat : findOrCreateDirect(s, HUMAN_ID, agentId), { type: 'note', text, details: { held } }).id;
}

const lineKey = (agentId: string, group: WakeGroup): string =>
  [agentId, group.conversationId ?? '', group.taskId ?? '', group.conversationId || group.taskId ? '' : group.origin?.source ?? ''].join('\u0000');

/** The one rule for the lines (see the header): at the start, when a turn begins or ends, and when something is taken up. */
export function settleHeld(s: HeldDeps): void {
  if (!s.db || !s.wakes.held) return;
  try {
    const kv = new KvRepo(s.db);
    const byAgent = new Map<string, Wake[]>();
    for (const wake of s.wakes.held()) byAgent.set(wake.agentId, [...byAgent.get(wake.agentId) ?? [], wake]);
    const open = new Map<string, { agentId: string; name: string; group: WakeGroup }>();
    for (const [agentId, wakes] of byAgent) {
      const agent = s.org.get(agentId);
      if (!agent || agent.archivedAt !== undefined) continue;
      for (const group of groupWakes(wakes)) {
        if (over(s, agentId, group)) s.wakes.done(wakeIds([group]));
        else open.set(lineKey(agentId, group), { agentId, name: agent.name, group });
      }
    }
    for (const { key, value } of kv.list<{ messageId: string }>(NS)) {
      if (open.delete(key)) continue; // it has its line
      kv.delete(NS, key);
      takeAway(s, value.messageId);
    }
    for (const [key, { agentId, name, group }] of open) kv.set(NS, key, { messageId: write(s, agentId, name, group) }, s.clock.now());
  } catch (error) {
    s.log?.warn('held turns: lines not settled', { error: String(error) });
  }
}

function takeAway(s: HeldDeps, messageId: string): void {
  try { if (s.chats.message(messageId)) s.chats.removeMessage(messageId, SYSTEM_ID); } catch { /* the person removed it already */ }
}

/** A person wrote in this chat: whatever is held there goes on, whoever's it is. */
export function wroteIn(s: Omit<HeldDeps, 'org' | 'tasks'> & Partial<Pick<HeldDeps, 'org' | 'tasks'>>, conversationId: string): void {
  s.wakes.takeUp?.(undefined, { conversationId });
  if (s.org && s.tasks) settleHeld(s as HeldDeps);
}

/** The tap on the line. False: `message` is no such line. */
export function takeUpHeld(s: RuntimeServices, message: Message, by: string): boolean {
  const held = heldOf(message);
  if (!held) return false;
  const { agentId, conversationId, taskId } = held;
  const agent = s.org.get(agentId);
  if (!agent || agent.archivedAt !== undefined) throw new WorkforceError('conflict', 'This agent is archived.', { details: { agentId } });
  goOn(s, [agentId]);
  const freed = s.wakes.takeUp?.(agentId, held) ?? 0;
  // The agent works on another PC, and that one holds the work: a wake of the same chat, task or event goes there and frees it.
  if (!freed && homeElsewhere(s, agentId)) {
    s.wakes.wake({
      agentId, reason: 'manual', conversationId, taskId, note: `${by} asked me to take this up again: the app kept stopping while I worked on it.`,
      ...(held.source ? { origin: { source: held.source, label: held.label ?? held.source } } : {}), coalesceKey: `retry:${message.id}`,
    });
    return true; // the line goes with the work, on that PC
  }
  settleHeld(s);
  takeAway(s, message.id); // also one that no record knows any more
  return true;
}
