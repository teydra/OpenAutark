// RPC handlers of the AI texts (KI-Texte 02.12.2026): texts.setCompany (the company page, and a copy of "How I work" or
// the language agreement written before – Settings › AI), agents.prompt (an agent's system prompt as it reads it now, part by part, with its editable
// texts) and agents.setText (an agent's own copy of a text; an agent may change its own, a colleague's needs 'setup').
// Owns: param checks and who may call. Never: reads or writes the texts itself (texts/blocks.ts).

import '../../../shared/api/methods-texts.ts'; // the method shapes (module augmentation)
import { id, input, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { ownAgent } from '../../security/rpc-needs.ts';
import { agentPrompt, MAX_BLOCK_TEXT, setAgentText, setCompanyText } from '../../texts/blocks.ts';

const value = (o: Record<string, unknown>) => (o.text === null ? null : text(o, 'text', { max: MAX_BLOCK_TEXT, allowEmpty: true, multiline: true }));

export function register(table: HandlerTable): void {
  table.add('texts.setCompany', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Writes the company instructions template (id "instructions"), the company page (id "company-how"), or a copy of "how" or "language" that stands from before; text null removes it, so Autark\'s text stands again.',
    properties: { id: { type: 'string', enum: ['instructions', 'how', 'company-how', 'language'] }, text: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return setCompanyText(ctx.services, text(o, 'id', { max: 16 }), value(o));
  });

  table.add('agents.prompt', { agent: 'open', params: {
    type: 'object',
    description: 'An agent\'s system prompt as it reads it now, part by part, with its editable texts and placeholders.',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => agentPrompt(ctx.services, id(input(params), 'agentId')));

  table.add('agents.setText', { agent: ownAgent('setup'), secure: true, params: {
    type: 'object',
    description: 'Writes an agent\'s own text – id instructions (its template), system (who it is), or a copy of how, language or security/trust/<topic> that stands from before; text null removes it, so the company\'s text or Autark\'s stands for it again.',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 }, id: { type: 'string', maxLength: 64 }, text: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return setAgentText(ctx.services, id(o, 'agentId'), text(o, 'id', { max: 64 }), value(o));
  });
}
