// What a person's device calls (F-52), the base: who they are, their settings, system facts, agents, live work, spaces and
// the people directory are the one handlers of those methods (point 22: session.ts, system.ts, org.ts, people.ts work
// through who calls, rpc/actor.ts). Notifications on their device (pwa.push*: the subscription is bound to that device;
// pwa/person-push.ts sends a new message of their chats) are the owner's same bodies too (rpc/handlers/devices.ts
// pushHandlers), registered here as their variants because the people module's table has no devices.ts. Every call first
// checks that the person's token and access still hold (PeopleService.caller).
// Owns: those registrations and the caller / usableAgent helpers. Never: a body of its own for a method the owner has.

import { WorkforceError } from '../../shared/errors.ts';
import type { Person } from '../../shared/model/people.ts';
import { pushHandlers } from '../rpc/handlers/devices.ts';
import type { HandlerContext, HandlerTable } from '../rpc/table.ts';
import { mayUseAgent } from './access.ts';

/** The calling person while their token and access still hold. */
export function caller(ctx: HandlerContext): Person {
  const people = ctx.services.people;
  if (!people || ctx.scope.kind !== 'person') throw new WorkforceError('forbidden', 'Only people of the organisation use this.');
  return people.caller(ctx.scope);
}

export function registerPersonBase(table: HandlerTable): void {
  table.addPerson('pwa.pushConfig', pushHandlers['pwa.pushConfig']);
  table.addPerson('pwa.pushSubscribe', pushHandlers['pwa.pushSubscribe']);
  table.addPerson('pwa.pushUnsubscribe', pushHandlers['pwa.pushUnsubscribe']);
}

/** Agents a person may add to chats and give tasks to (their spaces' active agents). */
export function usableAgent(ctx: HandlerContext, person: Person, agentId: string): boolean {
  return mayUseAgent(person, ctx.services.org.get(agentId));
}
