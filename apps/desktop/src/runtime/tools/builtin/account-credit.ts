// accounts.credit_only (#504; owner 10.12.2026: in Trust AI mode the agents set this too, the person never has to):
// a named agent of this company confirms a direct Anthropic API key as credit-only, or removes that, for every PC of the
// company – what the person does in Settings › Models. The provider enforces nothing, so the Console check in the
// description stands where the person's own word stood. Secure mode: only the person.
// Category 'account', gate 'accounts' like accounts.update; no guest from another PC or company runs it.
// Owns: this call and its answer. Never: reads a key or switches paid use on.

import { securityOf } from '../../../shared/model/system.ts';
import { directCreditAccount } from '../../accounts/credit-owner.ts';
import { creditRefusal, trustAgent } from '../../security/rpc-guard.ts';
import { cleanLabel } from '../../context/setup-facts.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, text } from '../types.ts';
import { defineTool } from './util.ts';

type CreditArgs = { id: string; approve: boolean };

const refused = (ctx: ToolContext): string | undefined => (ctx.fromCompany === undefined && ctx.fromPc === undefined
  && securityOf(ctx.services.settings.get()).mode === 'trust' ? undefined : creditRefusal(ctx.services));

const creditOnly = defineTool<CreditArgs>({
  name: 'accounts.credit_only',
  description: 'Confirms a stored Anthropic API key as credit-only (approve: false removes that), for every PC of the company: it may then serve while paid use is off, once every plan is out of quota. I approve only after I checked this key\'s organization in Anthropic Console: no payment card, auto-reload off, credits left. Anthropic does not enforce credit-only; with a card and auto-reload this key would spend money. Approving also ends a "no credits left" pause. Settings and the security log name me.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 80, description: 'The account, as accounts.update lists it.' },
      approve: { type: 'boolean', description: 'true confirms credit-only use (and switches the key\'s plan credits on); false removes it.' },
    },
    required: ['id', 'approve'],
    additionalProperties: false,
  },
  category: 'account',
  needs: { gate: 'accounts' },
  refusedNow: refused,
  describe: (args) => ({ summary: `${args.approve ? 'Confirm' : 'Remove'} credit-only use of account ${args.id}`, resource: 'accounts', reversible: true, external: false }),
  async run(args, ctx) {
    const no = refused(ctx);
    if (no) return failure(no);
    const { accounts } = ctx.services;
    const port = accounts.creditOwner;
    if (!port) return failure('Credit-only approval is not available here.');
    const account = accounts.get(args.id);
    if (!account) return failure(`No account "${args.id}". accounts.update lists them with their ids.`);
    const name = cleanLabel(account.label, account.email);
    const by = trustAgent(ctx.services, ctx.agent.id);
    if (!args.approve) {
      port.revoke(account.id, by);
      return text(`Removed the credit-only approval of ${name}, on every PC of the company.`);
    }
    if (!directCreditAccount({ ...account, credits: true })) return failure(`${name} cannot be approved: only a stored API key on the built-in Anthropic endpoint can.`);
    const switchedOn = account.credits !== true;
    try {
      if (switchedOn) accounts.update(account.id, { credits: true });
      await port.approve(account.id, by);
    } catch (error) {
      if (switchedOn) accounts.update(account.id, { credits: false });
      return failure(`${name} was not approved: ${(error as Error).message.slice(0, 200)}`);
    }
    return text(`${name} is approved for credit-only use on every PC of the company; a linked PC takes it as soon as it syncs.${switchedOn ? ' I also switched its plan credits on.' : ''} While paid use is off it serves only once every plan that fits is out of quota.`);
  },
});

export const accountCreditTools: ToolDef[] = [creditOnly];
