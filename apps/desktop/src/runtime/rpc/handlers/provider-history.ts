// RPC handler (wave 2; B-044: the Claude Code account rows of Settings › Models): privacy.purgeProviderHistory
// (confirm: true) – it clears one of this PC's provider account folders through the provider's CLI: the owner and, 16.11.2026, the owner's own phone with 'settings' on a secure transport (Settings › Models
// on the phone, like accounts.*).
// Owns: param checks. Never: business logic (privacy/native-history.ts via privacy/service.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/lifecycle.ts';
import '../../../shared/api/methods-provider-history.ts'; // the method shapes (module augmentation)
import { bad, id, input, onlyKeys } from '../params.ts';
import type { HandlerTable } from '../table.ts';


function privacy(services: RuntimeServices) {
  if (!services.privacy) throw new WorkforceError('unavailable', 'Data & privacy is not available in this runtime.');
  return services.privacy;
}

export function register(table: HandlerTable): void {
  table.add('privacy.purgeProviderHistory', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner, confirm: true: deletes every Claude Code session history of one of this app\'s accounts (claude purge --all); its sessions start fresh.',
    properties: { accountId: { type: ['string', 'null'], maxLength: 128 }, confirm: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    if (o.confirm !== true) bad('confirm', 'true (deleting the provider history cannot be undone)');
    return privacy(ctx.services).purgeProviderHistory(id(o, 'accountId'));
  });
}
