// What a turn without a session reads before what is new: the handover the agent wrote when it compacted, its latest
// answers that stayed in its run log (since that handover), its context items as it folded them (context/items.ts) – newest
// kept when they are too many – and a few older lines the words of this turn find in its chats (never one a newer line
// replaced). The system prompt, the live sections – the person's words among them, word for word (context/orders.ts) – and
// the task come with the turn as always.
// Owns: that text. Never: advances a cursor, or fails a turn (a part that cannot be read is left out).

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { byItem, readFold, type Fold } from '../agents/compact.ts';
import { renderContext } from './delta.ts';
import { renderMessages } from './render.ts';
import { contextItems, itemText, type ContextItem } from './items.ts';
import { replacedLines } from './orders.ts';

/** The header of the handover I wrote with `compact`. */
export const WHERE_I_STAND = 'Where I stand:';

/** The most the items take together, and one of them. */
export const ITEMS_CHARS = 40_000;
const ITEM_CHARS = 1_500;
const HITS = 3;
const HIT_CHARS = 300;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
// CEO 19.12.2026: these labels name what follows, never the compaction behind it – agents told the person about it.
const marker = (id: string, what = 'taken out') => `[${what} – restore: ${id}]`;

export interface FreshStart {
  agentId: string;
  thread: string;
  /** What this turn is about: the words the history is searched for. */
  focus?: string;
  /** The agent's latest answers kept in its run log; beside a handover only those written after it. */
  answers?: string;
  /** The chat whose lines after `after` are new in this turn: they stand below as new, never also as older hits. */
  unseen?: { conversationId: string; after: number };
}

export function freshStart(services: RuntimeServices, input: FreshStart): string | undefined {
  let fold: Fold | undefined;
  try { fold = readFold(services.db, input.agentId, input.thread); } catch { fold = undefined; }
  const all = contextItems(services, input.agentId, input.thread); // never throws: an unreadable part is left out
  fold = byItem(fold, all);
  const earlier = itemLines(services, input, fold, all);
  const parts = [
    fold?.handover && `${WHERE_I_STAND}\n${fold.handover}`,
    input.answers,
    earlier.text && `My earlier items, oldest first (each starts with its id; originals: context.restore):\n${earlier.text}`,
    hitLines(services, input, earlier.shown),
  ].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join('\n\n') : undefined;
}

/** An item's line as folded. */
function itemLine(services: RuntimeServices, agentId: string, fold: Fold | undefined, item: ContextItem): string {
  if (fold?.hidden.includes(item.id)) return marker(item.id);
  const rewritten = fold?.rewritten[item.id];
  if (rewritten !== undefined) return `${item.id} ${rewritten} ${marker(item.id)}`;
  const text = itemText(services, agentId, item);
  return text.length <= ITEM_CHARS ? `${item.id} ${text}` : `${item.id} ${clip(text, ITEM_CHARS)} ${marker(item.id, 'shortened')}`;
}

/** The items as folded, the kept and the newest that fit; `shown` – the ids a search need not bring again. */
function itemLines(services: RuntimeServices, input: FreshStart, fold: Fold | undefined, all: ContextItem[]): { text: string; shown: Set<string> } {
  const shown = new Set<string>();
  try {
    const visible = all.filter((item) => fold?.before === undefined || item.at >= fold.before || fold.keep.includes(item.id));
    // The budget goes to what I asked to keep first, then to the newest.
    const keep = new Set(fold?.keep);
    const ranked = visible.toReversed().sort((a, b) => Number(keep.has(b.id)) - Number(keep.has(a.id)));
    const lines = new Map<string, string>();
    let used = 0;
    for (const item of ranked) {
      const line = itemLine(services, input.agentId, fold, item);
      if ((used += line.length) > ITEMS_CHARS) break;
      lines.set(item.id, line);
      shown.add(item.id);
    }
    const out = visible.flatMap((item) => lines.get(item.id) ?? []);
    const older = all.length - out.length;
    if (older) out.unshift(`[${older} older items left out – restore: chat.read with query, or context.restore by id]`);
    return { text: out.join('\n'), shown };
  } catch (error) {
    services.log.warn('the context items could not be read', { agentId: input.agentId, error: String(error) });
    return { text: '', shown };
  }
}

function hitLines(services: RuntimeServices, input: FreshStart, shown: Set<string>): string | undefined {
  const words = input.focus?.trim().slice(0, 500);
  if (!words) return undefined;
  try {
    const replaced = replacedLines(services, input.agentId);
    const hits = services.chats.search(words, { memberId: input.agentId, limit: 40, ranked: true }).map((hit) => hit.message)
      .filter((message: Message) => !shown.has(message.id) && !replaced.has(message.id) && !(message.conversationId === input.unseen?.conversationId && message.seq > input.unseen.after)).slice(0, HITS);
    if (!hits.length) return undefined;
    const rendered = renderMessages(renderContext(services, input.agentId), hits, { images: false }).lines;
    return `Older lines that may belong to this (chat.read with query finds more):\n${rendered.map((line) => clip(line, HIT_CHARS)).join('\n')}`;
  } catch (error) {
    services.log.warn('the history search failed', { agentId: input.agentId, error: String(error) });
    return undefined;
  }
}
