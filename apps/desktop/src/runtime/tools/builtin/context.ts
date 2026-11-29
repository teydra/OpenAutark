// The main AI's hold on its own working context (owner 28.10. / 29.11.2026): context.fold takes items out, puts its own short
// text in an item's place or leaves a hand-over (context/ledger/fold.ts – it applies at the next turn, on the same model and
// session start), context.list shows the items with their ids and sizes, context.restore {ids, keep?} brings condensed or
// hidden parts back as this tool's output (context/ledger/restore.ts). Reached through tools.find / tools.call; the stamp
// under a condensed text and the live block's "## My context" name them.
// Owns: the definitions and their short specs. Never: another agent's or thread's ledger.

import type { ToolDef } from '../types.ts';
import { text } from '../types.ts';
import { threadKey } from '../../../shared/model/origin.ts';
import { MAX_RESTORE_IDS, restoreFetched } from '../../context/ledger/restore.ts';
import { CONDENSE_IDS, HANDOVER_CHARS, HIDE_IDS, foldContext, listContext, type FoldInput } from '../../context/ledger/fold.ts';
import { PIN_TURNS } from '../../../shared/model/context-ledger.ts';
import { defineTool, internal } from './util.ts';

const ID = { type: 'string', minLength: 1, maxLength: 16, description: 'An item id such as t17 or m4.' };

const restore = defineTool<{ ids: string[]; keep?: boolean }>({
  name: 'context.restore',
  description: `Brings condensed or hidden parts of my context back for ${PIN_TURNS} turns, as the output.`,
  inputSchema: {
    type: 'object',
    properties: {
      ids: { type: 'array', minItems: 1, maxItems: MAX_RESTORE_IDS, items: { type: 'string', minLength: 2, maxLength: 16 }, description: 'From their stamps.' },
      keep: { type: 'boolean', description: 'true: for good; false lets a kept one go.' },
    },
    required: ['ids'], additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: (args) => internal(`Restore ${args.ids.slice(0, 5).join(', ')}${args.keep ? ' (keep)' : ''}`),
  async run(args, ctx) {
    return text(await restoreFetched(ctx.services, ctx.agent.id, threadKey(ctx), { ids: args.ids, ...(args.keep !== undefined ? { keep: args.keep } : {}) }));
  },
});

const fold = defineTool<FoldInput>({
  name: 'context.fold',
  description: 'Makes my context smaller from my next turn on: takes items out (hide, or hideBefore an id but keep), puts my own '
    + 'short text in an item\'s place (condense – shown as condensed; a person\'s line becomes keywords) or leaves a hand-over '
    + 'to myself that stays whole. Nothing is lost: context.restore brings any item back; context.list shows the ids. '
    + 'My newest turn and the person\'s open words stay as they are.',
  inputSchema: {
    type: 'object',
    properties: {
      hide: { type: 'array', maxItems: HIDE_IDS, items: ID, description: 'Items I no longer need.' },
      hideBefore: { ...ID, description: 'Everything older than this item …' },
      keep: { type: 'array', maxItems: HIDE_IDS, items: ID, description: '… but these.' },
      condense: {
        type: 'array', maxItems: CONDENSE_IDS, description: 'My short text in an item\'s place: every value that matters kept, at most 60 % of the original.',
        items: { type: 'object', properties: { id: ID, text: { type: 'string', minLength: 1, maxLength: 4000 } }, required: ['id', 'text'], additionalProperties: false },
      },
      handover: { type: 'string', maxLength: HANDOVER_CHARS, description: 'What I work on and for whom, what I decided, the exact names, paths and values I need again, what I do next.' },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Fold my context${args.hide?.length ? ` · hide ${args.hide.length}` : ''}${args.hideBefore !== undefined ? ` · before ${args.hideBefore}` : ''}${args.condense?.length ? ` · condense ${args.condense.length}` : ''}${args.handover ? ' · hand-over' : ''}`),
  async run(args, ctx) {
    return text(foldContext(ctx.services, { agentId: ctx.agent.id, thread: threadKey(ctx), runId: ctx.runId }, args));
  },
});

const list = defineTool<{ after?: string; minTokens?: number }>({
  name: 'context.list',
  description: 'My older context items, oldest first: id, kind, tokens, condensed or hidden, first words – what context.fold and context.restore take.',
  inputSchema: {
    type: 'object',
    properties: {
      after: { type: 'string', maxLength: 16, description: 'The last id of the page before.' },
      minTokens: { type: 'integer', minimum: 0, description: 'Only items that take at least this many tokens now.' },
    },
    additionalProperties: false,
  },
  category: 'read',
  needs: {},
  describe: () => internal('List my context'),
  async run(args, ctx) {
    return text(listContext(ctx.services, { agentId: ctx.agent.id, thread: threadKey(ctx) }, args));
  },
});

export const contextTools: ToolDef[] = [fold, list, restore];
