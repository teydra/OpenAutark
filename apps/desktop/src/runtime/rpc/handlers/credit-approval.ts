// #504: the dedicated credit-only approval RPC: the person (a window or their phone) in every mode, and in Trust AI mode
// a named agent of this company through its own wf – never a session without an agent's name.
// Owns: who may call and the approval verbs. Never: reads or returns a key or its proof.

import { WorkforceError } from '../../../shared/errors.ts';
import { creditApprover } from '../../security/rpc-guard.ts';
import type { HandlerTable } from '../table.ts';

export function registerCreditApproval(table: HandlerTable): void {
  table.add('accounts.creditApproval', { agent: 'person-secure', secure: true, params: {
    type: 'object',
    description: 'Confirm the exact direct Anthropic API key as credit-only, or revoke that, on every PC of the company. The person; in Trust AI mode also a named agent that checked Anthropic Console (no payment card, auto-reload off).',
    properties: {
      id: { type: 'string', maxLength: 128 },
      action: { type: 'string', enum: ['prepare', 'confirm', 'revoke'] },
      confirmation: { type: 'string', maxLength: 36 },
    },
    required: ['id', 'action'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    if (!ctx.secure) throw new WorkforceError('forbidden', 'Confirm Anthropic credits over a secure connection.');
    const by = creditApprover(ctx.services, ctx.scope);
    const { id, action } = params;
    const port = ctx.services.accounts.creditOwner;
    if (!port) throw new WorkforceError('unavailable', 'Credit-only approval is not available.');
    if (action === 'prepare') return port.prepare(id);
    if (action === 'revoke') port.revoke(id, by);
    else await port.confirm(id, params.confirmation ?? '', by);
    return {};
  });
}
