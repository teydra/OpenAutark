// messages.receipts: the delivery receipts of the chat's own lines for the owner's window and phones ('chat' tier) –
// read from this device's store only (runtime/devices/sync/receipts.ts: the version vectors are the receipt).
// Owns: this handler and its parameter checks. Never: the reading itself.

import '../../../shared/api/methods-receipts.ts'; // the method shape (module augmentation)
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { lineReceipts, MAX_LINES } from '../../devices/sync/receipts.ts';
import { id, ids, input, onlyKeys } from '../params.ts';
import type { HandlerTable } from '../table.ts';

const CHAT = { capability: 'chat' } as const;

export function register(table: HandlerTable): void {
  table.add('messages.receipts', 'open', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['conversationId', 'ids']);
    const conversationId = id(o, 'conversationId');
    if (!ctx.services.chats.get(conversationId)) return {};
    return lineReceipts(ctx.services, conversationId, ids(o, 'ids', MAX_LINES));
  }, CHAT);
}
