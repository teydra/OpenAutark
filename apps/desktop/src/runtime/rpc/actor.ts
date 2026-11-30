// Who is calling, as one handler body sees it (Einfach-Runde 2, point 22: one handler per method – a person of the
// organisation and an external agent are data of the call, not a second handler). The checks that differ by kind of caller
// live here once: whether the caller still holds (a person's token and access, a connector's token and membership), which
// topics it may hear, and how many topics one call may name. What a person or a connector may call at all stays the
// registration's statement (rpc/table.ts: `person`, `external`).
// Owns: those per-kind checks. Never: decides which methods a kind reaches, or reads a person's data rules itself
// (people/access.ts, people/events.ts).

import type { Topic } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { liveToken } from '../bridges/external-agents.ts';
import { personMaySubscribe } from '../people/events.ts';
import { maySubscribe } from './scopes.ts';
import type { HandlerContext } from './table.ts';

/** Topics one subscribe call may name: a person's app, a connector, everyone else. */
const TOPIC_LIMITS = { person: 40, external: 8, other: 64 } as const;

/** How many topics one events.subscribe / unsubscribe call of this caller may name. */
export function topicLimit(ctx: Pick<HandlerContext, 'scope'>): number {
  const kind = ctx.scope.kind;
  return kind === 'person' ? TOPIC_LIMITS.person : kind === 'external' ? TOPIC_LIMITS.external : TOPIC_LIMITS.other;
}

/** Throws (forbidden) when a person's token or access, or a connector's token or membership, no longer holds. */
export function stillHere(ctx: Pick<HandlerContext, 'scope' | 'services'>): void {
  const scope = ctx.scope;
  if (scope.kind === 'person') {
    const people = ctx.services.people;
    if (!people) throw new WorkforceError('forbidden', 'Only people of the organisation use this.');
    people.caller(scope);
  } else if (scope.kind === 'external' && !liveToken(ctx.services, scope)) {
    throw new WorkforceError('forbidden', 'This external agent is no longer in the chat.', { details: { reason: 'removed' } });
  }
}

/** May this caller hear `topic`? (A subscription it can never use is dropped.) */
export function mayHear(ctx: Pick<HandlerContext, 'scope' | 'services'>, topic: Topic): boolean {
  return ctx.scope.kind === 'person' ? personMaySubscribe(ctx.services, ctx.scope, topic) : maySubscribe(ctx.scope, topic);
}
