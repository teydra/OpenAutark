// What an agent reads of a part that stays with a task or chat (splits/stays.ts), in one place for every text that says so:
// agents.split_tell, the held line of chat.send and of a voice message, the part's own section and "My parts"
// (split-section.ts), "My chats" (chat-overview.ts) and a quest's thread (quest-text.ts).
// Owns: these words, and which part a place belongs to. Never: writes a stay or decides who gets a line.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { SPLIT_TERMINAL, type SplitGroupView, type SplitView } from '../../shared/model/splits.ts';
import { displayTitle, excerpt } from '../../shared/text/chat-names.ts';
import { said } from '../../shared/text/plugin-label.ts';
import { stayIn, stays, type Stay } from '../splits/stays.ts';
import { roomMaker } from './plugin-lines.ts';
import { dayName, profileZone } from './time.ts';

export type StayServices = Pick<RuntimeServices, 'splits'> & Partial<Pick<RuntimeServices, 'db' | 'chats' | 'tasks' | 'org' | 'people' | 'settings' | 'clock'>>;

/** A part at work that has a place, as the split service shows it. */
export interface StayingPart { stay: Stay; split: SplitView; group: SplitGroupView }

function partOf(services: StayServices, stay: Stay | undefined): StayingPart | undefined {
  const found = stay && services.splits?.get(stay.splitId);
  return found && !SPLIT_TERMINAL.includes(found.split.status) ? { stay, ...found } : undefined;
}

/** The part of this agent that stays in the chat; undefined: none does. */
export const partIn = (services: StayServices, agentId: string, conversationId: string): StayingPart | undefined =>
  (services.db && services.splits ? partOf(services, stayIn(services.db, agentId, conversationId)) : undefined);

/** Every part of this agent that stays somewhere. */
export const stayingParts = (services: StayServices, agentId: string): StayingPart[] =>
  (services.db && services.splits ? stays(services.db, agentId).flatMap((stay) => partOf(services, stay) ?? []) : []);

/** A chat's title as this agent sees it (shared/text/chat-names.ts displayTitle; a task's own thread by its task); 'another chat' when it cannot be read. */
export function chatTitle(services: Omit<StayServices, 'splits'>, agentId: string, conversationId: string): string {
  try {
    const task = services.tasks?.get(conversationId); // a task's room: a task has its id
    if (task) return task.title;
    const chat = services.chats?.get(conversationId);
    if (!chat) return 'another chat';
    const human = (() => { try { return services.settings?.get().profile.name?.trim() || 'the CEO'; } catch { return 'the CEO'; } })();
    const nameOf = (id: string) => (id === HUMAN_ID ? human : services.org?.get(id)?.name ?? services.people?.get(id)?.name);
    const members = (services.chats?.members(conversationId) ?? []).filter((member) => !member.leftAt);
    return displayTitle(chat, members, agentId, nameOf) || 'Untitled chat';
  } catch {
    return 'another chat';
  }
}

/**
 * The place of a part: “Backups” (3.1.2). A to-do has its quest's room, so whoever stays with one gets the lines about the
 * others too, and reads that here: “Write the report” (3.1.4) in the one room of its quest “Reports” (3.1.2).
 */
export function placeText(services: StayServices, agentId: string, conversationId: string, taskId = conversationId): string {
  const named = (id: string) => {
    const title = chatTitle(services, agentId, id);
    const maker = roomMaker(services, id); // a plugin's title says whose words it holds
    return `${maker ? said(maker, title, 80) : `“${excerpt(title, 80)}”`} (${id})`;
  };
  return taskId === conversationId ? named(conversationId) : `${named(taskId)} in the one room of its quest ${named(conversationId)}`;
}

/** Where a part stays and since when: “Backups” (3.1.2) since Fri 25 Dec. */
export function staysSince(services: StayServices, stay: Stay): string {
  let zone: string | undefined;
  try { zone = services.settings && profileZone({ settings: services.settings }); } catch { zone = undefined; }
  return `${placeText(services, stay.agentId, stay.conversationId, stay.taskId)} since ${dayName(stay.since, zone, services.clock?.now() ?? stay.since)}`;
}

/** "part #2 “Backups” (group spg_1)" – the group too, because agents.split_tell takes this thread's newest without it. */
export const partName = (part: StayingPart): string => `part #${part.split.idx} “${excerpt(part.split.title, 80)}” (group ${part.group.id})`;

/** In the main part's overviews, in place of the lines the part reads there itself. */
export const staysHere = (title: string): string => `part “${excerpt(title, 80)}” stays here`;

/** What a part reads the moment it gets a place, by its own call or its origin's. */
export const staysFromNow = (place: string): string =>
  `I stay with ${place} from now on: new lines there come to me, and my answer goes out with chat.send. When a turn is over I rest until something new comes.`;
/** … and the moment it lets go of it. */
export const STAYS_NOWHERE = 'I stay nowhere now: new lines there go to my origin.';

/** The newest line this part itself wrote in its place (the main part writes there under the same name: its run tells them apart). */
export function lastSaid(services: StayServices, stay: Stay): string | undefined {
  return services.db?.get<{ body: string }>(
    `SELECT m.body FROM messages m JOIN runs r ON r.id = m.run_id
      WHERE m.conversation_id = ? AND m.author_id = ? AND r.split_id = ? ORDER BY m.seq DESC LIMIT 1`,
    [stay.conversationId, stay.agentId, stay.splitId])?.body.trim() || undefined;
}
