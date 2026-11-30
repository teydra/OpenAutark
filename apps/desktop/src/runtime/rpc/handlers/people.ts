// RPC handlers: people of the organisation (F-52, runtime/people). The owner manages people
// (list, add/edit, invite, revoke, remove one who never joined, devices, audit, a person's chats as metadata; the owner's own phones
// may read the list to name people and – B-084 (D6), on a secure transport ('settings' + secure) – open and close a
// person's invite (their page's "Invite a device"): the same person-scoped invite as on the PC);
// a person's device joins with the tokenless people.join / people.awaitJoin (rpc/tokenless.ts) and then reaches the
// methods registered for people (`person`) – one handler for everyone (point 22, rpc/actor.ts) – and the person variants
// left (runtime/people/rpc-*.ts, table.addPerson). people.list gives a member the directory. F13: the owner gives a person
// the role 'ceo' with people.save; a CEO adds, edits, invites, revokes and removes the members with the same handlers –
// acting as herself, ids in her view – never the owner's row, another CEO's or the role itself.
// Owns: param checks, scope rules, the CEO's member rule and the registration of the person variants.
// Never: business logic (people/service.ts) or any person access the variants do not check.

import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import type { Avatar } from '../../../shared/model/org.ts';
import type { Person, PersonChat, PersonScopes } from '../../../shared/model/people.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/people.ts';
import { chatIdsOf } from '../../people/access.ts';
import { memberName } from '../../chat/titles.ts';
import { displayTitle } from '../../../shared/text/chat-names.ts';
import { registerPersonBase } from '../../people/rpc-base.ts';
import { registerPersonChats } from '../../people/rpc-chats.ts';
import { registerPersonTasks } from '../../people/rpc-tasks.ts';
import { registerPersonWork } from '../../people/rpc-work.ts'; // their files and "Make it mine"
import { registerPersonPane } from '../../people/rpc-pane.ts'; // the tabs shared with them in their chats' areas
import type { PeopleService, SaveInput } from '../../people/service.ts';
import { viewPerson } from '../../people/perspective.ts';
import { actorOf, personOf, type Actor } from '../actor.ts';
import { currentCaller } from '../caller.ts';
import { id, input, onlyKeys, optNum, optObj, optOneOf, optText } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

export function peopleOf(services: RuntimeServices): PeopleService {
  if (!services.people) throw new WorkforceError('unavailable', 'People are not available on this PC.');
  return services.people;
}

/** people.save's params (the owner's and a CEO's). */
export function saveInput(params: unknown): SaveInput {
  const o = input(params);
  onlyKeys(o, ['id', 'name', 'title', 'avatar', 'managerId', 'scopes', 'role']);
  const managerId = o.managerId === null ? null : optText(o, 'managerId', { max: 128 });
  const role = optOneOf(o, 'role', ['member', 'ceo'] as const);
  return {
    id: optText(o, 'id', { max: 64 }), name: optText(o, 'name', { max: 80 }), title: optText(o, 'title', { max: 80, allowEmpty: true }),
    avatar: optObj(o, 'avatar') as Avatar | undefined, ...(o.managerId !== undefined ? { managerId } : {}),
    scopes: optObj(o, 'scopes') as PersonScopes | undefined, // cleaned by the service (people/repo.ts cleanScopes)
    ...(role ? { role } : {}),
  };
}

/** The person `idOf` names: as given for the owner; F13 for a CEO in her view, and only a member – never the owner or a CEO, herself included. */
function target(ctx: HandlerContext, who: Actor, idOf: string): string {
  if (!who.person) return idOf;
  const person = peopleOf(ctx.services).require(who.real(idOf));
  if (person.owner || person.role === 'ceo') throw new WorkforceError('forbidden', 'The owner of the organisation changes the CEOs.', { details: { personId: idOf } });
  return person.id;
}

/** F13: a person as the CEO who manages them sees them – whole, ids in her view; the owner's as stored. */
const seenBy = (who: Actor, person: Person): Person => (who.person ? viewPerson(who.id, person, true) : person);

/** A person's chats as metadata (titles and member names): the current ones, and the ones they left that the owner is not in
 *  (marked `left` – the owner may take such a chat over by joining, PersonDetails.tsx). */
function chatsOf(services: RuntimeServices, personId: string): PersonChat[] {
  const people = peopleOf(services);
  const name = (memberId: string) => people.nameOf(memberId) ?? services.org.get(memberId)?.name ?? 'Former member';
  const current = chatIdsOf(services.db, personId);
  const withoutOwner = (chatId: string) => !services.chats.members(chatId).some((member) => member.memberId === HUMAN_ID && !member.leftAt);
  const former = services.db.all<{ conversation_id: string }>('SELECT conversation_id FROM members WHERE member_id = ? AND left_at IS NOT NULL', [personId])
    .map((row) => String(row.conversation_id)).filter((chatId) => !current.has(chatId) && withoutOwner(chatId));
  return [...current, ...former].map((chatId) => {
    const chat = services.chats.get(chatId);
    const members = services.chats.members(chatId);
    return chat && {
      // B-050 K2: its title, else (a default 1:1 or an untitled group stores none) named as the person sees it.
      id: chat.id, title: chat.title.trim() || displayTitle(chat, members.filter((member) => !member.leftAt), personId, (memberId) => memberName(services, memberId)), members: members.map((member) => name(member.memberId)), withOwner: members.some((member) => member.memberId === HUMAN_ID),
      ...(current.has(chatId) ? {} : { left: true }),
    };
  }).filter((entry): entry is PersonChat => Boolean(entry));
}

export function register(table: HandlerTable): void {
  // ---------------------------------------------------------------- the owner (admin)
  table.add('people.list', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'Owner (and F13 a CEO): every person (the owner first) with devices; a member: the directory (names, titles, managers).',
    properties: {},
  } }, (_params, ctx) => { // the owner's own phones name people too
    const person = personOf(ctx);
    const all = peopleOf(ctx.services).list();
    if (!person) return all;
    const ceo = person.role === 'ceo'; // F13: everyone whole, as the owner's list; a member the directory without the revoked
    return all.filter((entry) => ceo || entry.status !== 'revoked').map((entry) => viewPerson(person.id, entry, ceo));
  });
  table.add('people.save', { agent: 'setup', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'Owner: a new person (status invited) or changes to one (name, title, avatar, manager, scopes, role – F13 \'ceo\' puts them at the top unless a manager is named). F13: a CEO adds and edits members, never the owner, another CEO or a role.',
    properties: {
      id: { type: ['string', 'null'] },
      name: { type: ['string', 'null'] },
      title: { type: ['string', 'null'] },
      avatar: { type: ['object', 'null'] },
      managerId: { type: ['string', 'null'] },
      scopes: { type: ['object', 'null'] },
      role: { type: ['string', 'null'] },
    },
  } }, (params, ctx) => {
    const who = actorOf(ctx);
    const save = saveInput(params);
    if (who.person) { // F13: a CEO adds and edits members – never the owner's row, another CEO's or a role
      if (save.role !== undefined) throw new WorkforceError('forbidden', 'The owner of the organisation gives and takes the CEO role.');
      if (save.id !== undefined) save.id = target(ctx, who, save.id);
      if (typeof save.managerId === 'string') save.managerId = who.real(save.managerId);
    }
    return seenBy(who, peopleOf(ctx.services).save(save, who.id));
  });
  // F13: a CEO invites only over a secure transport too (the link and code travel in the answer).
  table.add('people.invite', { agent: 'person', secure: true, person: 'ceo', personSecure: true, params: {
    type: 'object',
    description: 'invite, closeInvite, revoke, remove, removeDevice, audit and chats – a CEO too, for members. Owner: a new invite for a person (replaces an open one): link + QR (72 h, one use) and a 6-digit code (10 min).',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, async (params, ctx) => {
    const who = actorOf(ctx);
    const invite = await peopleOf(ctx.services).invite(target(ctx, who, id(input(params))), who.id);
    return { ...invite, personId: who.view(invite.personId) };
  });
  table.add('people.closeInvite', { agent: 'setup', secure: true, person: 'ceo', personSecure: true, params: { type: 'object', description: 'Owner: ends a person\'s open invite.', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const who = actorOf(ctx);
    peopleOf(ctx.services).closeInvite(target(ctx, who, id(input(params))), who.id);
    return { ok: true };
  });
  table.add('people.revoke', { agent: 'setup', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'Owner: ends a person\'s access at once – devices cut, chats left, their open work back to the team.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => { const who = actorOf(ctx); return seenBy(who, peopleOf(ctx.services).revoke(target(ctx, who, id(input(params))), who.id)); });
  table.add('people.remove', { agent: 'setup', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'Owner: a person who never joined leaves for good – reports move up, chats and open work go back, invite and code end.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => { peopleOf(ctx.services).remove(target(ctx, actorOf(ctx), id(input(params)))); return { ok: true }; }); // F14: one who never joined
  table.add('people.removeDevice', { agent: 'setup', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'Owner: removes one device of a person (its token stops working at once).',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, deviceId: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => {
    const who = actorOf(ctx);
    const o = input(params);
    return seenBy(who, peopleOf(ctx.services).removeDevice(target(ctx, who, id(o)), id(o, 'deviceId'), who.id));
  });
  table.add('people.audit', { agent: 'open', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'Owner: a person\'s audit lines, newest first.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, limit: { type: ['integer', 'null'], minimum: 1, maximum: 500 } },
  } }, (params, ctx) => {
    const who = actorOf(ctx);
    const o = input(params);
    const lines = peopleOf(ctx.services).audit(target(ctx, who, id(o)), optNum(o, 'limit', { min: 1, max: 500 }));
    return who.person ? lines.map((line) => ({ ...line, actor: who.view(line.actor) })) : lines;
  });
  // F13: of a member's chats with the owner, a CEO gets only those she reads (his own stay his, titles included).
  table.add('people.chats', { agent: 'open', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'Owner (admin): a person\'s chats as metadata – titles and members, never messages.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => {
    const who = actorOf(ctx);
    const personId = target(ctx, who, id(input(params)));
    peopleOf(ctx.services).require(personId);
    return chatsOf(ctx.services, personId).filter((entry) => !who.person || !entry.withOwner || who.access(entry.id) !== undefined);
  });

  // ---------------------------------------------------------------- tokenless joining (rpc/tokenless.ts serves these)
  table.add('people.join', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Tokenless: a person\'s browser asks to join with the invite\'s ticket (link / QR) or code.',
    properties: {
      ticket: { type: ['string', 'null'], maxLength: 200 },
      code: { type: ['string', 'null'], maxLength: 12 },
      name: { type: ['string', 'null'], maxLength: 60 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const ticket = optText(o, 'ticket', { max: 200 });
    const code = optText(o, 'code', { max: 12 });
    if (ticket === undefined && code === undefined) throw new WorkforceError('bad_request', 'Open the invite link, scan its QR code or enter its code.');
    return peopleOf(ctx.services).join({ ticket, code, name: optText(o, 'name', { max: 60, allowEmpty: true }), remote: currentCaller()?.remote });
  });
  table.add('people.awaitJoin', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Tokenless long request (≤ 55 s): the owner\'s decision on the join request.',
    properties: { ticket: { type: ['string', 'null'], maxLength: 200 } },
  } }, (params, ctx) => peopleOf(ctx.services).awaitJoin(optText(input(params), 'ticket', { max: 200 }) ?? '', ctx.signal));

  // ---------------------------------------------------------------- what a person's device may call
  registerPersonBase(table);
  registerPersonChats(table);
  registerPersonTasks(table);
  registerPersonWork(table);
  registerPersonPane(table);
}
