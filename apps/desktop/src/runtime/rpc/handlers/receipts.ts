// sync.receipts: the delivery receipts of the chat's own lines for the owner's window and phones – read from this
// device's store only (runtime/devices/sync/receipts.ts: the version vectors are the receipt).
// Owns: this handler and its parameter checks. Never: the reading itself.

import '../../../shared/api/methods-receipts.ts'; // the method shape (module augmentation)
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { lineReceipts, MAX_LINES } from '../../devices/sync/receipts.ts';
import { id, ids, input } from '../params.ts';
import type { HandlerTable } from '../table.ts';

export function register(table: HandlerTable): void {
  table.add('sync.receipts', { agent: 'open', params: {
    type: 'object',
    description: 'Per line of a chat: the other devices that hold it and the chat\'s members whose device holds it (the version vectors are the receipt).',
    properties: {
      conversationId: { type: 'string', maxLength: 128 },
      ids: { type: 'array', items: { type: 'string' }, maxItems: MAX_LINES },
    },
    required: ['conversationId', 'ids'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    if (!ctx.services.chats.get(conversationId)) return {};
    return lineReceipts(ctx.services, conversationId, ids(o, 'ids', MAX_LINES));
  });
}
