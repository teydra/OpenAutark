// What a turn without a session reads before what is new: the handover the agent wrote when it compacted (else its latest
// answers that stayed in its run log), the person's latest lines word for word (no fold drops them), its context items as it folded them (context/items.ts) – newest kept when they are
// too many – and a few older lines the words of this turn find in its chats. The system prompt and the task come with the
// turn as always.
// Owns: that text. Never: advances a cursor, or fails a turn (a part that cannot be read is left out).

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { readFold, type Fold } from '../agents/compact.ts';
import { renderContext } from './delta.ts';
import { renderMessages } from './render.ts';
import { contextItems, itemText, type ContextItem } from './items.ts';

/** The most the items take together, and one of them. */
export const ITEMS_CHARS = 40_000;
const ITEM_CHARS = 1_500;
/** The person's latest lines that always come word for word, compacted or not. */
export const PERSON_CHARS = 8_000;
const HITS = 3;
const HIT_CHARS = 300;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const marker = (id: string, what = 'compacted') => `[${what} – restore: ${id}]`;

export interface FreshStart {
  agentId: string;
  thread: string;
  /** What this turn is about: the words the history is searched for. */
  focus?: string;
  /** The agent's latest answers kept in its run log, when there is no handover. */
  answers?: string;
}

export function freshStart(services: RuntimeServices, input: FreshStart): string | undefined {
  let fold: Fold | undefined;
  try { fold = readFold(services.db, input.agentId, input.thread); } catch { fold = undefined; }
  const all = contextItems(services, input.agentId, input.thread); // never throws: an unreadable part is left out
  const earlier = itemLines(services, input, fold, all);
  const parts = [
    fold?.handover ? `My handover:\n${fold.handover}` : input.answers,
    personLines(services, input.agentId, all, earlier.whole),
    earlier.text && `My earlier context, oldest first (each starts with its id; originals: context.restore):\n${earlier.text}`,
    hitLines(services, input, earlier.shown),
  ].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join('\n\n') : undefined;
}

/** An item's line as folded; `whole` when it shows the item's full text. */
function itemLine(services: RuntimeServices, agentId: string, fold: Fold | undefined, item: ContextItem): { line: string; whole: boolean } {
  if (fold?.hidden.includes(item.id)) return { line: marker(item.id), whole: false };
  const rewritten = fold?.rewritten[item.id];
  if (rewritten !== undefined) return { line: `${item.id} ${rewritten} ${marker(item.id)}`, whole: false };
  const text = itemText(services, agentId, item);
  return text.length <= ITEM_CHARS ? { line: `${item.id} ${text}`, whole: true } : { line: `${item.id} ${clip(text, ITEM_CHARS)} ${marker(item.id, 'shortened')}`, whole: false };
}

/** The items as folded, the newest that fit; `shown` – the ids a search need not bring again; `whole` – those shown in full. */
function itemLines(services: RuntimeServices, input: FreshStart, fold: Fold | undefined, all: ContextItem[]): { text: string; shown: Set<string>; whole: Set<string> } {
  const shown = new Set<string>();
  const whole = new Set<string>();
  try {
    const visible = all.filter((item) => fold?.before === undefined || item.at >= fold.before || fold.keep.includes(item.id));
    const out: string[] = [];
    let used = 0;
    let first = visible.length;
    while (first > 0) {
      const { line, whole: full } = itemLine(services, input.agentId, fold, visible[first - 1]);
      if (used + line.length > ITEMS_CHARS) break;
      used += line.length;
      out.unshift(line);
      shown.add(visible[--first].id);
      if (full) whole.add(visible[first].id);
    }
    const older = first + (all.length - visible.length);
    if (older) out.unshift(`[${older} older items compacted – restore: chat.search, or context.restore by id]`);
    return { text: out.join('\n'), shown, whole };
  } catch (error) {
    services.log.warn('the context items could not be read', { agentId: input.agentId, error: String(error) });
    return { text: '', shown, whole };
  }
}

/** The person's latest lines word for word, newest first up to PERSON_CHARS – whatever a fold did; those the items show whole are not repeated. */
function personLines(services: RuntimeServices, agentId: string, all: ContextItem[], whole: Set<string>): string | undefined {
  const out: string[] = [];
  let used = 0;
  try {
    for (const item of [...all].reverse()) {
      if (item.message?.authorKind !== 'human' || item.message.kind === 'status' || whole.has(item.id)) continue;
      let line = `${item.id} ${itemText(services, agentId, item, true)}`;
      if (used + line.length > PERSON_CHARS) {
        if (out.length) break;
        line = `${clip(line, PERSON_CHARS)} ${marker(item.id, 'shortened')}`;
      }
      used += line.length;
      out.unshift(line);
    }
  } catch (error) {
    services.log.warn('the person\'s lines could not be read', { agentId, error: String(error) });
  }
  return out.length ? `The person's latest words to me, word for word (oldest first):\n${out.join('\n')}` : undefined;
}

function hitLines(services: RuntimeServices, input: FreshStart, shown: Set<string>): string | undefined {
  const words = input.focus?.trim().slice(0, 500);
  if (!words) return undefined;
  try {
    const hits = services.chats.search(words, { memberId: input.agentId, limit: 40, ranked: true }).map((hit) => hit.message)
      .filter((message: Message) => !shown.has(message.id)).slice(0, HITS);
    if (!hits.length) return undefined;
    const rendered = renderMessages(renderContext(services, input.agentId), hits, { images: false }).lines;
    return `Older lines that may belong to this (chat.search finds more):\n${rendered.map((line) => clip(line, HIT_CHARS)).join('\n')}`;
  } catch (error) {
    services.log.warn('the history search failed', { agentId: input.agentId, error: String(error) });
    return undefined;
  }
}
