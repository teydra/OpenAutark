// The chat list's sections and the archive confirmation (C2, ui/chat/archive.ts): archived chats of
// either section go under "Archived", system chats into no section; the confirmation counts the
// open tasks whose work goes on.
// Owns: these assertions only. Never: the DOM or the runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary, Member } from '../../../src/shared/model/chat.ts';
import { listSection, underArchived } from '../../../src/ui/chat/archive.ts';

const member = (memberId: string, kind: Member['kind'], leftAt?: number): Member => ({ conversationId: 'ch_1', memberId, kind, role: 'member', readSeq: 0, joinedAt: 0, ...(leftAt ? { leftAt } : {}) });
const chat = (members: Member[], settings: ConversationSummary['settings'] = {}, archivedAt?: number) => ({ members, settings, ...(archivedAt ? { archivedAt } : {}) });

test('listSection: main and team as before, archived chats of either under Archived, system chats nowhere', () => {
  const human = member('human', 'human');
  const ava = member('ag_ava', 'agent');
  assert.equal(listSection(chat([human, ava])), 'main');
  assert.equal(listSection(chat([ava])), 'team');
  assert.equal(listSection(chat([human, ava], {}, 5)), 'archived');
  assert.equal(listSection(chat([ava], { hiddenFromList: true }, 5)), 'archived');
  assert.equal(listSection(chat([human, ava], { hiddenFromList: true })), 'archived', 'a hidden chat with the person in it is found there');
  assert.equal(underArchived(chat([human, ava], { hiddenFromList: true })), true, 'and its details offer "Unarchive"');
  assert.equal(underArchived(chat([ava], { hiddenFromList: true })), false);
  assert.equal(listSection(chat([ava], { hiddenFromList: true })), 'team');
  assert.equal(listSection(chat([human], { hiddenFromList: true, system: 'todo' })), undefined);
  assert.equal(listSection(chat([human], { system: 'customize' }, 5)), undefined, 'an archived system chat is in no list either');
});
