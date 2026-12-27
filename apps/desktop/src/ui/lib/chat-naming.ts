// A chat as the caller sees it (B-050 K2/K9) – the same for the owner's window, the owner's phones and a
// person's device, where 'human' is always the caller: its title through the shared rule (displayTitle –
// a two-member room is named after the other member; where that knows no name – no stored title and
// nobody else in it, e.g. a default 1:1 whose partner was removed or lost their access – the UI's own
// label "Untitled chat", never a blank), its partner (the one active member besides the caller: the other one of a two-member
// room, or the only member of a room the caller is not in), the other people in it and its quiet second line (the
// partner's role or title, else how many are in it). Plain data, so `.ts` modules and unit tests use it; the picture is
// lib/chat-face.tsx. A task's own thread (its id is the task's, Quests 20.11.2026; marked ConversationSummary.task by the runtime –
// rebuild tasks P1, never the id's form) is named by its task – the title as
// the window's task map holds it now (a quest's to-dos and finished tasks too), else as the PC named it (displayTitle), "Task" while neither is here – as the runtime names it
// (runtime/chat/titles.ts chatTitleFor), never "Untitled chat".
// Owns: these per-viewer views of a chat for the UI. Never: stores or derives stored titles (the runtime does).

import type { ConversationSummary, Member } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { counterpartId, displayTitle } from '../../shared/text/chat-names.ts';
import { knownAgentMap, settings } from './store.ts';
import { externalName, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { peopleMap, peopleRead } from './people.ts';
import { pluginLabel } from './plugin-author.ts';
import { selfIdentity } from './self-identity.ts';
import { taskViews } from './task-map.ts';

type ChatMembers = Pick<ConversationSummary, 'members'>;
type ChatNaming = Pick<ConversationSummary, 'title' | 'titleNamed' | 'settings' | 'members' | 'task' | 'displayTitle'> & { id?: string };

/** Shown for a chat nobody can name (no stored title, nobody else in it). */
export const UNTITLED_CHAT = 'Untitled chat';
/** A task the store holds no copy of – its thread's title, a live run's task. */
export const UNKNOWN_TASK = 'Task';

/** The title of task `id` as the window holds it (a quest's to-do and a finished task too), else undefined. */
export function taskTitle(id: string): string | undefined {
  return taskViews.value.get(id)?.title; // the map, not the open lists: an ended task keeps its name
}

/** A member's display name, undefined when unknown: the caller as the profile button names them, an agent (an archived one too), a person, a plugin ("<title> (plugin)"). */
export function memberName(id: string): string | undefined {
  if (id === HUMAN_ID) return selfIdentity(settings.value?.profile, peopleMap.value.get(HUMAN_ID)).name;
  return knownAgentMap.value.get(id)?.name ?? peopleMap.value.get(id)?.name ?? pluginLabel(id);
}

function activeMembers(chat: ChatMembers): Member[] {
  return chat.members.filter((member) => !member.leftAt);
}

/** The people in the chat besides the caller (no agents, no external members). */
export function otherPeople(chat: ChatMembers): Member[] {
  return activeMembers(chat).filter((member) => member.kind === 'human' && member.memberId !== HUMAN_ID);
}

/** The chat's name for the caller (shared/text/chat-names.ts displayTitle), never empty (see the header). */
export function chatTitle(chat: ChatNaming): string {
  if (chat.id && chat.task) return taskTitle(chat.id) || chat.displayTitle || UNKNOWN_TASK;
  return displayTitle(chat, activeMembers(chat), HUMAN_ID, memberName) || UNTITLED_CHAT;
}

/** The one active member besides the caller (two-member room, or a room of one the caller is not in); else undefined. */
export function chatPartner(chat: ChatMembers): Member | undefined {
  const active = activeMembers(chat);
  const other = counterpartId(active, HUMAN_ID);
  if (other !== undefined) return active.find((member) => member.memberId === other);
  return active.length === 1 && active[0].memberId !== HUMAN_ID ? active[0] : undefined;
}

/** Where a member's picture leads (lib/member-page.ts opens it). */
export interface MemberPage { kind: 'agent' | 'person' | 'plugin'; id: string }

/** The partner's page: an agent's insight, or a person's page – also for a person this device does not know (task 1.1.9); a plugin's is its settings. */
export function partnerPage(partner: Member | undefined): MemberPage | undefined {
  if (!partner) return undefined;
  return { kind: partner.kind === 'agent' ? 'agent' : isPluginAuthor(partner.memberId) ? 'plugin' : 'person', id: partner.memberId };
}

/** A person nobody here names once the people are read: no longer in the company, or never in it on this device. */
export const FORMER_COLLEAGUE = 'Former colleague';
/** The same while the people are not read yet (offline, still loading): they may well be a colleague. */
export const UNKNOWN_PERSON = 'Person';

/** A person's name on their page, in a chat's members and on a line they wrote – also for one this device does not
 *  know (task 1.1.9, 20.12.2026): an outside contact by the label its id ends with, a plugin as memberName has it, anyone
 *  else as "Former colleague". */
export function personLabel(id: string): string {
  const known = memberName(id);
  if (known) return known;
  if (id.startsWith('ext:')) return externalName(id) ?? 'External contact';
  return peopleRead.value ? FORMER_COLLEAGUE : UNKNOWN_PERSON;
}

/** The quiet line under the chat's name: the partner's role (agent) or title (person), else "N agents" / "N members". */
export function chatSubtitle(chat: ChatMembers): string {
  const partner = chatPartner(chat);
  if (partner) return (knownAgentMap.value.get(partner.memberId)?.role ?? peopleMap.value.get(partner.memberId)?.title ?? '').trim();
  const others = activeMembers(chat).filter((member) => member.memberId !== HUMAN_ID);
  if (!others.length) return '';
  return others.every((member) => member.kind === 'agent') ? `${others.length} agents` : `${others.length} members`;
}

/** The composer's empty-field line: "Message <partner or chat>"; in a
 *  task's room "Write in this task…" (rebuild tasks P5, plan §2.5: a line there goes to the task's owner, @name reaches
 *  anyone else in it – the person never picks whom to talk to). */
export function composerPlaceholder(chat: ChatNaming & ChatMembers): string {
  if (chat.task) return 'Write in this task…';
  const partner = chatPartner(chat);
  return `Message ${(partner && memberName(partner.memberId)) || chatTitle(chat)}`;
}
