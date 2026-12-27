// The asking PC's side of the chats that come first (chats-first.ts), for one run of pulls (pull.ts): it asks for them until
// all are here, and once more for what is new of them when it is told to pull meanwhile. While chats are missing the list is
// held (chat-hold.ts), also when an older app sends them among all the rest – from the first answer that brings a line: a PC that
// was here all along gets empty ones, as what the other PC took in is its own (26.12.2026: it showed the loading sign for nothing).
// Owns: what a request says of the chats and how an answer's lines are taken. Never: the position (position.ts), the writing (apply.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { Answered } from './apply.ts';
import { holdChats } from './chat-hold.ts';
import type { Position } from './position.ts';
import type { Ask, Page } from './serve.ts';
import { TABLE } from './tables.ts';

export class ChatsRun {
  private readonly s: RuntimeServices;
  /** A round through the chats is due: at the start, and when told to pull while this run goes on. It waits for the one that runs, and for the other lines' answer (position.ts `others`). */
  news = true;
  /** Such a round goes on. */
  private round = false;
  /** One went through in this run, or the other PC said that no chat is missing. */
  private through = false;
  private missing = false;
  /** All there was came in one answer, so the read marks of its chats too. */
  private whole = false;
  private free?: () => void;

  constructor(s: RuntimeServices) { this.s = s; }

  /** What the next request says of the chats: how far they are here, and whether they go first. */
  ask(position: Position): Pick<Ask, 'chats' | 'chatsFirst'> {
    if (this.news && !this.round && !position.others) { this.news = false; this.round = true; }
    return { ...(position.chats ? { chats: position.chats } : {}), ...(this.round ? { chatsFirst: true } : {}) };
  }

  /** An answer is here and its lines are written next: how, once this PC knows its own (`ready`; tables and read marks are noted as they change). */
  async took(page: Page, position: Position, ready: Promise<void>): Promise<Answered> {
    this.round = Boolean(page.chats?.next);
    this.through ||= page.chats !== undefined && !this.round;
    this.missing = this.round || (page.more && !this.through); // an older app sends them among the rest
    if (this.missing && page.rows.length) this.free ??= holdChats(this.s, true);
    this.whole ||= position.first && !position.after && !page.more;
    if (!page.chats || page.rows.some((row) => !TABLE.has(row?.k) && row?.k !== 'reads')) await ready;
    return { inOrder: Boolean(page.chats), marks: Boolean(page.chats ?? position.chats ?? this.whole) };
  }

  /** Those lines are written: the list is free once no chat is missing, or the run is `over`. */
  wrote(over = false): void {
    if (this.missing && !over) return;
    this.free?.();
    this.free = undefined;
  }
}
