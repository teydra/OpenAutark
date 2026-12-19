// spend.note: an agent books what it bought into the spend journal beside the model costs (spend/ledger.ts), so anyone can
// trace it later (spend.list, Settings). How a purchase is weighed is the skill `money`.
// spend.used (16.12.2026): what a task used so far – the same number as its facts and split results – and the limit per
// task (settings ai.taskSpendUsd; tasks/ownership.ts spentCheck pauses past it).
// Owns: these tools. Never: limits, checks or refuses a purchase.

import { aiOf } from '../../../shared/model/system.ts';
import { spentText } from '../../../shared/text/run-cost.ts';
import { failure, json, text } from '../types.ts';
import { clip, defineTool, internal } from './util.ts';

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
    ctx.services.spend.record({ agentId: ctx.agent.id, ...booked });
    return json({ ok: true, booked });
  },
});

const used = defineTool<{ taskId?: string }>({
  name: 'spend.used',
  description: 'What a task has used so far – its turns and its split parts\' – and the company\'s limit per task.',
  inputSchema: { type: 'object', properties: { taskId: { type: 'string', description: 'Default: the task I work on.' } }, additionalProperties: false },
  category: 'think',
  needs: {},
  describe: () => internal('Read what the task used'),
  async run(args, ctx) {
    const id = args.taskId ?? ctx.taskId ?? ctx.split?.parentTaskId;
    const task = id ? ctx.services.tasks.get(id) : undefined;
    if (!task) return failure(id ? `No task ${id}.` : 'No task: name one with taskId.');
    const limit = aiOf(ctx.services.settings.get()).taskSpendUsd;
    return text(`${task.id}: ${task.spent ? spentText(task.spent) : 'nothing priced yet'} · ${limit ? `limit $${limit} per task, then Autark pauses it and asks` : 'no limit per task'}`);
  },
});

export const spendTools = [note, used];
