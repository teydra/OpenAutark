// Creating a conversation, split from chat/service.ts (C2, to make room there): the title (the
// given one, else none – B-050 K2: every viewer sees the other members' names), the space (given, else the first agent's), the lead
// (chat/lead.ts pickLead: the explicit choice, else by rule), the initial settings (cleaned – a
// hidden or app-owned chat is so from its first event on) and the member rows, the person as
// 'owner' when they started it, and F-52 the people it names (a person who started it as its 'owner'),
// in one transaction. With several CEOs, a chat one of them starts with one agent names that CEO (own-pair.ts), and so does a
// restricted meeting with them in it.
// Owns: those writes. Never: emits events (the chat service announces the new chat).

import { randomUUID } from 'node:crypto';
import { HUMAN_ID } from '../../shared/ids.ts';
import { syncedId } from '../numbers/index.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Conversation } from '../../shared/model/chat.ts';
import type { ChatService, OrgService, RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { ConversationRepo } from './conversation-repo.ts';
import { pickLead } from './lead.ts';
import { cleanSettings } from './clean-settings.ts';
import { withKeep } from './keep.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { ownChats, type OwnDeps } from './own-pair.ts';
import { roomDefaults } from '../../shared/model/room-defaults.ts';
import { accessOf, isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { activePerson } from '../people/repo.ts';

interface CreateDeps {
  db: Db;
  convs: ConversationRepo;
  settings?: RuntimeServices['settings'];
  org?: OrgService;
  numbers?: OwnDeps['numbers'];
  now: number;
}

export function createConversation(deps: CreateDeps, input: Parameters<ChatService['create']>[0]): Conversation {
  const { convs, org, now } = deps;
  const agentIds = [...new Set(input.agentIds)];
  for (const id of agentIds) {
    if (org && !org.get(id)) throw new WorkforceError('not_found', 'Agent not found.', { details: { agentId: id } });
  }
  const withHuman = input.humans ?? true;
  // F-52: people of the organisation (active only), the creator first – a chat without the owner is possible.
  const people = [...new Set((input.people ?? []).filter((id) => isPersonId(id)))];
  for (const id of people) {
    if (!activePerson(deps.db, id)) throw new WorkforceError('not_found', 'This person is no longer in the organisation.', { details: { personId: id } });
  }
  if (!agentIds.length && !withHuman && !people.length) throw new WorkforceError('bad_request', 'A chat needs at least one member.');
  const title = input.title?.trim() ?? '';
  // A given id is a task's thread and a voice room is open to all: the company's, nobody's own. A restricted meeting with a
  // `human` row always says which CEO that is (shared/model/meeting.ts inMeeting).
  const own = withHuman && (isRestricted(input.settings ?? {}) || (agentIds.length === 1 && !people.length && input.createdBy === HUMAN_ID && input.id === undefined && !input.settings?.system && !isMeeting(input.settings ?? {})))
    ? ownChats(deps) : undefined;
  const id = input.id ?? syncedId(deps.db, 'ch', now, input.createdBy); // identity-sync P4: a new chat's id is a stamp
  const conversation: Conversation = {
    // Before joining, two PCs can start the very same number in the same millisecond.
    // Mint once and sync it. Sort above numeric references derived by a PC that updates later.
    chatRef: `c_${randomUUID()}`,
    id,
    // B-050 K2: without a given title a chat stays untitled – each viewer sees the other members' names
    // (shared/text/chat-names.ts displayTitle) until a first human message names it (chat/service.ts deriveTitle; a line said in a call never does).
    // A given id is a task's thread (tasks/thread.ts): named by its task (chat/titles.ts), never by a first line.
    title,
    titleNamed: Boolean(title) || input.id !== undefined,
    createdBy: input.createdBy,
    pinned: false,
    // F-52: people without the owner – marked as the people's chat until the owner joins.
    // A new chat keeps its messages for a month until someone sets another time (chat/keep.ts).
    settings: cleanSettings(withKeep({}, { ...input.settings, keep: input.settings?.keep ?? 'month', ...(people.length && !withHuman ? { peopleChat: true } : {}), ...(own?.several ? { ownOf: own.me } : {}) }, now)),
    lastSeq: 0,
    createdAt: now,
    updatedAt: now,
  };
  // Decide once, before the insert and first event. A per-meeting choice wins. App calls bring their own entry rules.
  const { settings } = conversation;
  const access = accessOf(settings);
  if (access && !settings.temporary && !settings.source && !settings.roomEntry) {
    settings.roomEntry = roomDefaults(deps.settings?.get().calls?.roomDefaults)[access];
    if (access === 'restricted') settings.automaticEntry = settings.roomEntry;
  }
  const spaceId = input.spaceId ?? (agentIds.length ? org?.get(agentIds[0])?.spaceId : undefined);
  if (spaceId) conversation.spaceId = spaceId;
  const lead = pickLead({ agentIds, createdBy: input.createdBy, explicit: input.lead, org });
  deps.db.tx(() => {
    convs.insert(conversation);
    if (withHuman) {
      convs.upsertMember({ conversationId: conversation.id, memberId: HUMAN_ID, kind: 'human', role: input.createdBy === HUMAN_ID ? 'owner' : 'member', readSeq: 0, joinedAt: now });
    }
    for (const id of people) {
      convs.upsertMember({ conversationId: conversation.id, memberId: id, kind: 'human', role: input.createdBy === id ? 'owner' : 'member', readSeq: 0, joinedAt: now });
    }
    for (const id of agentIds) {
      convs.upsertMember({ conversationId: conversation.id, memberId: id, kind: 'agent', role: id === lead ? 'lead' : 'member', readSeq: 0, joinedAt: now });
    }
  });
  return conversation;
}
