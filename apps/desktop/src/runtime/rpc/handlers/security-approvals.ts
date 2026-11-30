// RPC handlers of the security requests (Sicher-Runde 19.11.2026): the waiting requests, the person's answer and the apps
// with a window on this PC (for the computer-use list). The requests are also to-dos, so every phone sees and answers them
// like the to-do (FX1 H1): 'once'/'decline' from any of the person's sessions, 'setting'/'place' – they open a switch –
// from the owner's window or phone, a colleague's count as 'once' (security/rpc-guard.ts answerAs). Never an agent's `wf` or a
// runtime.json token (declared 'person', security/rpc-needs.ts; the service checks its caller again).
// Owns: param checks and scope rules. Never: decides or applies an answer (security/service.ts).

import type { ApprovalAnswer } from '../../../shared/model/security-settings.ts';
import { id, input, oneOf, onlyKeys } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { windowApps } from '../../security/apps.ts';
import { answerAs } from '../../security/rpc-guard.ts';

const ANSWERS: readonly ApprovalAnswer[] = ['once', 'setting', 'place', 'decline'];

export function register(table: HandlerTable): void {
  table.add('security.requests', { agent: 'open', params: { type: 'object', description: 'The approval requests still waiting for the person.', properties: {} } }, (_params, ctx) => ctx.services.security.requests());
  table.add('security.answer', { agent: 'person', params: {
    type: 'object',
    description: 'The person\'s answer; \'setting\' opens the switch, \'place\' adds the folder or app to its list. Person sessions only.',
    properties: { id: { type: ['string', 'null'], maxLength: 128 }, answer: { type: 'string', enum: ['once', 'setting', 'place', 'decline', null] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    ctx.services.security.answer(id(o), answerAs(ctx.scope, oneOf(o, 'answer', ANSWERS)));
    return { ok: true as const };
  });
  table.add('security.apps', { agent: 'open', params: { type: 'object', description: 'Apps with a window on this PC right now (process names), for the computer-use list.', properties: {} } }, (_params, ctx) => windowApps(ctx.services));
}
