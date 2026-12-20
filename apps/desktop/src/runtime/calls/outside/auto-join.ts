// Gap b2 G6 (owner 20.12.2026): a meeting's agents join its outside link by themselves at a set time. The person sets the
// time in the meeting's settings (settings.outsideAt); when it comes, the meeting gets one system line that wakes each
// allowed agent of it to join (call.outside join), and the time is cleared – it rings once.
// Owns: that clock. Never: joining itself (the agent does, through its tool) or who may join (rights.ts).

import { SYSTEM_ID } from '../../../shared/ids.ts';
import type { ConversationSettings, Member } from '../../../shared/model/chat.ts';
import { outsideLinkOf } from '../../../shared/model/meeting-addresses.ts';
import { MEETING_NAMES, meetingLink } from '../../../shared/model/outside-meeting.ts';
import { mayJoinOutside } from './rights.ts';

export const AUTO_JOIN_EVERY_MS = 30_000;
/** A time missed by more than this (the PC was off) is dropped, not rung late. */
export const AUTO_JOIN_LATE_MS = 60 * 60_000;

export interface AutoJoinChats {
  list(options?: { includeHidden?: boolean }): Array<{ id: string; settings?: ConversationSettings }>;
  members(id: string): Member[];
  update(id: string, patch: { settings?: Partial<ConversationSettings> }, by: string): unknown;
  send(input: { conversationId: string; body: string; authorId: string; authorKind: 'system'; mentions: string[] }): unknown;
}

/** One look: rings every meeting whose time came. Returns the ids of the meetings it rang (for tests). */
export function ringDue(chats: AutoJoinChats, now: number, agentKnown: (id: string) => boolean = () => true): string[] {
  const rang: string[] = [];
  for (const chat of chats.list({ includeHidden: true })) {
    const at = chat.settings?.outsideAt;
    if (!at || at > now) continue;
    chats.update(chat.id, { settings: { outsideAt: undefined } }, SYSTEM_ID); // once, whatever follows
    const link = chat.settings?.room ? chat.settings.outsideLink : undefined;
    const meeting = link ? meetingLink(outsideLinkOf(link) ?? link) : null;
    if (!meeting || now - at > AUTO_JOIN_LATE_MS) continue;
    const agents = chats.members(chat.id).filter((m) => m.kind === 'agent' && !m.leftAt && agentKnown(m.memberId) && mayJoinOutside(chat.settings, m.memberId)).map((m) => m.memberId);
    if (!agents.length) continue;
    chats.send({ conversationId: chat.id, body: `It is the time set for this meeting: join its ${MEETING_NAMES[meeting.service]} meeting now (call.outside join, no link needed).`, authorId: SYSTEM_ID, authorKind: 'system', mentions: agents });
    rang.push(chat.id);
  }
  return rang;
}

/** Starts the clock; the returned function stops it. */
export function startAutoJoin(chats: AutoJoinChats, warn: (text: string, details: Record<string, unknown>) => void, agentKnown?: (id: string) => boolean): () => void {
  const timer = setInterval(() => {
    try { ringDue(chats, Date.now(), agentKnown); } catch (error) { warn('outside auto-join failed', { error: String(error) }); }
  }, AUTO_JOIN_EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
