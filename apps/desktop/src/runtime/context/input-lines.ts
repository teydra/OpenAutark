// The lines of a chat as an agent's input reads them (12.12.2026): a status echo (shared/model/status-echo.ts) is left out
// and counts against no window – a busy task thread is mostly echoes, and its newest 60 rows must be 60 lines someone needs.
// Owns: that paging. Never: renders a line or moves a cursor.

import type { Message } from '../../shared/model/chat.ts';
import { isStatusEcho } from '../../shared/model/status-echo.ts';
import type { RuntimeServices } from '../contracts.ts';

const PAGE = 200;

/**
 * Up to `limit` lines without echoes, oldest first: the first after `afterSeq`, else the newest before `beforeSeq`.
 * `keep`: a reader's own further cut (a settled page leaves out live rows) – the page stays full past them too.
 * `through`: as far as a reader's cursor may pass – the newest row read, echoes included; the last returned line when a
 * forward read holds more than it returns.
 */
export function inputLines(chats: Pick<RuntimeServices['chats'], 'messages'>, conversationId: string, options: { afterSeq?: number; beforeSeq?: number; limit: number; keep?: (message: Message) => boolean }): { lines: Message[]; through: number } {
  const forward = options.afterSeq !== undefined;
  let { afterSeq, beforeSeq } = options;
  let lines: Message[] = [];
  let through = 0;
  for (;;) {
    const page = chats.messages(conversationId, { afterSeq, beforeSeq, limit: PAGE });
    const kept = page.filter((message) => !isStatusEcho(message) && (options.keep?.(message) ?? true));
    lines = forward ? [...lines, ...kept] : [...kept, ...lines];
    through = Math.max(through, page.at(-1)?.seq ?? 0);
    if (lines.length >= options.limit || page.length < PAGE) break;
    if (forward) afterSeq = page.at(-1)!.seq; else beforeSeq = page[0]!.seq;
  }
  if (forward && lines.length > options.limit) return { lines: lines.slice(0, options.limit), through: lines[options.limit - 1]!.seq };
  return { lines: forward ? lines : lines.slice(-options.limit), through };
}
