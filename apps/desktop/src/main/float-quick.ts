// The PC bubble's quick area (CEO 15.12.2026: "vielleicht kann man dieses Menü besser machen, auch irgendwie mit dem Handy
// synchron halten"): the panel head's arrow shows "Important", the chats with important unread news (newest first, at most
// QUICK_MAX, "● title · words"), "… and N more in the chats" or "Nothing important unread.", then "Tasks" – the same chats
// as android phoneuse/BubbleQuick.java. Since 19.12.2026 the phone lists there what is up now (BubbleNow.java, tasks.now:
// to-dos too, a row opens in place); this panel does not yet. A tap on a line opens that chat, the chats or Tasks.
// Owns: the lines from chats.list and messages.list. Never: marks anything read or keeps what it read.

import type { NavigateRequest } from '../shared/api/desktop.ts';
import type { FloatRpc } from './float-bar-types.ts';

/** The panel's words; `to`, `show` and `hide` the phone says too – its list has no headings, no loading row and no
 *  "Tasks" link since 20.12.2026 (pinned by test/unit/main/float-quick.test.ts). */
export const QUICK_WORDS = {
  important: 'Important', tasks: 'Tasks', none: 'Nothing important unread.', loading: 'Loading',
  failed: 'Not available right now.', to: 'To: Your tasks', show: 'Show details', hide: 'Hide details',
} as const;
export const quickMore = (count: number): string => `… and ${count} more in the chats`;
export const QUICK_MAX = 3; // BubbleQuick.MAX
const PAGE = 40; // BubbleQuick.PAGE
const WAIT_MS = 8_000; // each question; the chats are asked at once, so all lines come within the page's wait (float-bar-page.ts)
const LINE_MAX = 140; // BubbleQuick.LINE_MAX

/** One line of the area: a heading, a line to tap (go: 'chat:<id>', 'chats' or 'tasks'), a plain one or the
 *  loader while the others come (its text is what a screen reader says). */
export interface QuickLine { text: string; kind: 'head' | 'row' | 'link' | 'wait'; go?: string }

type Raw = Record<string, unknown>;
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter((each): each is Raw => !!each && typeof each === 'object') : []);

/** chats.list's answer: the chats with important unread news, not archived, newest first. */
export function importantChats(chats: unknown): { id: string; title: string; at: number; preview: string | null }[] {
  return list(chats).filter((chat) => typeof chat.id === 'string' && chat.id && chat.archivedAt == null && num(chat.importantUnread) > 0)
    .map((chat) => {
      const last = chat.lastPreview && typeof chat.lastPreview === 'object' ? chat.lastPreview as Raw : {};
      return { id: chat.id as string, title: typeof chat.title === 'string' ? chat.title.trim() : '', at: Math.max(num(chat.lastMessageAt), num(last.at)), preview: typeof last.text === 'string' ? last.text : null };
    })
    .sort((a, b) => b.at - a.at);
}

/** Marked finished (shared/text/chat-marks.ts): nothing in it is left for the person, and importantUnread does not count it. */
const finished = (message: Raw): boolean => !!message.meta && typeof message.meta === 'object' && (message.meta as Raw).finished === true;

/** The words of the newest important message someone else wrote (no status, streaming or finished line), or null. */
export function newestImportant(messages: unknown): string | null {
  const found = list(messages).filter((m) => m.priority === 'important' && m.silent !== true && m.kind !== 'status' && m.authorKind !== 'human' && m.state !== 'streaming' && !finished(m))
    .sort((a, b) => num(b.seq) - num(a.seq))[0];
  return typeof found?.body === 'string' ? found.body : null;
}

/** A message's words as one short line: no code, no Markdown marks, one space between words (BubbleQuick.line). */
export function oneLine(body: string | null): string {
  if (!body) return '';
  const text = body.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '').replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim();
  return text.length <= LINE_MAX ? text : `${text.slice(0, LINE_MAX - 1).trim()}…`;
}

/** Where a tapped line goes in the app (null: nowhere). */
export function quickTarget(go: string): NavigateRequest | null {
  if (go.startsWith('chat:') && go.length > 5) return { conversationId: go.slice(5) };
  return go === 'tasks' || go === 'chats' ? { view: go } : null;
}

/** The area's lines from the PC's own answers (a failed call says so in one line). */
export async function quickLines(rpc: FloatRpc): Promise<QuickLine[]> {
  const lines: QuickLine[] = [{ text: QUICK_WORDS.important, kind: 'head' }];
  try {
    const all = await rpc.call('chats.list', {}, WAIT_MS);
    const chats = importantChats(all).slice(0, QUICK_MAX);
    const count = list(all).reduce((sum, chat) => sum + (chat.archivedAt == null ? Math.max(0, num(chat.importantUnread)) : 0), 0); // BubbleQuick.count
    const messages = await Promise.all(chats.map((chat) => rpc.call('messages.list', { conversationId: chat.id, limit: PAGE }, WAIT_MS).catch(() => null)));
    for (const [index, chat] of chats.entries()) {
      const words = oneLine(newestImportant(messages[index]) ?? chat.preview);
      lines.push({ text: `● ${chat.title && words ? `${chat.title} · ${words}` : chat.title || words}`, kind: 'row', go: `chat:${chat.id}` });
    }
    if (!chats.length) lines.push({ text: QUICK_WORDS.none, kind: 'row' });
    if (count > chats.length) lines.push({ text: quickMore(count - chats.length), kind: 'row', go: 'chats' });
  } catch {
    lines.push({ text: QUICK_WORDS.failed, kind: 'row' });
  }
  lines.push({ text: QUICK_WORDS.tasks, kind: 'link', go: 'tasks' });
  return lines;
}
