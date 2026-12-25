// The asking PC's side of the chats that come first (chats-first.ts), for one run of pulls (pull.ts): it asks for them until
// all are here, and once more for what is new of them when it is told to pull meanwhile. While chats are missing the list is
// held (chat-hold.ts), also when an older app sends them among all the rest.
// Owns: what a request says of the chats and how an answer's lines are taken. Never: the position (position.ts), the writing (apply.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { Answered } from './apply.ts';
import { holdChats } from './chat-hold.ts';
import type { Position } from './position.ts';
import type { Ask, Page } from './serve.ts';
import { TABLE } from './tables.ts';

export class ChatsRun {
  private readonly s: RuntimeServices;
  /** Told to pull while this run goes on: a request asks for the chats again, once the round that runs is through. */
  news = false;
  private first = true;
  /** A round through the chats has just ended: the other lines have the next answer, so they move on however much is written meanwhile. */
  private others = false;
  private missing = false;
  /** The other PC said that none is missing. */
  private none = false;
  /** All there was came in one answer, so the read marks of its chats too. */
  private whole = false;
  private free?: () => void;

  constructor(s: RuntimeServices) { this.s = s; }

  /** What the next request says of the chats: how far they are here, and whether they go first. */
  ask(position: Position): Pick<Ask, 'chats' | 'chatsFirst'> {
    if (this.news && !this.first && !this.others) { this.news = false; this.first = true; }
    return { ...(position.chats ? { chats: position.chats } : {}), ...(this.first ? { chatsFirst: true } : {}) };
  }

  /** An answer is here and its lines are written next: how, once this PC knows its own (`ready`; tables and read marks are noted as they change). */
  async took(page: Page, position: Position, ready: Promise<void>): Promise<Answered> {
    this.first = Boolean(page.chats?.next);
    this.others = Boolean(page.chats) && !this.first;
    this.none ||= page.chats === null;
    this.missing = page.chats ? this.first : page.more && !position.chats && !this.none; // an older app sends them among the rest
    if (this.missing) this.free ??= holdChats(this.s, true);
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
