// Back is the history of the screens the person was on (ui/lib/router.ts back, ui/pwa/back.ts autarkBack): the system's
// Back and a header arrow show the screen before, a phone app's link (location.hash) counts as a screen too, and only with
// nothing behind does Back walk one step up, until the Tasks page lets the app go. Before, it went to a fixed parent – from
// an agent's page opened in a chat to a list the person had never been on.
// Owns: these assertions. Never: renders.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as router from '../../../src/ui/lib/router.ts';
import { readToken } from '../../../src/ui/lib/rpc-token.ts';
import { allAgents, conversations, removeById, removeChat, route, upsertById } from '../../../src/ui/lib/store.ts';
import { dropTask } from '../../../src/ui/lib/task-map.ts';
import { dropPerson } from '../../../src/ui/lib/people.ts';
import { autarkBack } from '../../../src/ui/pwa/back.ts';
import { addBackLayer, closeBackLayer } from '../../../src/ui/lib/back-layers.ts';

const { back: headerBack, canGoBack, closeSettings, formatRoute, foundGone, go, leaveGone, navigate, parseRoute, personRemoved, showsChat, startRouter, teamDirectory } = router;

const source = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
/** PhoneRoutes.opening: the script the Android app runs for a link its page has only just loaded for. */
const opening = new Function('route', `return ${/static String opening\(String route\) \{\s*return (.+);\s*\}/.exec(
  source('../android/app/src/main/java/com/teydralab/autark/android/PhoneRoutes.java'))![1]}`) as (route: string) => string;

/**
 * A browser's history as a phone app's WebView keeps it: an assigned location.hash is a new entry with no state and tells
 * the page (popstate, hashchange), Back lands at once; `left` counts Backs that found nothing behind.
 */
function webView(t: TestContext, initial = '') {
  const host = new EventTarget();
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash: initial }];
  let at = 0;
  const seen = { left: 0, get at() { return at; }, get hashes() { return entries.map((entry) => entry.hash); } };
  const changed = (from: string) => {
    host.dispatchEvent(new Event('popstate'));
    if (entries[at]!.hash !== from) host.dispatchEvent(Object.assign(new Event('hashchange'), { oldURL: `https://app.example/${from}` }));
  };
  const location = {
    pathname: '', search: '',
    get hash() { return entries[at]!.hash; },
    set hash(next: string) {
      const from = entries[at]!.hash;
      if (next === from) return;
      entries.splice(++at, Infinity, { state: null, hash: next });
      changed(from);
    },
  };
  const history = {
    get state() { return entries[at]!.state; },
    get length() { return entries.length; },
    pushState(state: unknown, _title: string, hash: string) { entries.splice(++at, Infinity, { state, hash }); },
    replaceState(state: unknown, _title: string, hash: string) { entries[at] = { state, hash }; },
    back() {
      if (at === 0) { seen.left++; return; }
      const from = entries[at--]!.hash;
      changed(from);
    },
  };
  const globals = { window: host, history, location, navigator: { userAgent: 'AutarkAndroid/1' } };
  const prior = Object.entries(globals).map(([key, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return { key, descriptor };
  });
  const before = route.value;
  t.after(() => {
    route.value = before;
    for (const { key, descriptor } of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  });
  route.value = parseRoute(initial);
  startRouter();
  const open = (hash: string) => { new Function('history', 'dispatchEvent', 'HashChangeEvent', opening(hash))(history, host.dispatchEvent.bind(host), Event); };
  return { ...seen, seen, history, open, /** a notification tap on the running app: MainActivity.toPage */ link: (hash: string) => { location.hash = hash; } };
}

const here = () => formatRoute(route.value);

/** Presses Back until the app would go to the background; the screens it showed on the way. */
function walk(press: () => boolean = autarkBack): string[] {
  const passed: string[] = [];
  while (press()) { passed.push(here()); assert.ok(passed.length < 12, passed.join(' → ')); }
  return passed;
}

for (const [how, press] of [['the system\'s Back', autarkBack], ['a header arrow', headerBack]] as const) {
  test(`${how} retraces the screens one by one, then lets the app go`, (t) => {
    webView(t);
    navigate({ view: 'chats' });
    go.chat('ch_a');
    go.agent('ag_1');
    go.context('ag_1');
    go.settings('devices');
    assert.deepEqual(walk(press), ['#/team/ag_1/context', '#/team/ag_1', '#/chat/ch_a', '#/chats', '#/tasks']);
  });
}

test('an agent opened in a chat goes back to the chat, not to a list never visited', (t) => {
  webView(t);
  go.chat('ch_a');
  go.agent('ag_1');
  assert.equal(autarkBack(), true);
  assert.equal(here(), '#/chat/ch_a');
});

test('a phone app\'s link counts as a screen: Back returns to the one it was tapped over', (t) => {
  const view = webView(t);
  go.settings('meetings');
  view.link('#/chat/ch_a');
  assert.equal(canGoBack(), true);
  assert.equal(autarkBack(), true);
  assert.equal(here(), '#/settings/meetings');
});

test('a link into a page just opened walks up, adds no entry and then lets the app go', (t) => {
  for (const start of ['', '#/chat/ch_a']) {
    const view = webView(t, start);
    if (!start) view.open('#/chat/ch_a'); // the app started by a tapped notification
    assert.deepEqual(walk(), ['#/chats', '#/tasks'], `opened on '${start}'`);
    assert.equal(view.history.length, 1);
    assert.equal(view.seen.left, 0, 'no Back went into nothing');
  }
});

test('a notification tapped on the untouched start screen goes back to it, the Tasks page', (t) => {
  const view = webView(t);
  view.link('#/chat/ch_a');
  assert.deepEqual(walk(), ['#/tasks']);
});

test('signed in by a #token= address, the Tasks link on the start screen adds no screen and never leaves the app', (t) => {
  const view = webView(t, '#token=abc');
  assert.equal(readToken(), 'abc');
  view.link('#/tasks');
  assert.equal(here(), '#/tasks');
  assert.deepEqual([view.seen.at, view.seen.left], [0, 0]);
  assert.deepEqual(walk(), []);
});

test('the Tasks tab on the start screen adds no second Tasks page', (t) => {
  const view = webView(t);
  navigate({ view: 'tasks' });
  assert.equal(view.history.length, 1);
  assert.equal(autarkBack(), false);
});

/** What chat/chat-actions.ts away, MeetingSettings.tsx gone and team/menus.ts archiveAgent do. */
const chatGone = (to: '#/tasks' | '#/calls' = '#/tasks') => leaveGone(parseRoute(to), showsChat('ch_a'));

test('a deleted or left chat is not behind Back, and the Tasks page does not stand twice', (t) => {
  webView(t);
  navigate({ view: 'chats' });
  go.chat('ch_a');
  chatGone();
  assert.equal(here(), '#/tasks');
  assert.deepEqual(walk(), ['#/chats', '#/tasks']);
});

test('a chat opened from the Tasks page and deleted leaves nothing behind', (t) => {
  webView(t);
  go.chat('ch_a');
  chatGone();
  assert.equal(here(), '#/tasks');
  assert.equal(autarkBack(), false);
});

test('in a browser the open details panel\'s own entry goes with the deleted chat', (t) => {
  const view = webView(t);
  navigate({ view: 'chats' });
  go.chat('ch_a');
  view.history.pushState({ 'autark-layer': true }, '', '#/chat/ch_a'); // pwa/back.ts
  chatGone();
  assert.equal(here(), '#/tasks');
  assert.deepEqual(walk(), ['#/chats', '#/tasks']);
});

test('a meeting deleted in its settings leaves neither its settings nor its empty screen behind', (t) => {
  webView(t);
  navigate({ view: 'calls' });
  navigate({ view: 'meeting', chat: 'ch_a' });
  navigate({ view: 'meeting', chat: 'ch_a', settings: true });
  chatGone('#/calls');
  assert.equal(here(), '#/calls');
  assert.deepEqual(walk(), ['#/tasks']);
});

test('told twice while the step back is under way, the chat leaves by one step only', (t) => {
  const view = webView(t);
  go.settings('devices');
  navigate({ view: 'tasks' });
  go.chat('ch_a');
  const real = view.history.back;
  const later: (() => void)[] = [];
  view.history.back = () => { later.push(real); }; // a browser goes back only after the caller is done
  chatGone();
  chatGone();
  assert.equal(later.length, 1);
  view.history.back = real;
  later[0]!();
  assert.equal(here(), '#/tasks');
  assert.deepEqual(walk(), ['#/settings/devices', '#/tasks']);
});

test('an archived agent or a removed person leaves Settings > Team once', (t) => {
  for (const [name, leave] of [
    ['agent', () => leaveGone(teamDirectory(), (at) => at.view === 'team' && at.agentId === 'ag_1')],
    ['person', () => personRemoved('per_1')],
  ] as const) {
    webView(t);
    go.settings();
    navigate(teamDirectory());
    navigate(name === 'agent' ? { view: 'team', agentId: 'ag_1' } : { view: 'team', personId: 'per_1' });
    leave();
    assert.equal(here(), '#/settings/team', name);
    assert.deepEqual(walk(), ['#/settings', '#/tasks'], name);
  }
});

test('every place where the thing on screen goes away leaves it through leaveGone', () => {
  for (const file of ['src/ui/chat/chat-actions.ts', 'src/ui/meeting/MeetingSettings.tsx', 'src/ui/team/menus.ts']) {
    assert.match(source(file), /leaveGone\(/, file);
  }
});

test('where the browser has dropped the entries behind, Back walks up instead of doing nothing', (t) => {
  const view = webView(t);
  go.chat('ch_a');
  Object.defineProperty(globalThis, 'navigation', { configurable: true, value: { canGoBack: false } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'navigation'); });
  assert.equal(canGoBack(), false);
  assert.deepEqual(walk(), ['#/chats', '#/tasks']);
  assert.equal(view.seen.left, 0);
});

test('a link to the screen already shown leaves no second Back that seems dead', (t) => {
  const view = webView(t);
  go.chat('ch_a');
  view.link('#/chat/ch_a?call=1');
  assert.equal(here(), '#/chat/ch_a');
  assert.equal(autarkBack(), true);
  assert.equal(here(), '#/tasks');
});

test('a link after walking up is still remembered', (t) => {
  const view = webView(t, '#/chat/ch_a');
  walk();
  view.link('#/chat/ch_b');
  assert.equal(autarkBack(), true);
  assert.equal(here(), '#/tasks');
  assert.equal(autarkBack(), false);
});

test('a history the phone app has cleared never swallows Back', (t) => {
  const view = webView(t);
  view.history.replaceState({ 'autark-pushed': true }, '', '#/chat/ch_a'); // marked, yet nothing behind it any more
  route.value = parseRoute('#/chat/ch_a');
  assert.deepEqual(walk(), ['#/chats', '#/tasks']);
  assert.equal(view.seen.left, 0);
});

test('with nothing behind, an agent\'s activity, context and split go up to the agent first', () => {
  for (const at of ['#/team/ag_1/activity', '#/team/ag_1/context', '#/team/ag_1/split/sp_1']) {
    assert.equal(formatRoute(router.upFrom(parseRoute(at)) || parseRoute('')), '#/team/ag_1', at);
  }
});

// A thing that goes while its screen lies further back than directly behind: each through the door the app takes, from an
// event or from this window's own step (store.ts removeById, task-map.ts dropTask, people.ts dropPerson).
const further: { kind: string; show: (id: string) => void; path: (id: string) => string; remove: (id: string) => void }[] = [
  { kind: 'chat', show: (id) => go.chat(id), path: (id) => `#/chat/${id}`, remove: (id) => removeById(conversations, id) },
  { kind: 'meeting', show: (id) => navigate({ view: 'meeting', chat: id }), path: (id) => `#/meeting/${id}`, remove: (id) => removeById(conversations, id) },
  { kind: 'task', show: (id) => navigate({ view: 'tasks', task: id }), path: (id) => `#/tasks/${id}`, remove: (id) => dropTask(id) },
  { kind: 'agent', show: (id) => go.agent(id), path: (id) => `#/team/${id}`, remove: (id) => removeById(allAgents, id) },
  { kind: 'person', show: (id) => navigate({ view: 'team', personId: id }), path: (id) => `#/team/person/${id}`, remove: (id) => dropPerson(id) },
];

for (const { kind, show, path, remove } of further) {
  for (const [how, press] of [['the system\'s Back', autarkBack], ['a header arrow', headerBack]] as const) {
    test(`${how} steps over a ${kind} removed further back, never showing it`, (t) => {
      const view = webView(t);
      const id = kind === 'task' ? `task_gone${press.name.toLowerCase()}00` : `gone_${kind}_${press.name}`; // a task's address takes a task id only
      navigate({ view: 'chats' });
      show(id);
      go.settings('devices');
      navigate({ view: 'calls' });
      assert.equal(view.seen.hashes[2], path(id));
      remove(id);
      assert.deepEqual(walk(press), ['#/settings/devices', '#/chats', '#/tasks']);
      assert.equal(view.seen.left, 0);
    });
  }
}

/** A browser goes back only after the caller is done: the steps of one Back land one by one. */
function later(view: ReturnType<typeof webView>): () => void {
  const real = view.history.back;
  const queued: (() => void)[] = [];
  view.history.back = () => { queued.push(real); };
  return () => { for (let step = queued.shift(); step; step = queued.shift()) step(); };
}

test('several removed chats in a row are one Back, also where each step lands later', (t) => {
  const view = webView(t);
  const land = later(view);
  navigate({ view: 'chats' });
  go.chat('ch_row1');
  go.chat('ch_row2');
  go.chat('ch_row3');
  removeById(conversations, 'ch_row1');
  removeById(conversations, 'ch_row2');
  assert.equal(autarkBack(), true);
  assert.equal(here(), '#/chat/ch_row3', 'nothing removed is shown on the way');
  land();
  assert.equal(here(), '#/chats');
  assert.equal(view.seen.at, 1);
});

test('a withdrawn meeting closes on its removal event, not on a late removal for a previous room', (t) => {
  webView(t);
  const id = 'ch_invitation';
  upsertById(conversations, { id, chatRef: 'now', settings: { meeting: 'restricted' } } as never);
  navigate({ view: 'calls' });
  navigate({ view: 'meeting', chat: id });
  navigate({ view: 'meeting', chat: id, settings: true });
  removeChat(id, 'previous');
  assert.equal(here(), '#/meeting/ch_invitation/settings');
  removeChat(id, 'now');
  assert.equal(here(), '#/calls');
  assert.deepEqual(walk(), ['#/tasks']);
});

test('a removed chat between two visits of a list leaves no Back that seems dead', (t) => {
  webView(t);
  navigate({ view: 'chats' });
  go.chat('ch_twice');
  navigate({ view: 'chats' });
  removeById(conversations, 'ch_twice');
  assert.deepEqual(walk(), ['#/tasks']);
});

test('the chat the app started on, removed since, is replaced by the step up: Back never leaves the app on the way', (t) => {
  const view = webView(t, '#/chat/ch_first');
  go.settings('devices');
  removeById(conversations, 'ch_first');
  assert.deepEqual(walk(), ['#/chats', '#/tasks']);
  assert.equal(view.seen.left, 0);
});

test('a removal this window never heard of: Back goes on as soon as the screen learns that there is nothing', (t) => {
  webView(t);
  navigate({ view: 'chats' });
  go.chat('ch_unheard');
  go.settings('devices');
  assert.equal(autarkBack(), true);
  assert.equal(here(), '#/chat/ch_unheard');
  foundGone('chat', 'ch_unheard'); // store.ts ensureConversation: not_found or forbidden
  assert.equal(here(), '#/chats');
  assert.deepEqual(walk(), ['#/tasks']);
});

test('a removed chat that a tap asks for is shown, to say that it is gone; only Back passes it', (t) => {
  const view = webView(t);
  navigate({ view: 'chats' });
  removeById(conversations, 'ch_tapped');
  view.link('#/chat/ch_tapped'); // an old notification
  assert.equal(here(), '#/chat/ch_tapped');
  foundGone('chat', 'ch_tapped');
  assert.equal(here(), '#/chat/ch_tapped');
  go.settings('devices');
  assert.deepEqual(walk(), ['#/chats', '#/tasks']);
});

test('leaving the chat on screen passes an earlier removed one behind it too', (t) => {
  webView(t);
  navigate({ view: 'chats' });
  go.chat('ch_behind');
  go.chat('ch_shown');
  removeById(conversations, 'ch_behind');
  removeById(conversations, 'ch_shown');
  leaveGone({ view: 'tasks' }, showsChat('ch_shown'));
  assert.equal(here(), '#/tasks');
  assert.deepEqual(walk(), ['#/chats', '#/tasks']);
});

test('closing Settings after its chat was removed does not open it again', (t) => {
  webView(t);
  navigate({ view: 'chats' });
  go.chat('ch_closed');
  go.settings();
  removeById(conversations, 'ch_closed');
  closeSettings();
  assert.equal(here(), '#/chats');
});

test('joined again, a chat is behind Back again', (t) => {
  webView(t);
  navigate({ view: 'chats' });
  go.chat('ch_again');
  go.settings('devices');
  removeById(conversations, 'ch_again');
  upsertById(conversations, { id: 'ch_again', kind: 'group', title: 'Again', memberIds: [] } as never);
  t.after(() => { conversations.value = []; });
  assert.deepEqual(walk(), ['#/chat/ch_again', '#/chats', '#/tasks']);
});

test('the header\'s search field is under what lies over it: one Back closes the menu, the next the search', (t) => {
  const open = new Set(['search', 'menu']);
  t.after(addBackLayer({ open: () => open.has('search'), close: () => { open.delete('search'); }, under: true }));
  t.after(addBackLayer({ open: () => open.has('menu'), close: () => { open.delete('menu'); } }));
  closeBackLayer();
  assert.deepEqual([...open], ['search']);
  closeBackLayer();
  assert.deepEqual([...open], []);
});
