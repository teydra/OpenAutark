// Entwurf 2 (Mika 24.11.2026; owner 17.11.: sub-agents must not stay open in the list all the time): the chat list shows
// chats with activity in the last 7 days, pinned/unread/at-work/open-task chats always, and puts the rest into the
// collapsed "Older" group (src/ui/chat/recent.ts, ChatList.tsx); a new sub-agent's empty 1:1 does not appear by itself.
// The chat search finds agents by name and role with their team (src/ui/chat/people-search.ts).
// Owns: these assertions. Never: renders (checked in the window).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary, Member } from '../../../src/shared/model/chat.ts';
import { isRecent, splitRecent } from '../../../src/ui/chat/recent.ts';
import { orderChats } from '../../../src/ui/chat/list-order.ts';
const NOW = Date.UTC(2026, 10, 25, 9);
const DAY = 86_400_000;

type Row = Pick<ConversationSummary, 'id' | 'title' | 'settings' | 'members' | 'pinned' | 'unread' | 'openTasks' | 'lastMessageAt' | 'createdAt'>;

function member(memberId: string): Member {
  return { conversationId: 'c', memberId, kind: memberId === 'human' ? 'human' : 'agent', role: 'member', readSeq: 0, joinedAt: 0 } as Member;
}

function row(id: string, over: Partial<Row> = {}): Row {
  return { id, title: id, settings: {}, members: [member('human'), member(`ag_${id}`)], pinned: false, unread: 0, openTasks: 0, createdAt: NOW - 30 * DAY, ...over };
}

test('isRecent: pinned, unread, at work and open tasks stay on top whatever their age', () => {
  const old = { lastMessageAt: NOW - 60 * DAY };
  assert.equal(isRecent(row('p', { ...old, pinned: true }), NOW), true);
  assert.equal(isRecent(row('u', { ...old, unread: 2 }), NOW), true);
  assert.equal(isRecent(row('w', old), NOW, new Map(), (chatId) => chatId === 'w'), true, 'a running run works for it (lib/working.ts)');
  assert.equal(isRecent(row('w', old), NOW, new Map(), (chatId) => chatId === 'x'), false);
  assert.equal(isRecent(row('t', { ...old, openTasks: 1 }), NOW), true);
});

test('splitRecent: keeps the list order in both groups and loses nothing', () => {
  const list = orderChats([
    row('old', { lastMessageAt: NOW - 20 * DAY }),
    row('today', { lastMessageAt: NOW - 1000 }),
    row('pinnedOld', { pinned: true, lastMessageAt: NOW - 90 * DAY }),
    row('week', { lastMessageAt: NOW - 3 * DAY }),
    row('older', { lastMessageAt: NOW - 10 * DAY }),
    row('unreadOld', { unread: 1, lastMessageAt: NOW - 40 * DAY }),
  ]);
  const { recent, older } = splitRecent(list, NOW);
  assert.deepEqual(recent.map((chat) => chat.id), ['pinnedOld', 'today', 'week', 'unreadOld']);
  assert.deepEqual(older.map((chat) => chat.id), ['older', 'old']);
  assert.equal(recent.length + older.length, list.length);
});
