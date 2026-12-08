// RPC handlers of the AI texts (KI-Texte 02.12.2026): texts.feed / texts.check (the text feed from GitHub – the state, a look
// now), texts.company / texts.setCompany (the company's own copy of the standard "How I work" and of the language
// agreement – Settings › AI), agents.prompt (an agent's system prompt as it reads it now, part by part, with its editable
// texts) and agents.setText (an agent's own copy of a text; an agent may change its own, a colleague's needs 'setup').
// Owns: param checks and who may call. Never: reads or writes the texts itself (texts/blocks.ts).

import '../../../shared/api/methods-texts.ts'; // the method shapes (module augmentation)
import { id, input, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { ownAgent } from '../../security/rpc-needs.ts';
import { agentPrompt, companyBlocks, feedView, MAX_BLOCK_TEXT, setAgentText, setCompanyText } from '../../texts/blocks.ts';

const value = (o: Record<string, unknown>) => (o.text === null ? null : text(o, 'text', { max: MAX_BLOCK_TEXT, allowEmpty: true, multiline: true }));

export function register(table: HandlerTable): void {
  table.add('texts.feed', { agent: 'open', params: { type: 'object', description: 'The text feed\'s state: when it looked, the texts and tasks it brought.', properties: {}, additionalProperties: false } },
    (_params, ctx) => feedView(ctx.services));

  table.add('texts.check', { agent: 'setup', params: { type: 'object', description: 'Looks at the text feed on GitHub now, then returns its state.', properties: {}, additionalProperties: false } },
    async (_params, ctx) => {
      await ctx.services.texts?.refresh('manual', { force: true });
      return feedView(ctx.services);
    });

  table.add('texts.company', { agent: 'open', params: { type: 'object', description: 'The company\'s texts: the standard "How I work", the company\'s own lines that add to it (company-how) and the language agreement, each with its level.', properties: {}, additionalProperties: false } },
    (_params, ctx) => companyBlocks(ctx.services));

  table.add('texts.setCompany', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Writes the company\'s own copy of a text (id "how", "company-how" or "language"); text null removes it, so the standard stands again.',
    properties: { id: { type: 'string', enum: ['how', 'company-how', 'language'] }, text: { type: ['string', 'null'] } },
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
    description: 'Writes an agent\'s own copy of a text – id how, system, language, security/trust/<topic> or human; text null removes it, so the company\'s text or the standard stands for it again.',
    properties: { agentId: { type: ['string', 'null'], maxLength: 128 }, id: { type: 'string', maxLength: 64 }, text: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return setAgentText(ctx.services, id(o, 'agentId'), text(o, 'id', { max: 64 }), value(o));
  });
}
