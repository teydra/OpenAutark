// Calls of the talking chats (conversation.ts) that leave the PC's list of running calls: asked for after DROP_GRACE_MS, since two
// PCs may lose each other for a moment. Owns: the newest list and that wait. Never: ends a chat (resync does).

import { DROP_GRACE_MS } from '../model/call-share.ts';
import type { TalkingChat } from './conversation-parts.ts';

export class MissingCalls {
  private live = new Set<string>(); // the calls in the PC's newest list
  private cancel: (() => void) | undefined;
  private readonly chats: () => readonly TalkingChat[];
  private readonly after: (ms: number, fn: () => void) => () => void;
  private readonly resync: () => Promise<void>;

  constructor(chats: () => readonly TalkingChat[], after: (ms: number, fn: () => void) => () => void, resync: () => Promise<void>) {
    this.chats = chats;
    this.after = after;
    this.resync = resync;
  }

  /** The PC's list of running calls: a call that was in it and stays out for DROP_GRACE_MS is asked for and ends. */
  listed(calls: readonly { callId: string }[]): void {
    const before = this.live;
    this.live = new Set(calls.map((call) => call.callId));
    for (const chat of this.chats()) if (chat.callId && (before.has(chat.callId) || this.live.has(chat.callId))) chat.listed = true;
    this.watch();
  }

  /** Waits while a chat's call is missing; nothing waits once none is. */
  watch(): void {
    if (!this.chats().some((chat) => chat.listed && chat.callId && !this.live.has(chat.callId))) {
      this.cancel?.();
      this.cancel = undefined;
      return;
    }
    this.cancel ??= this.after(DROP_GRACE_MS, () => {
      this.cancel = undefined;
      void this.resync().then(() => this.watch()); // a line was on its way, or no answer came: once more
    });
  }
}
