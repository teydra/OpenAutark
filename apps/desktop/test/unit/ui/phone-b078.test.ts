// B-078 phone UI: Back layer by layer (ui/pwa/back.ts nextBack), the sideways swipe between a chat and its area
// (ui/workspace/phone-swipe.ts swipeTurn), the Android app's mark (ui/pwa/native.ts) and the phone's words in Settings ›
// Devices (ui/settings/connect-text.ts).
// Owns: these assertions. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autarkBack, nextBack, startBack } from '../../../src/ui/pwa/back.ts';
import { addBackLayer, backLayerOpen } from '../../../src/ui/lib/back-layers.ts';
import { conversations, isMobile, route } from '../../../src/ui/lib/store.ts';
import { chatPanel, setChatPanel } from '../../../src/ui/lib/shell-state.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { isAndroidApp } from '../../../src/ui/pwa/native.ts';
import { EDGE_PX, OWNS_SIDEWAYS, SWIPED_MESSAGE, chatSwipe, swipeTurn } from '../../../src/ui/workspace/phone-swipe.ts';
import { readFileSync } from 'node:fs';
import { incomingWords, phoneDot, PHONE_IN_USE_MS } from '../../../src/ui/settings/connect-text.ts';

const none = { overlay: false, sheet: false, area: false };

test('Back closes layers first, then goes up, and is done on Tasks', () => {
  assert.equal(nextBack({ view: 'chat', id: 'c1' }, { ...none, overlay: true, sheet: true }), 'overlay');
  assert.equal(nextBack({ view: 'chat', id: 'c1' }, { ...none, sheet: true, area: true }), 'sheet');
  assert.equal(nextBack({ view: 'chat', id: 'c1' }, { ...none, area: true }), 'area');
  assert.equal(nextBack({ view: 'chat', id: 'c1' }, { ...none, panel: true, area: true }), 'panel', 'the thread or details sheet closes before the chat is left');
  assert.equal(nextBack({ view: 'chat', id: 'c1' }, { ...none, sheet: true, panel: true }), 'sheet');
  assert.deepEqual(nextBack({ view: 'chat', id: 'c1' }, none), { view: 'chats' });
  assert.deepEqual(nextBack({ view: 'team', agentId: 'ag_1' }, none), { view: 'settings', section: 'team' });
  assert.deepEqual(nextBack({ view: 'team', addPerson: true }, none), { view: 'settings', section: 'team' });
  assert.equal(nextBack({ view: 'tasks', task: 'tk_1' }, none), 'task', 'an open task closes as its header\'s Back does (tasks/jump.ts closeTask)');
  assert.deepEqual(nextBack({ view: 'settings', section: 'devices' }, none), { view: 'settings' });
  assert.deepEqual(nextBack({ view: 'settings' }, none), { view: 'tasks' });
  assert.deepEqual(nextBack({ view: 'chats' }, none), { view: 'tasks' });
  assert.deepEqual(nextBack({ view: 'team' }, none), { view: 'settings', section: 'team' });
  assert.equal(nextBack({ view: 'tasks' }, none), false, 'the Tasks page is the tab root');
});

// 30.11.2026 (S9, 0.3.24): Back with the profile menu open on Tasks put the app in the background – popovers and menus
// were no layer of Back.
test('an open popover or menu is a layer of Back: one Back closes it, and gone it is no layer', () => {
  let closed = 0;
  let open = true;
  const remove = addBackLayer({ open: () => open, close: () => { closed += 1; open = false; remove(); } });
  let other = 0;
  const removeOther = addBackLayer({ open: () => true, close: () => { other += 1; } });
  assert.equal(autarkBack(), true, 'Back took it: the app stays in front');
  assert.deepEqual([closed, other], [1, 1], 'every open one closes, also when closing takes one away');
  removeOther();
  assert.equal(backLayerOpen(), false);
  const popover = readFileSync(new URL('../../../src/ui/lib/popover.tsx', import.meta.url), 'utf8');
  assert.match(popover, /useEffect\(\(\) => \(props\.open \? addBackLayer\(\{ open: \(\) => !covered\(ref\.current\), close: \(\) => close\.current\(\) \}\) : undefined\), \[props\.open\]\);/, 'the shared popover – the profile menu\'s base – registers while open; one with a popover over it waits (profile-sheet.test.ts)');
});

// task_saz6j2ds (S9, 0.3.25 – before the fix above shipped): on the Chats tab with the profile sheet open, one Back closed
// the sheet and also went to Tasks. One Back closes only the sheet; the tab stays.
test('on Chats with the profile sheet open one Back closes the sheet and the tab stays; the next Back goes up', () => {
  route.value = { view: 'chats' };
  let open = true;
  const remove = addBackLayer({ open: () => open, close: () => { open = false; remove(); } });
  assert.equal(autarkBack(), true);
  assert.equal(open, false, 'the sheet closed');
  assert.deepEqual(route.value, { view: 'chats' }, 'still on Chats');
  assert.equal(backLayerOpen(), false);
  assert.deepEqual(nextBack(route.value, none), { view: 'tasks' }, 'only the next Back leaves Chats (for the Tasks page, the tab root)');
});

test('browser Back closes Profile search before Profile, including after a visible Back', (t) => {
  const id = 'ch_back_profile';
  const chat = { view: 'chat', id } as const;
  const host = new EventTarget();
  const states: unknown[] = [null];
  let at = 0;
  let queued = 0;
  const history = {
    get state() { return states[at]; },
    pushState(state: unknown) { states.splice(++at, states.length, state); },
    back() { queued++; },
  };
  const globals = { window: host, history, location: { hash: '#/chat/' + id } };
  const prior = Object.entries(globals).map(([key, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return { key, descriptor };
  });
  const flush = () => {
    assert.equal(queued, 1, 'one Back traversal was requested');
    queued--;
    assert.ok(at > 0, 'there is an app entry to pop');
    at--;
    route.value = { ...chat }; // the router sees popstate before the layer listener
    host.dispatchEvent(new Event('popstate'));
  };
  const old = { chat: route.value, mobile: isMobile.value, conversations: conversations.value };
  let stop = () => {};
  t.after(() => {
    stop();
    setChatPanel(id, null);
    route.value = old.chat;
    isMobile.value = old.mobile;
    conversations.value = old.conversations;
    for (const { key, descriptor } of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  route.value = chat;
  isMobile.value = true;
  conversations.value = [{ id, settings: { direct: true }, members: [
    { memberId: 'human', kind: 'human' }, { memberId: 'ag_one', kind: 'agent' },
  ] } as ConversationSummary];
  stop = startBack();
  let closed = 0;
  let remove = () => {};
  const openSearch = () => {
    remove = addBackLayer({ open: () => true, close: () => { closed++; remove(); }, historyChat: id });
  };

  setChatPanel(id, 'profile');
  assert.equal(at, 1);
  openSearch();
  assert.equal(at, 2);
  history.back(); flush();
  assert.equal(closed, 1);
  assert.equal(chatPanel.value, 'profile');
  assert.equal(queued, 0);

  openSearch();
  remove(); // visible Back: search is already closed when popstate arrives
  flush();
  assert.equal(closed, 1);
  assert.equal(chatPanel.value, 'profile');
  assert.equal(queued, 0);
  history.back(); flush();
  assert.equal(chatPanel.value, null);
  assert.equal(at, 0);

  setChatPanel(id, 'profile');
  openSearch();
  setChatPanel(id, null); // a hit dismisses both
  remove();
  flush(); flush();
  assert.equal(at, 0);
  assert.equal(closed, 1);
});

test('a swipe counts only away from the edges, clearly sideways and long enough', () => {
  const width = 400;
  assert.equal(swipeTurn({ x: 300, y: 300 }, { x: 200, y: 310 }, width), 'area', 'towards the left: the area');
  assert.equal(swipeTurn({ x: 100, y: 300 }, { x: 200, y: 290 }, width), 'messages', 'towards the right: the messages');
  assert.equal(swipeTurn({ x: EDGE_PX - 1, y: 300 }, { x: 200, y: 300 }, width), null, 'the left edge is the system Back');
  assert.equal(swipeTurn({ x: width - EDGE_PX + 1, y: 300 }, { x: 200, y: 300 }, width), null, 'the right edge too');
  assert.equal(swipeTurn({ x: 300, y: 300 }, { x: 260, y: 300 }, width), null, 'too short');
  assert.equal(swipeTurn({ x: 300, y: 300 }, { x: 200, y: 400 }, width), null, 'more down than sideways');
  assert.ok(OWNS_SIDEWAYS.includes('[role="application"]') && OWNS_SIDEWAYS.includes('.browser-touch'), 'a drag in the mirrored PC browser stays with the page');
});

test('F30: a swipe towards the right that starts on a message replies to it while the area is closed; everything else stays', () => {
  assert.equal(chatSwipe('messages', 'msg_1', false), 'reply', 'on a message, the messages showing: reply');
  assert.equal(chatSwipe('messages', 'msg_1', true), 'messages', 'the area open: back to the messages, as before');
  assert.equal(chatSwipe('area', 'msg_1', false), 'area', 'towards the left: the area, as before');
  assert.equal(chatSwipe('messages', undefined, false), 'messages', 'not on a message (a status line, a task card, empty room): no reply');
  assert.equal(SWIPED_MESSAGE, 'article.message[data-message-id]', 'only a text message\'s row (status lines and task cards are no article)');
  const item = readFileSync(new URL('../../../src/ui/chat/MessageItem.tsx', import.meta.url), 'utf8');
  assert.match(item, /<article class=\{`message /, 'a text message is an article.message');
  assert.match(item, /<div class="message task-message" data-message-id/, 'a task card is not');
  assert.match(item, /<div class=\{kind\} data-message-id=\{message\.id\}>/, 'a status line is not');
  const shell = readFileSync(new URL('../../../src/ui/shell/MobileShell.tsx', import.meta.url), 'utf8');
  assert.match(shell, /if \(message && chatSwipe\(to, message\.id, isChatAreaOpen\(chatId\)\) === 'reply' && reply\(message\)\) \{ buzz\(\); return; \}\s*setChatArea\(chatId, to === 'area'\);/, 'the reply with a tick, else the area as before');
});

test('the Android app is told by its user agent', () => {
  assert.equal(isAndroidApp('Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36 AutarkAndroid/0.3.3'), true);
  assert.equal(isAndroidApp('Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36'), false);
});

test('Settings › Devices: a phone asking to join says it is a phone (identity-sync P5); its dot needs no switch', () => {
  assert.deepEqual(incomingWords({ kind: 'personal', deviceKind: 'phone', name: 'Pixel 8', user: { n: 1, name: 'Mara' } }), {
    label: 'Pixel 8 asks to join', hint: 'Phone · as Mara’s device · accept only if it shows this code',
  });
  assert.equal(incomingWords({ kind: 'company', deviceKind: 'pc', name: 'Tower' }).hint, 'PC · as a device of the company · accept only if it shows this code');
  assert.equal(phoneDot({ lastSeenAt: 1_000 }, 1_000 + PHONE_IN_USE_MS - 1), 'online');
  assert.equal(phoneDot({ lastSeenAt: 1_000 }, 1_000 + PHONE_IN_USE_MS), 'offline');
  assert.equal(phoneDot({}), 'offline');
});

test('Back from a meeting: the grid goes to Meetings and the meeting\'s chat back to the grid (the meeting goes on)', () => {
  assert.deepEqual(nextBack({ view: 'meeting', chat: 'ch_a' }, { ...none }), { view: 'calls' });
  assert.deepEqual(nextBack({ view: 'meeting', chat: 'ch_a', messages: true }, { ...none }), { view: 'meeting', chat: 'ch_a' });
});
