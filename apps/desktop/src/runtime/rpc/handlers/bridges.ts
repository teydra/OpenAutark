// RPC handlers: chat bridges (list, disconnect). Connecting a chat to Telegram is the bridges service's own agent
// tools' job (bridges/service.ts), not a method.
// Owns: param checks; all methods are owner only.
// Never: bridge logic (Bridges via extras.bridges).

import { id, input, optId } from '../params.ts';
import type { HandlerTable } from '../table.ts';

export function register(table: HandlerTable): void {
  table.add('bridges.list', { agent: 'open', secure: true, params: { type: 'object', properties: { conversationId: { type: ['string', 'null'], maxLength: 128 } }, additionalProperties: false } }, (params, ctx) => {
    const o = input(params);
    return ctx.extras.bridges.list(optId(o, 'conversationId'));
  });

  table.add('bridges.disconnect', { agent: 'message', secure: true, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } }, additionalProperties: false } }, (params, ctx) => {
    const o = input(params);
    ctx.extras.bridges.disconnect(id(o));
    return { ok: true };
  });
}
