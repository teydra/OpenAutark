// The chat list's order (ChatList.tsx, each section): pinned first, then by the last message (a chat
// without one by its creation), newest first. B-050 K1, Nachtrag Runde 4: the owner's default 1:1 with every
// agent exists from the hire on (runtime/chat/direct.ts keepOwnerDirects), so one that is still empty waits
// below every chat with a line – newest first, then by name – instead of pushing real conversations down
// (the start-up backfill makes many at once; agents may hire sub-agents). It moves up with its first line.
// The other lists of chats by activity – an agent page's Chats and Team chats (ui/team/model.ts) and the
// New task chat picker (ui/tasks/CreateTask.tsx) – use the same rule without the pins (`byActivity`).
// B-078: nestChats puts sub-chats under their parent (one level) and leaves threads out. F24 (owner 16.11.2026): the
// list follows the org – the person's 1:1 with an agent that reports to another agent sits under the 1:1 with its
// top-most agent manager that the list holds (orgParent; one level, so a deeper org gathers under its top manager); a
// chat's own parent (settings.parentId, set by the person or the AI with chat.update parentId) wins, so a group stays at
// the level the AI gave it whoever joins later.
// Owns: that order and nesting. Never: reads the store, decides sections (archive.ts) or names chats (lib/chat-face.tsx).

import { directPair, type ConversationSettings, type ConversationSummary } from '../../shared/model/chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isThread } from './threads.ts';

type Active = Pick<ConversationSummary, 'settings' | 'lastMessageAt' | 'createdAt'>;
type Ordered = Active & Pick<ConversationSummary, 'pinned'>;

/** A default 1:1 nobody has written in yet. */
export function emptyDirect(chat: Pick<ConversationSummary, 'settings' | 'lastMessageAt'>): boolean {
  return chat.settings.direct === true && chat.lastMessageAt === undefined;
}

/** Sort comparator: chats with a line by their last one (else their creation), newest first; empty default 1:1s after them. */
export function byActivity(a: Active, b: Active): number {
  return Number(emptyDirect(a)) - Number(emptyDirect(b))
    || (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt);
}

/**
 * The list in its order; `nameOf` (the name the row shows) settles chats made at the same moment. A parent ranks by the
 * newest line of itself or of any sub-chat below it (liftedActivity), so a sub-chat's new line lifts its group's row.
 */
export function orderChats<C extends Ordered & Placed>(list: readonly C[], nameOf: (chat: C) => string = () => '', agents?: ReadonlyMap<string, OrgAgent>): C[] {
  const lifted = liftedActivity(list, agents);
  const keyed = list.map((chat) => ({ chat, key: { ...chat, lastMessageAt: lifted.get(chat.id) } }));
  keyed.sort((a, b) => Number(b.chat.pinned) - Number(a.chat.pinned)
    || byActivity(a.key, b.key)
    || nameOf(a.chat).localeCompare(nameOf(b.chat)));
  return keyed.map((entry) => entry.chat);
}

/** Each chat's newest line counted with its sub-chats' (transitively, as nestChats places them); undefined: no line at all. */
export function liftedActivity<C extends Placed & Pick<Active, 'lastMessageAt'>>(list: readonly C[], agents?: ReadonlyMap<string, OrgAgent>): Map<string, number | undefined> {
  const rows = list.filter((chat) => !isThread(chat));
  const parentOf = parentsIn(rows, agents);
  const byId = new Map(rows.map((chat) => [chat.id, chat]));
  const lifted = new Map(rows.map((chat) => [chat.id, chat.lastMessageAt]));
  for (const chat of rows) {
    if (chat.lastMessageAt === undefined) continue;
    const seen = new Set([chat.id]);
    for (let parent = parentOf(chat); parent !== undefined && !seen.has(parent); parent = parentOf(byId.get(parent)!)) {
      seen.add(parent);
      const above = lifted.get(parent);
      if (above === undefined || above < chat.lastMessageAt) lifted.set(parent, chat.lastMessageAt);
    }
  }
  return lifted;
}

/** B-078: one top row of a list section and the sub-chats listed under it (in the section's order). */
export interface ChatNode<C> { chat: C; children: C[] }

type Placed = { id: string; settings: { parentId?: string; anchorId?: string }; members?: ReadonlyArray<{ memberId: string; leftAt?: number }> };
type OrgAgent = Pick<Agent, 'id' | 'managerId'>;

/** The agent of the person's default 1:1 (K1 directPair), undefined for every other chat. */
export function directAgent(chat: Placed, agents: ReadonlyMap<string, OrgAgent>): string | undefined {
  const pair = directPair(chat.settings as ConversationSettings, (chat.members ?? []).filter((member) => !member.leftAt));
  if (!pair?.includes(HUMAN_ID)) return undefined;
  const other = pair.find((id) => id !== HUMAN_ID);
  return other !== undefined && agents.has(other) ? other : undefined;
}

/**
 * F24: where a chat sits in the list – its own parent (settings.parentId) first; else, for the person's 1:1 with an
 * agent, the 1:1 with its top-most agent manager among `directs` (agent id → its 1:1's id in this list); undefined:
 * a top row. Managers are walked up through agents only (a person or the owner ends the chain), each once.
 */
export function orgParent(chat: Placed, agents: ReadonlyMap<string, OrgAgent>, directs: ReadonlyMap<string, string>): string | undefined {
  if (chat.settings.parentId !== undefined) return chat.settings.parentId;
  const agentId = directAgent(chat, agents);
  if (!agentId) return undefined;
  let parent: string | undefined;
  const seen = new Set([agentId]);
  for (let manager = agents.get(agentId)?.managerId; manager && agents.has(manager) && !seen.has(manager); manager = agents.get(manager)?.managerId) {
    seen.add(manager);
    parent = directs.get(manager) ?? parent;
  }
  return parent;
}

/**
 * B-078: a section's ordered chats as a one-level tree – threads (a message's or a task's, threads.ts) are never rows; a sub-chat goes
 * under its parent when that parent is a top row of the same list, else it stays a top row itself (a parent elsewhere,
 * filtered out by a search, or an older deeper chain), so no chat ever drops out of the list. F24: with the org's
 * agents (active ones), the person's 1:1s with sub-agents go under their top manager's 1:1 too (orgParent), and a
 * chat placed under such a 1:1 goes where that 1:1 went (one level: into its top manager's group).
 */
/** Where each chat of `rows` is placed: the id of its parent within `rows` (as nestChats nests it), undefined for a top row. */
function parentsIn<C extends Placed>(rows: readonly C[], agents?: ReadonlyMap<string, OrgAgent>): (chat: C) => string | undefined {
  const ids = new Set(rows.map((chat) => chat.id));
  const directs = new Map<string, string>();
  if (agents) for (const chat of rows) { const agentId = directAgent(chat, agents); if (agentId && !directs.has(agentId)) directs.set(agentId, chat.id); }
  const byId = new Map(rows.map((chat) => [chat.id, chat]));
  const placed = (chat: C) => (agents ? orgParent(chat, agents, directs) : chat.settings.parentId);
  const parentOf = (chat: C) => {
    const parent = placed(chat);
    const above = parent !== undefined ? byId.get(parent) : undefined;
    return above && above.settings.parentId === undefined ? placed(above) ?? parent : parent; // under a 1:1 the org nested
  };
  return (chat) => { const parent = parentOf(chat); return parent !== undefined && parent !== chat.id && ids.has(parent) ? parent : undefined; };
}

export function nestChats<C extends Placed>(ordered: readonly C[], agents?: ReadonlyMap<string, OrgAgent>): ChatNode<C>[] {
  const rows = ordered.filter((chat) => !isThread(chat));
  const parentOf = parentsIn(rows, agents);
  const under = (chat: C) => parentOf(chat) !== undefined;
  const tops = new Set(rows.filter((chat) => !under(chat)).map((chat) => chat.id));
  const nodes = new Map<string, ChatNode<C>>();
  const out: ChatNode<C>[] = [];
  for (const chat of rows) {
    if (under(chat) && tops.has(parentOf(chat)!)) continue;
    const node = { chat, children: [] as C[] };
    nodes.set(chat.id, node);
    out.push(node);
  }
  for (const chat of rows) if (under(chat) && tops.has(parentOf(chat)!)) nodes.get(parentOf(chat)!)!.children.push(chat);
  return out;
}
