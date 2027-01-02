// Back is the history of the screens the person was on (ui/lib/router.ts back, ui/pwa/back.ts autarkBack): the system's
// Back and a header arrow show the screen before, a phone app's link (location.hash) counts as a screen too, and only with
// nothing behind does Back walk one step up, until the Tasks page lets the app go. Before, it went to a fixed parent – from
// an agent's page opened in a chat to a list the person had never been on.
// Owns: these assertions. Never: renders.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as router from '../../../src/ui/lib/router.ts';
import { allAgents, conversations, removeById, route } from '../../../src/ui/lib/store.ts';
import { dropTask } from '../../../src/ui/lib/task-map.ts';
import { dropPerson } from '../../../src/ui/lib/people.ts';
import { autarkBack } from '../../../src/ui/pwa/back.ts';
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

test('a phone app\'s link counts as a screen: Back returns to the one it was tapped over', (t) => {
  const view = webView(t);
  go.settings('meetings');
  view.link('#/chat/ch_a');
  assert.equal(canGoBack(), true);
  assert.equal(autarkBack(), true);
  assert.equal(here(), '#/settings/meetings');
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
