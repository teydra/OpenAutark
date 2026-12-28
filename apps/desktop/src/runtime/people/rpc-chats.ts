// A person's chats (F-52). The one handlers of chats.* and messages.* (rpc/handlers/chats.ts, messages.ts – point 22) read
// and project through who calls (rpc/actor.ts: the chats they read, from their visible time on unless the chat shares its
// whole history, ids in their view) and ask this file for the rules only people have: which chats they list, whom they may
// start a chat with – the agents of their spaces, active people, the owner only when named, and only with the right to
// start chats –, and who changes a chat's members – the one who started it, or once they left it (or lost access) every
// member still in it; anyone may leave. One variant stays here: messages.send – a person posts as themselves (author kind
// 'human', never the owner, never an approval of anything), not in an archived chat, attaching files of their chats or
// (wave 2) files they uploaded into this very chat under the name they gave them (people/uploads.ts), replying only to
// lines they see, B-050 K4 at a level (normal, important or silent, never important and silent), never a model, pin,
// secret or live call. chats.direct (B-050 K1: their default 1:1) is the owner's one body (rpc/handlers/chat-files.ts),
// registered here as their variant because the people tests' table does not load chat-files.ts.
// F13: a CEO lists and reads every company chat from its start (people/access.ts chatAccess), changes its members like
// the owner – the owner himself stays in it –, and writing in one they are not in makes them a member first – never
// the owner's own 1:1s. As for the owner, a queued send must still address the same meeting audience.
// Owns: these rules and the variants. Never: the owner's handlers, drafts, chat settings or files a person may not read.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { ConversationSummary, Member, Message, SendMessageInput } from '../../shared/model/chat.ts';
import { isPersonId, type Person } from '../../shared/model/people.ts';
import type { RuntimeServices } from '../contracts.ts';
import { direct } from '../rpc/handlers/chat-files.ts';
import { attachmentsOf, levelOf } from '../rpc/handlers/messages.ts';
import { actorOf, readerDevice, type Actor } from '../rpc/actor.ts';
import { checkRoomSend } from '../chat/room-visibility.ts';
import { checkChatTarget } from '../rpc/chat-target.ts';
import { bad, id, ids, input, onlyKeys, optBool, optId, optIds, optMemberIds, optOneOf, optText, text, type Obj } from '../rpc/params.ts';
import type { HandlerContext, HandlerTable } from '../rpc/table.ts';
import { activePerson } from './repo.ts';
import { chatIdsOf, companyChat, companyChatIds, mayReadFile, uploadedBy } from './access.ts';
import { realId } from './perspective.ts';
import { usableAgent } from './rpc-base.ts';
import { uploadNameIn } from './uploads.ts';

const MAX_BODY = 100_000;
const NO_START = 'You may not start chats here. Ask the owner of the organisation.';

/** The chats a person lists: their own (F13: a CEO every company chat too), never an app-owned one – as stored (the caller projects them). */
export function personChats(s: RuntimeServices, person: Person): ConversationSummary[] {
  const ceo = person.role === 'ceo';
  const reads = ceo ? new Set([...chatIdsOf(s.db, person.id), ...companyChatIds(s.db)]) : undefined;
  return s.chats.list(ceo ? { includeHidden: true } : { forMember: person.id, includeHidden: true })
    .filter((chat) => !chat.settings.system && (!reads || reads.has(chat.id)));
}

/** Members a person adds: agents of their spaces, active people, the owner ('owner' in their view). */
function addable(ctx: HandlerContext, person: Person, viewIds: readonly string[]): { agents: string[]; people: string[]; owner: boolean } {
  const out = { agents: [] as string[], people: [] as string[], owner: false };
  for (const viewIdOf of viewIds) {
    const memberId = realId(person.id, viewIdOf);
    if (memberId === person.id) continue;
    if (memberId === HUMAN_ID) { out.owner = true; continue; }
    if (isPersonId(memberId)) {
      if (!activePerson(ctx.services.db, memberId)) throw new WorkforceError('not_found', 'This person is not in the organisation.', { details: { personId: viewIdOf } });
      out.people.push(memberId);
      continue;
    }
    if (!usableAgent(ctx, person, memberId)) throw new WorkforceError('forbidden', 'You may not work with this agent.', { details: { agentId: memberId } });
    out.agents.push(memberId);
  }
  return out;
}

/** chats.create by a person: whom the new chat holds (see the header) – 'forbidden' without the right to start chats. */
export function personNewChat(ctx: HandlerContext, person: Person, o: Obj, meeting = false): { agentIds: string[]; humans: boolean; people: string[]; spaceId: undefined } {
  if (!person.scopes.startChats) throw new WorkforceError('forbidden', NO_START);
  const members = addable(ctx, person, [...((meeting ? optIds(o, 'agentIds', 50) : ids(o, 'agentIds', 50)) ?? []), ...(optIds(o, 'people', 50) ?? [])]);
  if (!meeting && !members.agents.length && !members.people.length && !members.owner) bad('agentIds', 'at least one agent or person');
  return { agentIds: members.agents, humans: members.owner, people: [person.id, ...members.people], spaceId: undefined };
}

/** chats.members by a person (`who`): the change their rule allows (see the header), made as them. */
export function personMembers(ctx: HandlerContext, who: Actor, o: Obj): Member[] {
  const person = who.person!;
  const { chat } = who.reads(id(o));
  const add = optIds(o, 'add', 50) ?? [];
  const remove = (optMemberIds(o, 'remove', 50) ?? []).map(who.real);
  const leaving = remove.length === 1 && remove[0] === person.id && !add.length && o.lead === undefined;
  // The one who started it changes its members; once they left it (or lost access) every member still in it may.
  const starterIn = chat.createdBy === HUMAN_ID || isPersonId(chat.createdBy)
    ? ctx.services.chats.members(chat.id).some((member) => member.memberId === chat.createdBy) : true;
  const ceoChat = person.role === 'ceo' && companyChat(ctx.services.db, chat.id); // F13: a CEO changes a company chat's members like the owner
  if (!leaving && !ceoChat && chat.createdBy !== person.id && starterIn) throw new WorkforceError('forbidden', 'Only the one who started this chat changes its members. You can leave it.');
  if (ceoChat && chat.createdBy !== person.id && remove.includes(HUMAN_ID)) throw new WorkforceError('forbidden', 'The owner leaves chats only by himself.');
  const members = addable(ctx, person, add);
  const lead = optId(o, 'lead');
  if (lead !== undefined && !usableAgent(ctx, person, lead)) throw new WorkforceError('forbidden', 'You may not work with this agent.');
  return ctx.services.chats.setMembers(chat.id, {
    add: [...members.agents, ...members.people, ...(members.owner ? [HUMAN_ID] : [])], remove, ...(lead ? { lead } : {}),
  }, person.id);
}

export function registerPersonChats(table: HandlerTable): void {
  table.addPerson('chats.direct', direct); // B-050 K1/K9: the owner's one body (rpc/handlers/chat-files.ts), which keeps a person's rule
  table.addPerson('messages.send', (params, ctx) => {
    const who = actorOf(ctx);
    const person = who.person!;
    const o = input(params);
    const scope = ctx.scope;
    const paired = scope.kind === 'person' && scope.secure && scope.tokenId === undefined;
    onlyKeys(o, ['conversationId', 'chatRef', 'roomPublished', 'body', 'attachments', 'mentions', 'priority', 'silent', 'replyTo', 'clientId', 'speech', 'ultra', 'marks', ...(paired ? ['via'] : [])]);
    const via = optOneOf(o, 'via', ['phone'] as const);
    // As on a chunk upload, let a paired phone refresh even when no chat has the old number.
    const conversationId = id(o, 'conversationId');
    if (paired) checkChatTarget(ctx.services, conversationId, params.chatRef);
    const { chat, member, from } = who.reads(conversationId);
    if (!paired) checkChatTarget(ctx.services, chat.id, params.chatRef);
    checkRoomSend(chat, params);
    if (chat.archivedAt !== undefined) throw new WorkforceError('conflict', 'This chat is archived.');
    const body = text(o, 'body', { max: MAX_BODY, allowEmpty: true, multiline: true });
    const attachments = attachmentsOf(ctx.services, o.attachments);
    // Files of their chats, or files they uploaded into this very chat – under the name they gave them.
    const named = Array.isArray(o.attachments) ? o.attachments.map((entry) => typeof (entry as { name?: unknown } | null)?.name === 'string') : [];
    attachments.forEach((file, index) => {
      const own = uploadedBy(ctx.services.db, person.id, file.fileId, chat.id);
      if (!own && !mayReadFile(ctx.services.db, person.id, file.fileId, { ownUploads: false })) bad('attachments', 'files of your own chats');
      if (own && !named[index]) file.name = uploadNameIn(ctx.services.db, person.id, file.fileId, chat.id) ?? file.name;
    });
    if (!body.trim() && !attachments.length) bad('body', 'text or an attachment');
    if (!member) ctx.services.chats.setMembers(chat.id, { add: [person.id] }, person.id); // F13: a CEO writing in a company chat joins it
    const replyTo = optId(o, 'replyTo');
    const quoted: Message | undefined = replyTo ? ctx.services.chats.message(replyTo) : undefined;
    // Use only the server-owned, token-backed scope that actorOf checked. Tokenless
    // paired phones, owner scopes, and CEO auto-joins do not mint evidence in this slice.
    const ultra = optBool(o, 'ultra');
    const evidence = member && !person.owner && scope.kind === 'person' && scope.secure === true
      && scope.tokenId && scope.personId === person.id && who.id === person.id && isPersonId(person.id)
      && !replyTo && o.speech === undefined
      ? { memberId: person.id } : undefined;
    const message = ctx.services.chats.send({
      conversationId: chat.id, chatRef: params.chatRef, body, attachments,
      mentions: (optMemberIds(o, 'mentions', 50) ?? []).map(who.real),
      ...levelOf(o), replyTo: quoted && quoted.conversationId === chat.id && quoted.createdAt >= from ? replyTo : undefined,
      clientId: optText(o, 'clientId', { max: 100 }), authorId: person.id, authorKind: 'human', readOn: readerDevice(ctx), // migration 150: where they read
      speech: o.speech as SendMessageInput['speech'], // validated and capped by the chat service
      marks: o.marks as SendMessageInput['marks'], // B-082: hidden marks, checked against the body there (cleanMarks)
      ...(ultra || via ? { meta: { ...(via ? { via } : {}), ...(ultra ? { ultra: true as const } : {}) } } : {}),
    }, evidence);
    return who.message(message);
  });
}
