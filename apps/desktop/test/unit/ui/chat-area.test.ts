// A chat's page and its messages (ui/lib/shell-state.ts): beside each other on a computer and remembered per chat; over
// the messages on the phone and in a narrow chat, never remembered there – a chat opens on its messages.
// Owns: these assertions. Never: renders (test/ui/phone-chat-tabs-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaCovers, isChatAreaOpen, leaveArea, setChatArea, setChatNarrow } from '../../../src/ui/lib/shell-state.ts';
import { isMobile } from '../../../src/ui/lib/store.ts';

test('beside the messages an open page is remembered per chat', () => {
  setChatArea('a', true);
  assert.equal(areaCovers.value, false);
  leaveArea('a'); // the person goes to another chat
  assert.deepEqual([isChatAreaOpen('a'), isChatAreaOpen('b')], [true, false]);
  setChatArea('a', false);
  assert.equal(isChatAreaOpen('a'), false);
});

test('a window made narrow keeps the open page in view, over the messages; wide again it stands beside them', () => {
  setChatArea('a', true);
  setChatNarrow('a', true, true);
  assert.deepEqual([areaCovers.value, isChatAreaOpen('a')], [true, true]);
  setChatNarrow('a', false, true);
  assert.deepEqual([areaCovers.value, isChatAreaOpen('a')], [false, true]);
  setChatArea('a', false);
});

test('a chat opened in a narrow column starts on its messages, also with a page left open there; Back closes it for good', () => {
  setChatArea('a', true);
  setChatNarrow('a', true, false);
  assert.equal(isChatAreaOpen('a'), false, 'the messages first');
  setChatArea('a', true);
  assert.equal(isChatAreaOpen('a'), true);
  setChatArea('a', false);
  setChatNarrow('a', false, true);
  assert.equal(isChatAreaOpen('a'), false, 'closed in the narrow column, closed in the wide one');
});

test('on the phone it covers, and leaving the chat closes it', (t) => {
  t.after(() => { isMobile.value = false; });
  isMobile.value = true;
  setChatArea('a', true);
  assert.deepEqual([areaCovers.value, isChatAreaOpen('a')], [true, true]);
  leaveArea('a');
  assert.equal(isChatAreaOpen('a'), false);
  isMobile.value = false;
  assert.equal(isChatAreaOpen('a'), false, 'the computer remembers nothing of it');
});
