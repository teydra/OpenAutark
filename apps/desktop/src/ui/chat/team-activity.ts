// What "Team activity" shows, and in which part (owner 26.12.2026: the agents' work on one feature is one chat, not many small
// 1:1s): on top agent-only rooms – a feature's room (a task's room two or more agents write in,
// ConversationSummary.shared) and the agent-only chats that are no pair, such as one for planning. Direct messages between two
// agents wait below in a fold of their own; one placed under a chat of the top part (settings.parentId) stays under it.
// Owns: that split. Never: orders or nests rows (list-order.ts), reads the store, or decides which chats are agent-only
// (shared/text/chat-sections.ts).

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { listSection } from './archive.ts';
import { isTaskRoom } from './threads.ts';

type TeamChat = Pick<ConversationSummary, 'id' | 'titleNamed' | 'task' | 'shared' | 'archivedAt' | 'settings' | 'members'>;

/** A task's room that is a row of Team activity: only agents are in it and two or more wrote there. */
export const isFeatureRoom = (chat: Pick<ConversationSummary, 'task' | 'shared' | 'archivedAt' | 'settings' | 'members'>): boolean =>
  isTaskRoom(chat) && chat.shared === true && listSection(chat) === 'team';

/** A named group stays a room even with only two agents. Old unnamed pairs have no direct marker. */
const isPair = (chat: TeamChat): boolean => !isTaskRoom(chat)
  && (chat.settings.direct === true || (!chat.titleNamed && chat.members.filter((member) => !member.leftAt).length === 2));

/** The chats of Team activity out of `chats`, in the order given: the shared rooms, and the pairs that go below them – without a shared room the pairs are the rows themselves. */
export function teamActivity<C extends TeamChat>(chats: readonly C[]): { rooms: C[]; pairs: C[] } {
  const team = chats.filter((chat) => (isTaskRoom(chat) ? isFeatureRoom(chat) : listSection(chat) === 'team'));
  const shared = new Set(team.filter((chat) => !isPair(chat)).map((chat) => chat.id));
  if (!shared.size) return { rooms: team, pairs: [] };
  const below = (chat: C): boolean => isPair(chat) && !(chat.settings.parentId !== undefined && shared.has(chat.settings.parentId));
  return { rooms: team.filter((chat) => !below(chat)), pairs: team.filter(below) };
}
