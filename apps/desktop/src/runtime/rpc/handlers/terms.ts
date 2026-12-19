// RPC handlers of the terms (runtime/root/terms.ts). Accepting is the person's alone, in the app's window on this PC: no
// agent accepts them, also not in Trust AI mode or Full Autark, and no phone does it for the PC.
// Owns: the params and that rule. Never: the stored file or the words.

import '../../../shared/model/terms.ts'; // the method shapes (module augmentation)
import { WorkforceError } from '../../../shared/errors.ts';
import { TERMS_VERSION } from '../../../shared/model/terms.ts';
import { acceptTerms, termsState } from '../../root/terms.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { input } from '../params.ts';
import type { HandlerTable } from '../table.ts';

export function register(table: HandlerTable): void {
  table.add('terms.state', { agent: 'open', params: { type: 'object', description: 'Whether the person accepted the terms on this PC.', properties: {} } },
    (_params, ctx) => termsState(ctx.services.host.app));

  table.add('terms.accept', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The person accepts the terms at this PC. Person sessions only.',
    properties: { version: { type: 'number' } }, required: ['version'], additionalProperties: false,
  } }, (params, ctx) => {
    if (ctx.scope.kind !== 'owner' || !isPersonScope(ctx.scope)) throw new WorkforceError('forbidden', 'The person accepts the terms themselves, in the app on this PC.');
    if (input(params).version !== TERMS_VERSION) throw new WorkforceError('conflict', 'These terms have changed. Restart Autark to read them.');
    return acceptTerms(ctx.services.host.app, ctx.services.clock.now());
  });
}
