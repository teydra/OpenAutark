// The delivery receipts of the chat's own lines for the owner's window and phones (runtime/devices/sync/receipts.ts), and
// feed.pull: a phone or browser takes the lines of this device's change list after its position (runtime/devices/sync/pull.ts).
// Owns: these handlers and their parameter checks. Never: the reading itself.

import '../../../shared/api/methods-receipts.ts'; // the method shapes (module augmentation)
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { askHad } from '../../devices/sync/had-ask.ts';
import { running } from '../../devices/sync/pull.ts';
import { lineReceipts, MAX_LINES } from '../../devices/sync/receipts.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { actorOf } from '../actor.ts';
import { id, ids, input } from '../params.ts';
import type { HandlerTable } from '../table.ts';

export function register(table: HandlerTable): void {
  table.add('sync.receipts', { agent: 'open', params: {
    type: 'object',
    description: 'Per line of a chat: the other devices that hold it, the chat\'s members whose device holds it and the agents that had it in a model call.',
    properties: {
      conversationId: { type: 'string', maxLength: 128 },
      ids: { type: 'array', items: { type: 'string' }, maxItems: MAX_LINES },
    },
    required: ['conversationId', 'ids'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    if (!actorOf(ctx).access(conversationId)) return {};
    const receipts = lineReceipts(ctx.services, conversationId, ids(o, 'ids', MAX_LINES));
    askHad(ctx.services, conversationId, receipts); // what the PCs of the chat's other agents know comes after this answer, with the next 'sync.seen'
    return receipts;
  });

  table.add('feed.pull', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'A phone or browser takes the changes after its position (chats, messages, tasks, agents, people).',
    properties: {
      after: { type: 'integer', minimum: 0 },
      epoch: { type: 'string', maxLength: 128 },
      retry: { type: 'array', maxItems: 500, items: { type: 'array', items: { type: 'string', maxLength: 1100 }, maxItems: 2 } },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const sync = running.get(ctx.services);
    const device = ctx.scope.kind === 'device' || ctx.scope.kind === 'person' ? ctx.scope.deviceId : undefined;
    if (!device) throw new WorkforceError('forbidden', 'Only a phone or browser takes the changes this way.');
    if (!sync) throw new WorkforceError('unavailable', 'Sync is not running on this PC yet.');
    return sync.serve(params, device);
  });
}
