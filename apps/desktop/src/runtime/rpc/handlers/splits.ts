// splits.* (B-057, shared/api/methods-splits.ts): an agent's splits for the owner's window and phones (`who` 'device', like
// runs.items and runs.cancel – the owner and their phones read and stop every group). splits.stop stops as the person (merging a part's branch is the agent's
// work: agents.split_merge). Without a split service (fakes) the list is empty, a split is not found and nothing is
// stopped.
// Owns: these handlers and their parameter checks. Never: the split lifecycle (services.splits).

import { HUMAN_ID } from '../../../shared/ids.ts';
import '../../../shared/api/methods-splits.ts'; // the method shapes (module augmentation)
import '../../contracts/splits.ts'; // RuntimeServices.splits
import { SPLIT_TERMINAL, type SplitGroup, type SplitView } from '../../../shared/model/splits.ts';
import { bad, id, input, notFound, oneOf, onlyKeys, optBool, optId, optNum } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const LIST_MAX = 200;

export function register(table: HandlerTable): void {
  table.add('splits.list', { agent: 'open' }, (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['agentId', 'parentRunId', 'groupId', 'conversationId', 'active', 'limit']);
    const agentId = optId(o, 'agentId');
    if (agentId) ctx.services.org.require(agentId);
    const query = {
      agentId, parentRunId: optId(o, 'parentRunId'), groupId: optId(o, 'groupId'), conversationId: optId(o, 'conversationId'),
      active: optBool(o, 'active'), limit: optNum(o, 'limit', { min: 1, max: LIST_MAX }) ?? 50,
    };
    return ctx.services.splits?.list(query) ?? [];
  });

  table.add('splits.get', { agent: 'open' }, (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['id']);
    const splitId = id(o);
    return ctx.services.splits?.get(splitId) ?? notFound('Split', { id: splitId });
  });

  table.add('splits.stop', { agent: 'open' }, (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['id', 'groupId']);
    const splitId = optId(o, 'id');
    const groupId = optId(o, 'groupId');
    if (!splitId && !groupId) bad('id', 'a split id or a groupId');
    const splits = ctx.services.splits;
    if (!splits) return { stopped: 0 };
    const group = splitId
      ? (splits.get(splitId) ?? notFound('Split', { id: splitId })).group
      : splits.list({ groupId, limit: 1 })[0] ?? notFound('Split group', { groupId });
    if (splitId && groupId && group.id !== groupId) bad('groupId', 'the group of that split');
    return { stopped: splits.stop(splitId ? { splitId } : { groupId: group.id }, HUMAN_ID) };
  });

}
