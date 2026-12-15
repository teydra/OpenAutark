// RPC handlers: people of the organisation (F-52, runtime/people). The owner manages people
// (list, add/edit, revoke, remove one who never joined, devices, audit, a person's chats as metadata; the owner's own phones
// may read the list to name people); a person's device joins through the one pairing flow (runtime/remote: a code,
// accepted on a device) and then reaches the methods registered for people (`person`) – one handler for everyone (point 22,
// rpc/actor.ts) – and the person variants left (runtime/people/rpc-*.ts, table.addPerson). people.list gives a member the
// directory. F13: the owner gives a person the role 'ceo' with people.save; a CEO adds, edits, revokes and removes the
// members with the same handlers – acting as herself, ids in her view – never the owner's row, another CEO's or the role.
// Owns: param checks, scope rules, the CEO's member rule and the registration of the person variants.
// Never: business logic (people/service.ts) or any person access the variants do not check.

import { WorkforceError } from '../../../shared/errors.ts';
import type { Avatar } from '../../../shared/model/org.ts';
import type { Person, PersonScopes } from '../../../shared/model/people.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/people.ts';
import { registerPersonBase } from '../../people/rpc-base.ts';
import { registerPersonChats } from '../../people/rpc-chats.ts';
import { registerPersonTasks } from '../../people/rpc-tasks.ts';
import { registerPersonPane } from '../../people/rpc-pane.ts'; // the tabs shared with them in their chats' areas
import type { PeopleService, SaveInput } from '../../people/service.ts';
import { viewPerson } from '../../people/perspective.ts';
import { actorOf, personOf, type Actor } from '../actor.ts';
import { id, input, onlyKeys, optObj, optOneOf, optText } from '../params.ts';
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
  table.add('people.revoke', { agent: 'setup', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'revoke, remove, removeDevice, audit and chats – a CEO too, for members. Owner: ends a person\'s access at once – devices cut, chats left, their open work back to the team.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
  } }, (params, ctx) => { const who = actorOf(ctx); return seenBy(who, peopleOf(ctx.services).revoke(target(ctx, who, id(input(params))), who.id)); });
  table.add('people.remove', { agent: 'setup', secure: true, person: 'ceo', params: {
    type: 'object',
    description: 'Owner: a person who never joined leaves for good – reports move up, chats and open work go back.',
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
  // ---------------------------------------------------------------- what a person's device may call
  registerPersonBase(table);
  registerPersonChats(table);
  registerPersonTasks(table);
  registerPersonPane(table);
}
