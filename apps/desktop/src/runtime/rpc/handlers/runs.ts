// RPC handlers: an agent's turns as they were – agents.runs, agents.log and runs.items. handlers/org.ts registers them.
// Owns: param checks and whose turns a caller may read. Never: stopping a run (org.ts runs.cancel) or the journal itself (runs/).
// The owner's phones ask here too, runs.items included (the "Worked … · N steps" line under an answer, C5).
// B-057: agents.runs lists the agent's own turns only (its splits' runs are under their groups, splits.list).
// agents.log (shared/api/methods-log.ts): the agent's activity log – its turns, oldest first, with every journaled item
// (runs/log.ts); 'manage' like agents.runs, since it shows every run of the agent, whichever chat or task it worked for.

import '../../../shared/api/methods-log.ts'; // agents.log (module augmentation)
import type { Run } from '../../../shared/model/runs.ts';
import type { Db } from '../../db/database.ts';
import { sayGone } from '../../files/tool-outputs.ts';
import { openRunPlace } from '../../knowledge/acl.ts';
import { latestTurns, readAgentLog } from '../../runs/log.ts';
import { actorOf, keptCallWork, type Actor } from '../actor.ts';
import { chatsOfRun } from '../own-events.ts';
import { id, input, notFound, optNum } from '../params.ts';
import type { HandlerTable } from '../table.ts';

/** Another agent's turn from a place private to others, for an agent's own session: the rule of the agents.log tool. A page
 *  or a plugin's code reads no turn of an agent that heard a private call either. */
function privateTo(db: Db, who: Actor): (run: Run) => boolean {
  const reader = who.agent;
  const open = reader === undefined ? undefined : openRunPlace(db, reader);
  return (run) => keptCallWork(db, who, run.agentId)
    || (!!open && run.agentId !== reader && !open(run.conversationId ?? null, run.taskId ?? null, run.splitId ?? null));
}

export function registerRunReads(table: HandlerTable): void {
  table.add('agents.runs', { agent: 'open', params: {
    type: 'object',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, limit: { type: ['integer', 'null'], minimum: 1, maximum: 200 } },
  } }, (params, ctx) => {
    const o = input(params);
    const agentId = id(o);
    ctx.services.org.require(agentId);
    const limit = optNum(o, 'limit', { min: 1, max: 200 }) ?? 50;
    // B-057: the agent's own turns – its splits' runs are listed under their groups (splits.list).
    const who = actorOf(ctx);
    const hidden = privateTo(ctx.services.db, who);
    if (who.theirs().length) return latestTurns(ctx.services.db, agentId, limit, { hides: (chat, run) => who.others(chat) || hidden(run) }).slice(0, limit); // left out before the limit counts
    const runs = ctx.services.runs.listTopLevel?.(agentId, limit) ?? ctx.services.runs.list(agentId, limit);
    return runs.filter((run) => !run.splitId && !hidden(run)); // a journal without listTopLevel
  });
  table.add('agents.log', { agent: 'open', params: {
    type: 'object',
    description: 'An agent\'s activity log: the latest turns (`before`: those that started earlier), oldest first, with their items.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, before: { type: ['integer', 'null'], minimum: 0 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const agentId = id(o);
    ctx.services.org.require(agentId);
    const before = optNum(o, 'before', { min: 0 });
    const who = actorOf(ctx);
    const hidden = privateTo(ctx.services.db, who);
    const page = readAgentLog(ctx.services.db, agentId, { hides: (chat, run) => who.others(chat) || hidden(run), ...(before === undefined ? {} : { before }) });
    return { ...page, items: sayGone(ctx.services.db, page.items) };
  });
  table.add('runs.items', { agent: 'open', params: { type: 'object', properties: { runId: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const runId = id(input(params), 'runId');
    const who = actorOf(ctx);
    const run = ctx.services.runs.get(runId);
    if (!run || privateTo(ctx.services.db, who)(run) || chatsOfRun(ctx.services, run).some((chat) => who.others(chat) && !who.access(chat))) notFound('Run', { runId });
    return sayGone(ctx.services.db, ctx.services.runs.items(runId));
  });
}
