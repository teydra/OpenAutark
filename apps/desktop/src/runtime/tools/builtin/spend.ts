// spend.note: an agent books what it bought into the spend journal beside the model costs (spend/ledger.ts), so anyone can
// trace it later (spend.list, Settings). How a purchase is weighed is the skill `money`.
// What a task used so far and the limit per task (spend.used, 16.12.2026) a task read whole names since the simpler tool
// set (19.12.2026): tasks.list with an id, of which spend.used is an old name (tasks-list.ts).
// Owns: this tool. Never: limits, checks or refuses a purchase.

import { failure, json } from '../types.ts';
import { clip, defineTool, internal } from './util.ts';
import { workTask } from '../work-task.ts';

const KINDS = ['purchase', 'subscription', 'ads', 'other'] as const;

/** The journal's one reference line: what it was, where the receipt is, when it renews. */
export function spendRef(args: { what: string; receipt?: string; renewal?: string }): string {
  return [args.what.trim(), args.receipt?.trim() && `receipt: ${args.receipt.trim()}`, args.renewal?.trim() && `renews: ${args.renewal.trim()}`].filter(Boolean).join(' · ');
}

const note = defineTool<{ amount: number; currency: string; what: string; kind?: (typeof KINDS)[number]; receipt?: string; renewal?: string }>({
  name: 'spend.note',
  description: 'Books money I spent, so that anyone can trace it.',
  inputSchema: {
    type: 'object',
    properties: {
      amount: { type: 'number', minimum: 0 }, currency: { type: 'string', description: 'ISO code.' },
      what: { type: 'string', minLength: 1, maxLength: 120, description: 'What and why.' }, kind: { type: 'string', enum: [...KINDS] },
      receipt: { type: 'string', maxLength: 120, description: 'A file id, a path or an order number.' }, renewal: { type: 'string', maxLength: 20, description: 'When a subscription renews.' },
    },
    required: ['amount', 'currency', 'what'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Book ${args.amount} ${args.currency}: ${clip(args.what, 60)}`),
  async run(args, ctx) {
    const booked = { amount: args.amount, currency: args.currency, kind: args.kind ?? 'purchase', ref: spendRef(args) };
    if (args.amount === 0) return failure('Nothing booked: the amount is 0.');
    if (!args.what.trim()) return failure('Nothing booked: say what it was for.');
    ctx.services.spend.record({ agentId: ctx.agent.id, ...booked, taskId: workTask(ctx).taskId });
    return json({ ok: true, booked });
  },
});

export const spendTools = [note];
