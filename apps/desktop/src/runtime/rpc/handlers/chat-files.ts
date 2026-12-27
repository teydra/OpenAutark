// RPC handlers of B-050 for whole chats: chats.direct (K1 – the caller's default 1:1, found,
// adopted or created by runtime/chat/direct.ts; opening an archived one brings it back into the list)
// and chats.export (K8: it writes a folder of this PC, given as an absolute path – so the rule of the paths, 'device-secure': the
// owner and, 16.11.2026, the owner's own phone on a secure transport). The owner and their devices with 'chat' act as the
// owner ('human'); people of the organisation reach chats.direct's same body as their variant (rpc/table.ts addPerson from
// people/rpc-chats.ts), chats.export not at all. Sicher-Runde 19.11.2026: from a session that is not the person (an agent's
// wf) chats.export with `dir` passes the write switch for that folder first (its declared need, security/rpc-needs.ts exportNeed).
// Owns: param checks and scope rules of these methods. Never: business logic (runtime/chat/direct.ts,
// runtime/chat-files/*).

import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { exportChats } from '../../chat-files/export.ts';
import { findDirect, findOrCreateDirect } from '../../chat/direct.ts';
import { mayUseAgent } from '../../people/access.ts';
import { actorOf } from '../actor.ts';
import { bad, id, ids, input, onlyKeys, optText } from '../params.ts';
import type { Handler, HandlerTable } from '../table.ts';
import { rememberConversation } from './system.ts';
import { exportNeed } from '../../security/rpc-needs.ts';


/** An absolute folder path of this PC (one line, no NUL character). */
function folderPath(value: string, key: string): string {
  if (value.includes('\u0000') || !path.isAbsolute(value)) bad(key, 'an absolute folder path');
  return path.resolve(value);
}

/**
 * chats.direct for every caller (point 22, rpc/actor.ts): the caller's default 1:1 with `memberId` – an existing one always
 * (an archived one comes back); B-050 K9 a person gets a new one (or an older chat of the two adopted) only with the right
 * to start chats, and with an agent only of their spaces. People reach it as their variant (people/rpc-chats.ts registers
 * this same body – the people module's table has no chat-files.ts).
 */
export const direct: Handler<'chats.direct'> = (params, ctx) => {
  const who = actorOf(ctx);
  const o = input(params);
  onlyKeys(o, ['memberId']);
  const other = who.real(id(o, 'memberId'));
  if (other === who.id) bad('memberId', 'someone other than you');
  if (who.person && !findDirect(ctx.services, who.id, other)) {
    if (!who.person.scopes.startChats) throw new WorkforceError('forbidden', 'You may not start chats here. Ask the owner of the organisation.');
    if (other !== HUMAN_ID && !isPersonId(other) && !mayUseAgent(who.person, ctx.services.org.get(other))) throw new WorkforceError('forbidden', 'You may not work with this agent.', { details: { agentId: other } });
  }
  const conversationId = findOrCreateDirect(ctx.services, who.id, other, { createdBy: who.id });
  if (ctx.services.chats.get(conversationId)?.archivedAt !== undefined) ctx.services.chats.unarchive(conversationId); // opened on purpose: back in the list
  rememberConversation(ctx, conversationId);
  return who.summary(ctx.services.chats.summary(conversationId));
};

export function register(table: HandlerTable): void {
  table.add('chats.direct', { agent: 'open', params: {
    type: 'object',
    description: 'the caller\'s default 1:1 with memberId (agent, person or the owner), created on first open',
    properties: { memberId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, direct);
  table.add('chats.export', { agent: exportNeed, secure: true, params: {
    type: 'object',
    description: 'chat folders and their files',
    properties: { conversationIds: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 500 }, dir: { type: ['string', 'null'], maxLength: 1024 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationIds = [...new Set(ids(o, 'conversationIds', 500))];
    if (!conversationIds.length) bad('conversationIds', 'at least one chat id');
    const dir = optText(o, 'dir', { max: 1024 });
    const who = actorOf(ctx);
    for (const chat of conversationIds) if (who.others(chat)) who.reads(chat); // another CEO's own chat: the first CEO reads it by its id, a later one does not
    return exportChats(ctx.services, { conversationIds, dir: dir === undefined ? undefined : folderPath(dir, 'dir') });
  });
}
