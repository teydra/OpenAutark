// 3.4.46 (11.12.2026, installed 0.3.53, Haiku): the person has a 1:1 with each agent. A Manager whose chat.list showed only
// its own 1:1 told a new colleague "1.1.3 does not exist" – the colleague's own 1:1 with the person – and cancelled its
// reminder: ten runs over one chat id. chat.list says that what it leaves out is another's chat, not a missing one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';

test('chat.list says it lists only my chats, and that a colleague\'s 1:1 with the person is real and not listed', () => {
  const list = chatTools.find((tool) => tool.name === 'chat.list')!;
  assert.match(list.description, /Only mine: /);
  assert.match(list.description, /a colleague's chats, also their own 1:1 with the person, exist without being listed here/);
});
