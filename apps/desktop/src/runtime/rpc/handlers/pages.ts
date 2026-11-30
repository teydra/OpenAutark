// RPC handlers: the views in <data>/pages (runtime/root/pages.ts): pages.list for the pane's "+" page, pages.read for a page's frame.
// Owns: param checks. Never: what a page may do – it talks through the same RPC as everything else.

import '../../../shared/api/methods-pages.ts';
import { listPages, pageHtml } from '../../root/pages.ts';
import { input, onlyKeys, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';

export function register(table: HandlerTable): void {
  table.add('pages.list', { agent: 'open', secure: true, params: { type: 'object', properties: {} } }, (_params, ctx) => listPages(ctx.services.paths.data));
  table.add('pages.read', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'The document of a page, as its frame loads it.',
    properties: { name: { type: ['string', 'null'], maxLength: 200 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return { html: pageHtml(ctx.services.paths.data, text(o, 'name', { max: 200 })) };
  });
}
