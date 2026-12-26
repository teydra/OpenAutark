// B-078 phone UI: Back layer by layer (ui/pwa/back.ts nextBack), the sideways swipe between a chat and its area
// (ui/workspace/phone-swipe.ts swipeTurn), the Android app's mark (ui/pwa/native.ts) and the phone's words in Settings ›
// Devices (ui/settings/connect-text.ts).
// Owns: these assertions. Never: renders.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { autarkBack, nextBack, startBack } from '../../../src/ui/pwa/back.ts';
import { addBackLayer, backLayerOpen, closeFloating } from '../../../src/ui/lib/back-layers.ts';
import { back as headerBack, closeSettings, formatRoute, go, navigate, parseRoute, personRemoved, startRouter, type Route } from '../../../src/ui/lib/router.ts';
import { conversations, isMobile, route } from '../../../src/ui/lib/store.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { chatPanel, openMemberProfile, setChatPanel, showsGroupInfo } from '../../../src/ui/lib/shell-state.ts';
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
  assert.match(popover, /useEffect\(\(\) => \(props\.open \? addBackLayer\(\{ open: \(\) => !covered\(ref\.current\), close: \(\) => close\.current\(\), back: \(\) => \{ if \(!stepInside\(false\)\) \(back\.current \?\? close\.current\)\(\); \}, floating: true \}\) : undefined\), \[props\.open\]\);/, 'the shared popover – the profile menu\'s base – registers while open, a smaller step inside it goes first (test/ui/profile-menu.test.mjs); one with a popover over it waits (profile-sheet.test.ts)');
});

// Stanislaus 23.12.2026: the profile menu shows the account settings in the place of its companies.
test('a layer with a step back inside it: Back takes the step and leaves it open; what closes everything floating closes it', () => {
  const got: string[] = [];
  let open = true;
  const remove = addBackLayer({ open: () => open, close: () => { got.push('close'); open = false; }, back: () => got.push('back'), floating: true });
  assert.equal(autarkBack(), true);
  assert.deepEqual([got, open], [['back'], true]);
  closeFloating();
  assert.deepEqual([got, open], [['back', 'close'], false]);
  remove();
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

const groupId = 'ch_back_group';
const group = { view: 'chat', id: groupId } as const;
const calls = { view: 'calls', chat: groupId } as const;
const grid = { view: 'meeting', chat: groupId } as const;
const messages = { ...grid, messages: true } as const;

test('Group info labels ordinary groups and rooms but excludes direct chats and tasks', () => {
  assert.equal(showsGroupInfo({ settings: {} }), true);
  assert.equal(showsGroupInfo({ settings: { room: true } }), true);
  assert.equal(showsGroupInfo({ settings: { direct: true } }), false);
  assert.equal(showsGroupInfo({ settings: {}, task: true }), false);
});

function phoneHistory(t: TestContext, initial: Route, { direct = false, android = false, mobile = true } = {}) {
  const id = initial.view === 'chat' ? initial.id : groupId;
  const host = new EventTarget();
  const location = { hash: formatRoute(initial) };
  const states: { state: unknown; hash: string }[] = [{ state: null, hash: location.hash }];
  let queued = 0;
  const history = {
    get state() { return states.at(-1)?.state; },
    get queued() { return queued; },
    pushState(state: unknown, _title: string, hash: string) {
      location.hash = hash;
      states.push({ state, hash });
    },
    replaceState(state: unknown, _title: string, hash: string) {
      location.hash = hash;
      states[states.length - 1] = { state, hash };
    },
    back() { queued++; },
  };
  const globals = { window: host, history, location, navigator: { userAgent: android ? 'AutarkAndroid/1' : '' } };
  const prior = Object.entries(globals).map(([key, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return { key, descriptor };
  });
  const flush = () => {
    assert.equal(queued, 1, 'one Back traversal was requested');
    queued--;
    const previous = states.pop(); // only Back traversals in this harness
    const landed = states.at(-1);
    assert.ok(landed, 'there is an app entry to return to');
    location.hash = landed.hash;
    host.dispatchEvent(new Event('popstate'));
    if (previous?.hash !== location.hash) host.dispatchEvent(new Event('hashchange'));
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
  route.value = initial;
  isMobile.value = mobile;
  conversations.value = [{ id, titleNamed: !direct, settings: initial.view === 'meeting' ? { room: true } : { direct }, members: [
    { memberId: 'human', kind: 'human' }, { memberId: 'ag_one', kind: 'agent' },
    ...(direct ? [] : [{ memberId: 'per_one', kind: 'human' }]),
  ] } as ConversationSummary];
  startRouter(); // the router sees popstate before the layer listener
  stop = startBack();
  const back = (request = history.back) => { request(); flush(); assert.equal(queued, 0); };
  const notify = () => { // pwa/install.ts wf.navigate pushes even an identical hash
    history.pushState(null, '', formatRoute(group));
    route.value = parseRoute(location.hash);
  };
  const restart = () => {
    stop();
    const saved = conversations.value;
    conversations.value = [];
    stop = startBack();
    conversations.value = saved;
  };
  return { history, flush, back, notify, restart };
}

function openGroupMember(id: string) {
  const chat = conversations.value[0]!;
  openMemberProfile(chat, chat.members.find(member => member.memberId === id)!);
}

for (const source of [group, calls, messages]) for (const id of ['ag_one', 'per_one']) {
  test(`Android Back takes the menu, then returns from ${id} to Group info on ${source.view}`, (t) => {
    const { history, back } = phoneHistory(t, source, { android: true });
    const call = t.mock.method(rpc, 'call', () => assert.fail('profile navigation must not request a chat'));
    setChatPanel(groupId, 'details');
    openGroupMember(id);
    const profile = id === 'ag_one' ? { view: 'team', agentId: id } : { view: 'team', personId: id };
    assert.deepEqual(route.value, profile);
    let menu = true;
    t.after(addBackLayer({ open: () => menu, close: () => { menu = false; } }));
    assert.equal(window.autarkBack?.(), true);
    assert.equal(menu, false);
    assert.deepEqual(route.value, profile);
    assert.equal(history.queued, 0);
    back(() => assert.equal(window.autarkBack?.(), true));
    assert.deepEqual(route.value, source);
    assert.equal(chatPanel.value, 'details');
    assert.equal(call.mock.callCount(), 0);
  });
}

test('Android Back from the same person via Team still opens the directory', (t) => {
  const { back } = phoneHistory(t, group, { android: true });
  setChatPanel(groupId, 'details');
  openGroupMember('per_one');
  back(headerBack);
  go.settings('team');
  go.person('per_one');
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, { view: 'settings', section: 'team' });
});

test('Android Back from a standalone agent link uses Team without traversing history', (t) => {
  const { history } = phoneHistory(t, { view: 'team', agentId: 'ag_one' }, { android: true });
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, { view: 'settings', section: 'team' });
  assert.equal(history.queued, 0);
});

test('removing a person replaces the profile and keeps the workspace return', (t) => {
  const workspace = { view: 'tasks', date: '2026-12-01' } as const;
  const { back } = phoneHistory(t, workspace);
  go.settings('team');
  go.person('per_one');
  personRemoved('per_one');
  assert.equal(location.hash, '#/settings/team');
  closeSettings();
  assert.deepEqual(route.value, workspace);
  back();
  assert.equal(location.hash, '#/settings/team');
  back();
  assert.equal(location.hash, '#/settings/team', 'the original directory entry is directly behind the replacement');
});

test('removal after native Back clears only the removed profile’s Settings return', (t) => {
  const { back } = phoneHistory(t, { view: 'calls' }, { android: true });
  go.person('per_one');
  go.settings();
  back(closeSettings);
  assert.deepEqual(route.value, { view: 'team', personId: 'per_one' }, 'Settings returns to a live profile');
  assert.equal(autarkBack(), true);
  personRemoved('per_other');
  closeSettings();
  assert.deepEqual(route.value, { view: 'team', personId: 'per_one' });
  assert.equal(autarkBack(), true);
  personRemoved('per_one');
  closeSettings();
  assert.deepEqual(route.value, { view: 'calls' });
});

test('browser Back closes the panel search before the panel of a 1:1, including after a visible Back', (t) => {
  const id = 'ch_back_profile';
  const { history, flush, back } = phoneHistory(t, { view: 'chat', id }, { direct: true });
  let closed = 0;
  let remove = () => {};
  const openSearch = () => {
    remove = addBackLayer({ open: () => true, close: () => { closed++; remove(); }, historyChat: id });
  };

  setChatPanel(id, 'details');
  assert.equal(chatPanel.value, 'details');
  openSearch();
  back();
  assert.equal(closed, 1);
  assert.equal(chatPanel.value, 'details');

  openSearch();
  remove(); // visible Back: search is already closed when popstate arrives
  flush();
  assert.equal(closed, 1);
  assert.equal(chatPanel.value, 'details');
  assert.equal(history.queued, 0);
  back();
  assert.equal(chatPanel.value, null);
  assert.deepEqual(route.value, { view: 'chat', id });

  setChatPanel(id, 'details');
  openSearch();
  setChatPanel(id, null); // a hit dismisses both
  remove();
  flush(); flush();
  assert.equal(history.queued, 0);
  assert.equal(chatPanel.value, null);
  assert.equal(closed, 1);
});

test('browser Back closes Group info on Chat before ordinary Back returns to Chats', (t) => {
  const { back } = phoneHistory(t, { view: 'chats' });
  go.chat(groupId);
  setChatPanel(groupId, 'details');
  assert.equal(chatPanel.value, 'details');
  back();
  assert.equal(chatPanel.value, null);
  assert.deepEqual(route.value, group);
  back();
  assert.deepEqual(route.value, { view: 'chats' });
});

test('Android Back takes the menu, then Group info, then goes to Chats', (t) => {
  const { history } = phoneHistory(t, group, { android: true });
  const push = t.mock.method(history, 'pushState');
  setChatPanel(groupId, 'details');
  let menu = true;
  t.after(addBackLayer({ open: () => menu, close: () => { menu = false; } }));
  assert.equal(window.autarkBack?.(), true);
  assert.equal(menu, false);
  assert.equal(chatPanel.value, 'details');
  assert.deepEqual(route.value, group);
  assert.equal(window.autarkBack?.(), true);
  assert.equal(chatPanel.value, null);
  assert.deepEqual(route.value, group);
  assert.equal(push.mock.callCount(), 0);
  assert.equal(history.queued, 0);
  assert.equal(window.autarkBack?.(), true);
  assert.deepEqual(route.value, { view: 'chats' });
});

for (const [source, previous, target] of [
  [calls, { view: 'calls' }, { view: 'tasks' }],
  [messages, grid, grid],
] as const) {
  test(`details on ${source.view} stay outside history and Back leaves the route`, (t) => {
    assert.deepEqual(nextBack(source, { ...none, panel: true }), target);
    const { history, back, restart } = phoneHistory(t, previous);
    navigate(source);
    const push = t.mock.method(history, 'pushState');
    setChatPanel(groupId, 'details');
    assert.equal(chatPanel.value, 'details');
    restart();
    assert.equal(chatPanel.value, 'details');
    assert.equal(push.mock.callCount(), 0);
    back();
    assert.deepEqual(route.value, previous);
    // The grid still selects its room, but renders no details panel.
    assert.equal(chatPanel.value, source.view === 'meeting' ? 'details' : null);
    navigate(source);
    assert.equal(chatPanel.value, 'details');
    back(headerBack);
    assert.deepEqual(route.value, previous);
  });
}

for (const request of ['browser', 'header']) test(`Calls details then a same-chat notification: ${request} Back stays in Chat`, (t) => {
  const { notify, back } = phoneHistory(t, calls);
  setChatPanel(groupId, 'details');
  notify();
  assert.deepEqual(route.value, group);
  assert.equal(chatPanel.value, 'details');
  back(request === 'header' ? headerBack : undefined);
  assert.deepEqual(route.value, group);
  assert.equal(chatPanel.value, null);
});

test('Back from Calls with a menu restores Chat without keeping the shared details panel open', (t) => {
  const { back } = phoneHistory(t, group);
  navigate(calls);
  setChatPanel(groupId, 'details');
  let menu = true;
  t.after(addBackLayer({ open: () => menu, close: () => { menu = false; } }));
  assert.equal(chatPanel.value, 'details');
  back();
  // Main can leave a marker when the router restores details before the layer listener runs.
  assert.deepEqual(route.value, group);
  assert.equal(chatPanel.value, null);
  assert.equal(menu, true);
});

for (const notices of [0, 1, 2]) test(`Back takes one layer above Chat with a menu and ${notices} notifications`, (t) => {
  const { notify, back } = phoneHistory(t, group);
  setChatPanel(groupId, 'details');
  let menu = true;
  t.after(addBackLayer({ open: () => menu, close: () => { menu = false; } }));
  for (let i = 0; i < notices; i++) notify();
  assert.equal(chatPanel.value, 'details');
  assert.equal(backLayerOpen(), true);
  back();
  // A notification can leave main's old panel entry behind. Check only the visible layers.
  assert.deepEqual(route.value, group);
  assert.equal(Number(menu) + Number(chatPanel.value === 'details'), 1);
});

test('browser Back with two registered overlays above Group info dismisses only one layer', (t) => {
  const { back } = phoneHistory(t, group);
  setChatPanel(groupId, 'details');
  const open = new Set(['call', 'add']);
  for (const name of open) t.after(addBackLayer({ open: () => open.has(name), close: () => { open.delete(name); } }));
  back();
  assert.deepEqual(route.value, group);
  assert.equal(open.size + Number(chatPanel.value === 'details'), 2);
});

test('two notifications without a menu leave Chat visible when Back dismisses Group info', (t) => {
  const { notify, back } = phoneHistory(t, group);
  setChatPanel(groupId, 'details');
  notify(); notify();
  assert.equal(chatPanel.value, 'details');
  back();
  // Main can leave a buried marker below the notifications.
  assert.equal(chatPanel.value, null);
  assert.deepEqual(route.value, group);
});

for (const member of ['agent', 'person']) test(`a group ${member} opens Team and Back returns to Chat`, (t) => {
  const { back } = phoneHistory(t, group);
  setChatPanel(groupId, 'details');
  assert.equal(chatPanel.value, 'details');
  openGroupMember(member === 'agent' ? 'ag_one' : 'per_one');
  assert.deepEqual(route.value, member === 'agent' ? { view: 'team', agentId: 'ag_one' } : { view: 'team', personId: 'per_one' });
  assert.equal(chatPanel.value, null);
  back(headerBack);
  // Main may leave stale markers when restoring the panel on return from Team.
  assert.deepEqual(route.value, group);
  assert.equal(chatPanel.value, null);
});

test('one Back closes Group info after restarting with a saved panel choice', (t) => {
  const { restart, back } = phoneHistory(t, group);
  setChatPanel(groupId, 'details');
  restart();
  assert.equal(chatPanel.value, 'details');
  back();
  // Main can leave an old panel marker from before restart.
  assert.equal(chatPanel.value, null);
  assert.deepEqual(route.value, group);
});

for (const first of ['panel', 'notification']) test(`Calls to the same group, ${first} first, then Team and Open chat`, (t) => {
  const { notify, back } = phoneHistory(t, calls);
  if (first === 'notification') notify();
  setChatPanel(groupId, 'details');
  if (first === 'panel') notify();
  assert.deepEqual(route.value, group);
  assert.equal(chatPanel.value, 'details');
  openGroupMember('ag_one');
  go.chat('ch_direct');
  assert.deepEqual(route.value, { view: 'chat', id: 'ch_direct' });
  back();
  assert.deepEqual(route.value, { view: 'team', agentId: 'ag_one' });
  assert.equal(chatPanel.value, null);
  back();
  // Main can leave stale markers on returning from Team. Do not count further Backs.
  assert.deepEqual(route.value, group);
  assert.equal(chatPanel.value, null);
});

test('desktop Group info leaves browser Back to the router across restart', (t) => {
  const { back, restart } = phoneHistory(t, { view: 'chats' }, { mobile: false });
  go.chat(groupId);
  setChatPanel(groupId, 'details');
  restart();
  assert.equal(chatPanel.value, 'details');
  back();
  assert.deepEqual(route.value, { view: 'chats' });
  go.chat(groupId);
  assert.equal(chatPanel.value, 'details', 'the per-chat choice survived');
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
  assert.match(item, /<div class=\{kind\} data-message-id=\{message\.id\}[ >]/, 'a status line is not');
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
  assert.deepEqual(nextBack({ view: 'dashboard' }, { ...none }), { view: 'tasks' });
  assert.deepEqual(nextBack({ view: 'meeting', chat: 'ch_a', messages: true }, { ...none }), { view: 'meeting', chat: 'ch_a' });
});
