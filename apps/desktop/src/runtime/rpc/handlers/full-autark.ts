// RPC handlers of Full Autark (runtime/security/full-autark.ts). Signing and switching off are the person's alone, also in
// Trust AI mode: the table refuses an agent's call (agent: 'person'), and the handler asks the session again.
// Owns: the params and that rule. Never: the stored state.

import { WorkforceError } from '../../../shared/errors.ts';
import { endFullAutark, fullAutark, signFullAutark, strokesOf } from '../../security/full-autark.ts';
import { refuseOnMemberPc } from '../../security/pc-security.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { input } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

export const FULL_AUTARK_PERSON_ONLY = 'Full Autark is switched on and off by the person alone, with their own signature in Settings › Security. No agent signs or switches it for them.';

const personOnly = (ctx: HandlerContext): void => { if (!isPersonScope(ctx.scope)) throw new WorkforceError('forbidden', FULL_AUTARK_PERSON_ONLY); };

export function register(table: HandlerTable): void {
  table.add('security.fullAutark', { agent: 'open', params: { type: 'object', description: 'Whether Full Autark is on for this company on this PC, and when the person signed.', properties: {} } }, (_params, ctx) => {
    const { signature, ...state } = fullAutark(ctx.services);
    return isPersonScope(ctx.scope) && signature ? { ...state, signature } : state; // the drawing is the person's
  });

  table.add('security.signFullAutark', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Switches Full Autark on with the person\'s drawn signature. Person sessions only.',
    properties: { signature: { type: 'array', items: { type: 'array', items: { type: 'number' } } } },
    additionalProperties: false,
  } }, (params, ctx) => {
    personOnly(ctx);
    refuseOnMemberPc(ctx.services, 'full-autark'); // 2.1.83: on a member's PC the mode is a CEO's word
    return signFullAutark(ctx.services, strokesOf(input(params).signature), ctx.services.clock.now());
  });

  table.add('security.endFullAutark', { agent: 'person', secure: true, params: { type: 'object', description: 'Switches Full Autark off. Person sessions only.', properties: {} } }, (_params, ctx) => {
    personOnly(ctx);
    return endFullAutark(ctx.services, ctx.services.clock.now());
  });
}
