// What a person's device calls (F-52), the base: who they are, their settings, system facts, agents, live work, spaces and
// the people directory are the one handlers of those methods (point 22: session.ts, system.ts, org.ts, people.ts work
// through who calls, rpc/actor.ts). Left here: notifications on their device (pwa.push*: the subscription is bound to that
// device; pwa/person-push.ts sends a new message of their chats) – the owner's pwa.* live in rpc/handlers/devices.ts, which
// the people tests' table does not load, so these stay variants – and the helpers the remaining variants share. Every call
// first checks that the person's token and access still hold (PeopleService.caller).
// Owns: these person variants (table.addPerson) and caller / usableAgent. Never: runs the owner's handler for a person.

import { WorkforceError } from '../../shared/errors.ts';
import type { Person } from '../../shared/model/people.ts';
import { bad, input, onlyKeys, optText } from '../rpc/params.ts';
import type { HandlerContext, HandlerTable } from '../rpc/table.ts';
import { mayUseAgent } from './access.ts';

/** The calling person while their token and access still hold. */
export function caller(ctx: HandlerContext): Person {
  const people = ctx.services.people;
  if (!people || ctx.scope.kind !== 'person') throw new WorkforceError('forbidden', 'Only people of the organisation use this.');
  return people.caller(ctx.scope);
}

/** `{endpoint?}` of pwa.pushConfig / pwa.pushUnsubscribe: a browser's https push endpoint. */
function pushEndpoint(params: unknown): string | undefined {
  const o = input(params);
  onlyKeys(o, ['endpoint']);
  const endpoint = optText(o, 'endpoint', { max: 2000 });
  if (endpoint !== undefined && !/^https:\/\//.test(endpoint)) bad('endpoint', 'an https push endpoint');
  return endpoint;
}

export function registerPersonBase(table: HandlerTable): void {
  table.addPerson('pwa.pushConfig', (params, ctx) => { caller(ctx); return ctx.extras.pwa.pushConfig(ctx.scope, pushEndpoint(params)); });
  table.addPerson('pwa.pushSubscribe', (params, ctx) => {
    caller(ctx);
    const o = input(params);
    onlyKeys(o, ['subscription']);
    const subscription = o.subscription as { endpoint?: unknown } | null | undefined;
    if (!subscription || typeof subscription !== 'object' || typeof subscription.endpoint !== 'string' || !/^https:\/\//.test(subscription.endpoint)) {
      bad('subscription', 'a PushSubscription (JSON) with an https endpoint');
    }
    if (JSON.stringify(subscription).length > 4096) bad('subscription', 'at most 4 KB');
    ctx.extras.pwa.pushSubscribe(subscription, ctx.scope);
    return { ok: true };
  });
  table.addPerson('pwa.pushUnsubscribe', (params, ctx) => { caller(ctx); return { ok: true, removed: ctx.extras.pwa.pushUnsubscribe(ctx.scope, pushEndpoint(params)) }; });
}

/** Agents a person may add to chats and give tasks to (their spaces' active agents). */
export function usableAgent(ctx: HandlerContext, person: Person, agentId: string): boolean {
  return mayUseAgent(person, ctx.services.org.get(agentId));
}
