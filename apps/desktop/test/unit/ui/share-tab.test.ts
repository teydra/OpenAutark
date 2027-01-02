// A tab handed on (src/ui/workspace/share-tab.ts, phone-tabs.ts withShared). "Share in chat" offers the latest listed
// chats but the area the page is in; a person's device takes the websites shared in its chats' areas in place of the
// ones it had and keeps its own tabs. "Open on" and "Share with": pane-menu-share.test.ts.
// Owns: these assertions only. Never: a socket or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { chatSections, shareChats, SHARE_CHATS } from '../../../src/ui/workspace/share-tab.ts';
import { withShared } from '../../../src/ui/workspace/phone-tabs.ts';

function chat(id: string, at: number, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id, title: id, titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq: 0, createdAt: 0, updatedAt: 0, lastMessageAt: at,
    members: [{ conversationId: id, memberId: 'human', kind: 'human', role: 'owner', readSeq: 0, joinedAt: 1 }], unread: 0, openTasks: 0, ...extra,
  };
}

test('Share in chat: my chats and visible agent rooms, never staff chats even with read access', () => {
  const agent = (id: string) => ({ ...chat(id, 1).members[0], kind: 'agent' as const, memberId: 'ag_1' });
  const chats = [
    chat('mine', 1),
    chat('team', 2, { members: [agent('team')] }),
    chat('hidden-team', 3, { members: [agent('hidden-team')], settings: { hiddenFromList: true } }),
    chat('staff', 4, { members: [{ ...chat('staff', 4).members[0], memberId: 'per_1' }, agent('staff')] }),
    chat('read-only', 5, { readOnly: true }),
    chat('empty', 6, { members: [] }),
  ];
  assert.deepEqual(shareChats(chats).map((entry) => entry.id), ['team', 'mine']);
});

test('a person\'s device: shared websites replace the shared ones it had, its own tabs stay', () => {
  const shared = { id: 'remote:pc:web-1', panel: 'remote', device: 'pc', tab: 'web-1', url: 'https://one.example/' };
  const gone = { id: 'remote:pc:web-0', panel: 'remote', device: 'pc', tab: 'web-0', url: 'https://old.example/' };
  const notes = { id: 'notes:a', panel: 'notes', conversationId: 'a' };
  const next = withShared({ global: { shown: 'tasks', tabs: [{ id: 'tasks', panel: 'tasks' }] }, 'chat:a': { shown: gone.id, tabs: [gone, notes] }, 'chat:b': { tabs: [gone] } }, { 'chat:a': { shown: shared.id, tabs: [shared] } });
  assert.deepEqual(next, {
    global: { shown: 'tasks', tabs: [{ id: 'tasks', panel: 'tasks' }] },
    'chat:a': { tabs: [shared, notes] },
  });
});
