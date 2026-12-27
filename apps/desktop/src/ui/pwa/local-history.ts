// A phone can take a conversation on one page of the feed and its messages on another.
// A number can even name a different chat in between. The phone shows a row only next to
// its sampled parent (unitChatRef). A live answer can instead name its destination in meta.
// Owns: separating those lists until their rows agree. Never: proves delivery, edits a unit or rebinds a draft.

import type { Message } from '../../shared/model/chat.ts';
import { coversLine } from '../../shared/model/chat-ref.ts';
import { chatRefOfRow } from '../../shared/model/from-row.ts';
import { dropMessage, forgetChat, forgetLines, messages, putMessage, setLocalLines } from '../lib/chat-lines.ts';
import { isSending } from '../lib/chat-order.ts';
import { lineOf } from './unit-views.ts';

type Row = Record<string, unknown>;
type LocalLine = Message & { unitChatRef?: string | null };

/** The reference of a chat's row. */
export const parentOf = (chat?: Row): string | undefined => chat && chatRefOfRow(chat);

/** null: this phone stored the line before 0.3.76-beta.11, and the PC does not send it again for a reference alone. */
export function localLine(row: Row): LocalLine {
  return Object.assign(lineOf(row), { unitChatRef: typeof row.chat_ref === 'string' && row.chat_ref ? row.chat_ref : null });
}

export function belongs(line: LocalLine, id: string, ref?: string): boolean {
  if (line.conversationId !== id) return false;
  if (line.unitChatRef === null) return !!ref && coversLine(ref, id, line.createdAt);
  return (line.unitChatRef === undefined ? line.meta?.chatRef : line.unitChatRef) === ref;
}

export class LocalHistory {
  /** A removal names only the line. */
  private readonly location = new Map<string, string>();
  /** Rows whose matching chat has not arrived. At most one entry per stored line. */
  private readonly waiting = new Map<string, Map<string, Message>>();

  private hold(line: Message): void {
    const id = line.conversationId;
    let rows = this.waiting.get(id);
    if (!rows) this.waiting.set(id, rows = new Map());
    rows.set(line.id, line);
  }

  /** For the first whole read, before any changes. */
  include(line: Message, chat?: Row): boolean {
    this.location.set(line.id, line.conversationId);
    if (chat && belongs(line, line.conversationId, parentOf(chat))) return true;
    this.hold(line);
    return false;
  }

  /** A message may move even if neither chat changed on this page. */
  change(id: string, row: Row | null, chats: ReadonlyMap<string, Row>): void {
    const before = this.location.get(id);
    if (before) {
      this.waiting.get(before)?.delete(id);
      this.location.delete(id);
    }
    const line = row && localLine(row);
    const show = line && this.include(line, chats.get(line.conversationId));
    if (before && (!show || before !== line?.conversationId)) dropMessage(before, id);
    if (line && show) putMessage(line, true, false);
  }

  /** Only a different parent invalidates a list. A newly arrived chat may have lines waiting for it. */
  replace(id: string, chat: Row | null, changed: boolean): void {
    if (changed || !chat) {
      if (chat) for (const line of messages.get(id)?.peek() ?? []) {
        if (!isSending(line) && this.location.get(line.id) === id) this.hold(line);
      }
      if (chat) forgetLines(id); else forgetChat(id);
    }
    const held = this.waiting.get(id);
    if (!held || !chat) return;
    const ready: Message[] = [];
    for (const [key, line] of held) if (belongs(line, id, parentOf(chat))) {
      ready.push(line);
      held.delete(key);
    }
    if (!held.size) this.waiting.delete(id);
    if (!ready.length) return;
    const list = new Map(ready.map((line) => [line.id, line]));
    for (const line of messages.get(id)?.peek() ?? []) if (!isSending(line)) list.set(line.id, line);
    setLocalLines(id, [...list.values()].sort((a, b) => a.seq - b.seq));
  }

  beforeDrop(ids: readonly string[]): void {
    for (const id of ids) this.location.delete(id);
  }
}
