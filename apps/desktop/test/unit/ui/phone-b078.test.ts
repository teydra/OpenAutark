// B-078 phone UI: Back layer by layer (ui/pwa/back.ts nextBack), the sideways swipe between a chat and its area
// (ui/workspace/phone-swipe.ts swipeTurn), the Android app's mark (ui/pwa/native.ts) and the phone's words in Settings ›
// Devices (ui/settings/connect-text.ts).
// Owns: these assertions. Never: renders.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { autarkBack, nextBack, startBack } from '../../../src/ui/pwa/back.ts';
import { addBackLayer, backLayerOpen, closeFloating } from '../../../src/ui/lib/back-layers.ts';
import { back as headerBack, closeSettings, formatRoute, go, navigate, personRemoved, startRouter, thingHere, type Route } from '../../../src/ui/lib/router.ts';
import { conversations, isMobile, route } from '../../../src/ui/lib/store.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { chatPanel, openMemberProfile, setChatPanel, showsGroupInfo } from '../../../src/ui/lib/shell-state.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { isAndroidApp } from '../../../src/ui/pwa/native.ts';
import { EDGE_PX, OWNS_SIDEWAYS, SWIPED_MESSAGE, chatSwipe, swipeTurn } from '../../../src/ui/workspace/phone-swipe.ts';
import { readFileSync } from 'node:fs';
import { acceptDeviceLine, incomingWords, phoneDot, PHONE_IN_USE_MS } from '../../../src/ui/settings/connect-text.ts';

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

const groupId = 'ch_back_group';
const group = { view: 'chat', id: groupId } as const;
const calls = { view: 'calls', chat: groupId } as const;
const grid = { view: 'meeting', chat: groupId } as const;
const messages = { ...grid, messages: true } as const;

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
  const notify = () => navigate(group); // pwa/install.ts wf.navigate: a tapped notice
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
  openMemberProfile(chat.members.find(member => member.memberId === id)!);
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

test('removing a person goes back to the directory behind the profile, never twice, and keeps the workspace return', (t) => {
  const workspace = { view: 'tasks', date: '2026-12-01' } as const;
  const { back } = phoneHistory(t, workspace);
  go.settings('team');
  go.person('per_one');
  back(() => personRemoved('per_one'));
  assert.equal(location.hash, '#/settings/team');
  back(closeSettings);
  assert.deepEqual(route.value, workspace);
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

test('F30: a swipe towards the right that starts on a message replies to it; everything else stays', () => {
  assert.equal(chatSwipe('messages', 'msg_1'), 'reply', 'on a message: reply');
  assert.equal(chatSwipe('area', 'msg_1'), 'area', 'towards the left: the area, as before');
  assert.equal(chatSwipe('messages', undefined), 'messages', 'not on a message (the area, a status line, a task card, empty room): the area closes');
  assert.equal(SWIPED_MESSAGE, 'article.message[data-message-id]', 'only a text message\'s row (status lines and task cards are no article)');
  const item = readFileSync(new URL('../../../src/ui/chat/MessageItem.tsx', import.meta.url), 'utf8');
  assert.match(item, /<article class=\{`message /, 'a text message is an article.message');
  assert.match(item, /<div class="message task-message" data-message-id/, 'a task card is not');
  assert.match(item, /<div class=\{kind\} data-message-id=\{message\.id\}[ >]/, 'a status line is not');
  const shell = readFileSync(new URL('../../../src/ui/shell/MobileShell.tsx', import.meta.url), 'utf8');
  assert.match(shell, /if \(message && chatSwipe\(to, message\.id\) === 'reply' && reply\(message\)\) \{ buzz\(\); return; \}\s*setChatArea\(chatId, to === 'area'\);/, 'the reply with a tick, else the area as before');
});

test('Back from a meeting: the grid goes to Meetings and the meeting\'s chat back to the grid (the meeting goes on)', () => {
  assert.deepEqual(nextBack({ view: 'meeting', chat: 'ch_a' }, { ...none }), { view: 'calls' });
  assert.deepEqual(nextBack({ view: 'dashboard' }, { ...none }), { view: 'tasks' });
  assert.deepEqual(nextBack({ view: 'meeting', chat: 'ch_a', messages: true }, { ...none }), { view: 'meeting', chat: 'ch_a' });
});
