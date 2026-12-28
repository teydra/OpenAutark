// CEO 17.12.2026 (#196): the decisions waiting for the person open straight from the sidebar. The Chats list draws one
// "Decisions for you" row with the For-you count while there are any, and it opens the Tasks page where they stand.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const list = readFileSync(new URL('../../../src/ui/chat/ChatList.tsx', import.meta.url), 'utf8');

test('the sidebar shows "Decisions for you" with the For-you count and opens the Tasks page', () => {
  const row = /function Decisions\(\) \{([\s\S]*?)\n\}/.exec(list)?.[1] ?? '';
  assert.match(row, /forYouCount\.value/, 'counts what waits for the person');
  assert.match(row, /if \(!count\) return null/, 'no row while nothing waits');
  assert.match(row, /Decisions for you/);
  assert.match(row, /navigate\(\{ view: 'tasks' \}\)/, 'opens the Tasks page');
  // New chat and New agent are controls with a fixed place: a row that comes and goes above them would move them.
  assert.match(list, /<div class="chat-list">\s*<CreateButtons \/>\s*\{!q && <Decisions \/>\}\s*<div class="chat-rows"/, 'first row of the list, under the two fixed buttons, not while searching');
});
