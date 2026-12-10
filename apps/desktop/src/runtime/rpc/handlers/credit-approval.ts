// #504: the dedicated owner RPC. 'person-secure' would allow a runtime agent in Trust AI.
// Owns: the secure owner gate and approval verbs. Never: reads or returns a key or its proof.

import { WorkforceError } from '../../../shared/errors.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import type { HandlerTable } from '../table.ts';

export function registerCreditApproval(table: HandlerTable): void {
  // 'person-secure' allows agent sessions in Trust AI; this action belongs to the owner in every mode.
  table.add('accounts.creditApproval', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Owner only: confirm the exact direct Anthropic API key, or revoke its credit-only approval.',
    properties: {
      id: { type: 'string', maxLength: 128 },
      action: { type: 'string', enum: ['prepare', 'confirm', 'revoke'] },
      confirmation: { type: 'string', maxLength: 36 },
    },
    required: ['id', 'action'],
    additionalProperties: false,
  } }, async (params, ctx) => {
    if (!ctx.secure || !isPersonScope(ctx.scope)) throw new WorkforceError('forbidden', 'Confirm Anthropic credits in a secure owner session.');
    const { id, action } = params;
    const port = ctx.services.accounts.creditOwner;
    if (!port) throw new WorkforceError('unavailable', 'Credit-only approval is not available.');
    if (action === 'prepare') return port.prepare(id);
    if (action === 'revoke') port.revoke(id);
    else await port.confirm(id, params.confirmation ?? '');
    return {};
  });
}
