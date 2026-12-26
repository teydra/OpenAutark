// splits.* (B-057, shared/api/methods-splits.ts): an agent's splits for the owner's window and phones (`who` 'device', like
// runs.items and runs.cancel). splits.stop stops as the person (merging a part's branch is the agent's
// work: agents.split_merge). Without a split service (fakes) the list is empty, a split is not found and nothing is
// stopped. The parts of another CEO's own chat (rpc/actor.ts) are not in the list of an agent, and to a later CEO not there at
// all; only that CEO stops them (own-events.ts mayStop). Every other group the owner and their phones read and stop.
// Owns: these handlers and their parameter checks. Never: the split lifecycle (services.splits).

import { HUMAN_ID } from '../../../shared/ids.ts';
import '../../../shared/api/methods-splits.ts'; // the method shapes (module augmentation)
import '../../contracts/splits.ts'; // RuntimeServices.splits
import { bad, id, input, notFound, optBool, optId, optNum } from '../params.ts';
import { actorOf } from '../actor.ts';
import { mayStop } from '../own-events.ts';
import type { HandlerTable } from '../table.ts';

const LIST_MAX = 200;

export function register(table: HandlerTable): void {
  table.add('splits.list', { agent: 'open', params: {
    type: 'object',
    description: 'Split groups, newest first: of an agent, of one parent run, one group, or of a chat; `active`: not yet gathered or stopped.',
    properties: {
      agentId: { type: ['string', 'null'], maxLength: 128 },
      parentRunId: { type: ['string', 'null'], maxLength: 128 },
      groupId: { type: ['string', 'null'], maxLength: 128 },
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      active: { type: ['boolean', 'null'] },
      limit: { type: ['integer', 'null'], minimum: 1 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const agentId = optId(o, 'agentId');
    if (agentId) ctx.services.org.require(agentId);
    const query = {
      agentId, parentRunId: optId(o, 'parentRunId'), groupId: optId(o, 'groupId'), conversationId: optId(o, 'conversationId'),
      active: optBool(o, 'active'), limit: optNum(o, 'limit', { min: 1, max: LIST_MAX }) ?? 50,
    };
    const who = actorOf(ctx);
    const named = Boolean(query.groupId || query.parentRunId || query.conversationId); // as a chat by its id: the first CEO may look
    return (ctx.services.splits?.list(query) ?? []).filter(({ conversationId: chat }) => !chat || !who.others(chat) || (named && who.access(chat) !== undefined));
  });

  table.add('splits.get', { agent: 'open', params: {
    type: 'object',
    description: 'One split with its group.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const splitId = id(o);
    const found = ctx.services.splits?.get(splitId) ?? notFound('Split', { id: splitId });
    const who = actorOf(ctx);
    const chat = found.group.conversationId;
    return chat && who.others(chat) && !who.access(chat) ? notFound('Split', { id: splitId }) : found;
  });

  table.add('splits.stop', { agent: 'open', params: {
    type: 'object',
    description: 'The person\'s Stop of one split (`id`) or of a whole group: running ones are aborted, waiting ones stopped.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, groupId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const splitId = optId(o, 'id');
    const groupId = optId(o, 'groupId');
    if (!splitId && !groupId) bad('id', 'a split id or a groupId');
    const splits = ctx.services.splits;
    if (!splits) return { stopped: 0 };
    const missing = (): never => (splitId ? notFound('Split', { id: splitId }) : notFound('Split group', { groupId }));
    const group = (splitId ? splits.get(splitId)?.group : splits.list({ groupId, limit: 1 })[0]) ?? missing();
    mayStop(actorOf(ctx), group.conversationId ? [group.conversationId] : [], missing);
    if (splitId && groupId && group.id !== groupId) bad('groupId', 'the group of that split');
    return { stopped: splits.stop(splitId ? { splitId } : { groupId: group.id }, HUMAN_ID) };
  });

}
