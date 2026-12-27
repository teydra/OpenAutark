// The agent's hold on its own context (CEO 14.12.2026): compact – without arguments it says how and lists the items, with
// them it folds (agents/compact.ts; it applies at the next turn) – and context.restore, which reads an original again.
// A message goes by its chat and number ("1.1.2 #57", context/message-ref.ts), a tool call by its id; the fold keeps the store's ids.
// Owns: the two definitions. Never: another agent's or thread's context.

import type { ToolContext, ToolDef } from '../types.ts';
import { text } from '../types.ts';
import { threadKey } from '../../../shared/model/origin.ts';
import { applyFold, byItem, HANDOVER_CHARS, hardLimit, HOW_TO_COMPACT, MIN_HANDOVER_CHARS, readFold, REWRITE_CHARS, type FoldChange } from '../../agents/compact.ts';
import { SessionStore } from '../../agents/sessions.ts';
import { contextItems, itemRef, itemText, originalItem } from '../../context/items.ts';
import { goneLine } from '../../context/gone-lines.ts';
import { storeIdOf } from '../../context/message-ref.ts';
import { settleOrders, type OrdersChange } from '../../context/orders.ts';
import { whole } from '../outputs.ts';
import { defineTool, internal } from './util.ts';

const LISTED = 200;
const ID = { type: 'string', minLength: 1, maxLength: 80 };
const IDS = { type: 'array', maxItems: 200, items: { type: 'string', minLength: 1, maxLength: 170 } };

/**
 * The call's names as the store's ids ("#57" in the turn's chat; a range "a..b" side by side, b in a's chat when it names
 * none), and `said`, which turns a store id back into what the agent wrote – for the names that matched nothing.
 */
function storeIds(ctx: ToolContext, args: FoldChange & OrdersChange) {
  const given = new Map<string, string>();
  const one = (name: string, chat = ctx.conversationId): string => {
    const id = storeIdOf(ctx.services.chats, name, chat);
    if (!given.has(id)) given.set(id, name);
    return id;
  };
  const range = (entry: string): string => {
    const [from, to] = entry.split('..');
    if (to === undefined) return one(from);
    const first = one(from);
    return `${first}..${one(to, ctx.services.chats.message(first)?.conversationId ?? ctx.conversationId)}`;
  };
  const change: FoldChange & OrdersChange = {
    ...args,
    ...(args.hideBefore !== undefined ? { hideBefore: one(args.hideBefore) } : {}),
    ...(args.keep ? { keep: args.keep.map((name) => one(name)) } : {}),
    ...(args.hide ? { hide: args.hide.map(range) } : {}),
    ...(args.rewrite ? { rewrite: args.rewrite.map((entry) => ({ ...entry, id: one(entry.id) })) } : {}),
    ...(args.done ? { done: args.done.map((name) => one(name)) } : {}),
    ...(args.replaced ? { replaced: args.replaced.map((entry) => ({ id: one(entry.id), by: one(entry.by) })) } : {}),
  };
  const said = (wrong: string) => [...given].reduce((out, [id, name]) => out.split(id).join(name), wrong);
  return { change, said };
}

const compact = defineTool<FoldChange & OrdersChange>({
  name: 'compact',
  description: 'Makes my context small: I hand over to myself and drop what is used up. Good moments are a finished piece, a new topic, a context grown large, or Autark asking. Without arguments it shows how, with my items and their ids. What I keep or rewrite is not lost: context.restore returns its original, a chat line for as long as its chat keeps it; of an older tool output I only hid, just the beginning may be left.',
  inputSchema: {
    type: 'object',
    properties: {
      handover: { type: 'string', maxLength: HANDOVER_CHARS, description: `Replaces everything before now, in ${MIN_HANDOVER_CHARS} to ${HANDOVER_CHARS.toLocaleString('en-US')} characters (about ${(HANDOVER_CHARS / 6).toLocaleString('en-US')} words): the next step and how I check it, real blockers, the rules I am under.` },
      hideBefore: { ...ID, description: 'Everything older than this item goes …' },
      keep: { ...IDS, description: '… except these.' },
      hide: { ...IDS, description: 'Ids or ranges "id..id" to take out.' },
      rewrite: {
        type: 'array', maxItems: 50, description: 'My short text in an item\'s place.',
        items: { type: 'object', properties: { id: ID, text: { type: 'string', minLength: 1, maxLength: REWRITE_CHARS } }, required: ['id', 'text'], additionalProperties: false },
      },
      done: { ...IDS, description: 'The person\'s lines that are finished.' },
      replaced: { type: 'array', maxItems: 50, description: 'A newer line of the person replaces an older one.', items: { type: 'object', properties: { id: ID, by: ID }, required: ['id', 'by'], additionalProperties: false } },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(Object.keys(args).length ? 'Compact my context' : 'How to compact'),
  async run(args, ctx) {
    const thread = threadKey(ctx);
    const items = contextItems(ctx.services, ctx.agent.id, thread);
    if (!Object.keys(args).length) {
      const fold = byItem(readFold(ctx.services.db, ctx.agent.id, thread), items);
      const shown = items.filter((item) => !fold?.hidden.includes(item.id) && (fold?.before === undefined || item.at >= fold.before || fold.keep.includes(item.id)));
      const rows = shown.slice(-LISTED).map((item) => {
        const full = fold?.rewritten[item.id] ?? itemText(ctx.services, ctx.agent.id, item);
        return `${itemRef(item)} · ~${Math.ceil(full.length / 4)} tokens · ${full.replace(/\s+/g, ' ').slice(0, 90)}`;
      });
      if (shown.length > LISTED) rows.unshift(`(${shown.length - LISTED} older items not listed; hideBefore the first id below takes them out too)`);
      const session = new SessionStore(ctx.services.db).newest(ctx.agent.id, thread);
      const size = session?.contextTokens ? `Context: ~${Math.round(session.contextTokens / 1000)}k of ${Math.round(hardLimit(session.contextWindow) / 1000)}k tokens at my last turn's end.\n\n` : '';
      return whole(text(`${size}${HOW_TO_COMPACT}\n\nMy context items, oldest first:\n${rows.join('\n') || '(none yet)'}`)); // every row: cut, I could not name them
    }
    const { change: named, said } = storeIds(ctx, args);
    const { done, replaced, ...change } = named;
    const folds = Object.keys(change).length > 0;
    // One transaction: a fold that refuses (a too-short handover) leaves the orders as they were too – an error means nothing changed.
    let changed = false;
    const unknown = ctx.services.db.tx(() => {
      const wrong = settleOrders(ctx.services, ctx.agent.id, { done, replaced });
      if (!folds) return wrong;
      const fold = applyFold(ctx.services.db, ctx.agent.id, thread, change, items, ctx.services.clock.now());
      changed = fold.changed;
      return [...wrong, ...fold.unknown];
    });
    // A plain receipt (CEO 19.12.2026): a hint about "starting fresh" or a check of the handover gave the agent a topic of its own,
    // which its next line to the person then carried ("I compacted my context. The handover lists …").
    const next = changed ? ' The changes apply from my next turn.' : folds ? ' Nothing new to fold.' : '';
    return text(`Done.${next}${unknown.length ? ` No item or line of the person of mine: ${unknown.map(said).join(', ')}.` : ''}`);
  },
});

const restore = defineTool<{ id: string }>({
  name: 'context.restore',
  description: 'Returns the exact original of a compacted or shortened item: a message by its chat and number ("1.1.2 #57"), a call by its id. Of an older tool output just the beginning may be left; it says so then.',
  inputSchema: { type: 'object', properties: { id: ID }, required: ['id'], additionalProperties: false },
  category: 'read',
  needs: {},
  describe: (args) => internal(`Restore ${args.id}`),
  async run(args, ctx) {
    const original = originalItem(ctx.services, ctx.agent.id, storeIdOf(ctx.services.chats, args.id, ctx.conversationId));
    return whole(text(original ?? goneLine(ctx.services, ctx.agent.id, args.id, ctx.conversationId) ?? `No item of mine is ${args.id}; chat.read with query finds older lines.`)); // bounded by originalItem, not cut again
  },
});

export const compactTools: ToolDef[] = [compact, restore];
