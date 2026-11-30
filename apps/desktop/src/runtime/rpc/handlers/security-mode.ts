// RPC handlers: the security mode's topic texts (owner 19.11.2026, Settings › Security). security.topics lists a mode's
// texts (each file, or the default with the person's name) – also for the person's phone with 'settings', to read;
// security.saveTopic writes one (null: back to the default) for the person only: an owner session marked `person` (the
// desktop window, main's own link, the person token) and the person's own phone on a secure transport (FX1: never the
// runtime.json token). An agent – its `wf` (owner scope with its name), an MCP lease, an
// external agent – hears that the texts are the person's: in Trust AI mode it changes the file itself, in Secure mode the
// app keeps them closed (runtime/security/topics.ts). The approvals (security.requests/answer/apps) live in
// security-approvals.ts.
// Owns: param checks and the person-only rule of these two methods. Never: reads or writes the files itself (topics.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { MAX_TOPIC_TEXT, SECURITY_MODES, SECURITY_TOPICS, TRUST_TOPICS } from '../../../shared/model/security-settings.ts';
import { input, oneOf, onlyKeys, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { securityTopics } from '../../security/topics.ts';
import { actorOf } from '../../settings/security-log.ts';
import { isPersonScope, requireTrustAgreementActor } from '../../security/rpc-guard.ts';


/** The answer an agent's call of security.saveTopic gets, in its own voice. */
export const SAVE_TOPIC_PERSON_ONLY = 'security.saveTopic is the person\'s own save from Settings › Security. '
  + 'In Trust AI mode I change a text by editing its file in <data>/security/trust/ when the person clearly wants the change; '
  + 'in Secure mode the texts are theirs and the app keeps them closed to me.';

export function register(table: HandlerTable): void {
  table.add('security.topics', { agent: 'open', params: {
    type: 'object',
    description: 'Every topic text of a mode (files or defaults).',
    properties: { mode: { type: 'string', enum: ['secure', 'trust', null] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return securityTopics(ctx.services).list(oneOf(o, 'mode', SECURITY_MODES));
  });

  table.add('security.saveTopic', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Writes one topic file; `text: null` deletes it (back to the default). Person sessions only.',
    properties: {
      mode: { type: 'string', enum: ['secure', 'trust', null] },
      topic: {
        type: 'string',
        enum: ['general', 'captcha', 'read', 'write', 'commands', 'web', 'computer', 'phone', 'message', 'publish', 'accounts', 'setup', 'team', 'money', null],
      },
      text: { type: ['string', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    if (!isPersonScope(ctx.scope)) throw new WorkforceError('forbidden', SAVE_TOPIC_PERSON_ONLY);
    const o = input(params);
    const mode = oneOf(o, 'mode', SECURITY_MODES);
    const topic = oneOf(o, 'topic', SECURITY_TOPICS);
    const value = o.text === null ? null : text(o, 'text', { max: MAX_TOPIC_TEXT, allowEmpty: true, multiline: true });
    const { services } = ctx;
    const by = actorOf(ctx.scope, { person: () => services.settings.get().profile.name || 'The owner', agent: (agentId) => services.org.get(agentId)?.name });
    return securityTopics(services).save(mode, topic, value, by);
  });

  table.add('security.saveTrustAgreement', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Changes one Trust AI agreement from a runtime-bound agent session, with that agent in the change log.',
    properties: {
      topic: {
        type: 'string',
        enum: ['publish', 'read', 'write', 'commands', 'web', 'computer', 'phone', 'message', 'accounts', 'setup', 'team', 'money', 'general', 'captcha', null],
      },
      text: { type: ['string', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    requireTrustAgreementActor(ctx);
    const o = input(params);
    const topic = oneOf(o, 'topic', TRUST_TOPICS);
    const value = o.text === null ? null : text(o, 'text', { max: MAX_TOPIC_TEXT, multiline: true });
    return securityTopics(ctx.services).save('trust', topic, value, () => requireTrustAgreementActor(ctx));
  });
}
