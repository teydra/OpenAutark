// Back is the history of the screens the person was on (ui/lib/router.ts back, ui/pwa/back.ts autarkBack): the system's
// Back and a header arrow show the screen before, a phone app's link (location.hash) counts as a screen too, and only with
// nothing behind does Back walk one step up, until the Tasks page lets the app go. Before, it went to a fixed parent – from
// an agent's page opened in a chat to a list the person had never been on.
// Owns: these assertions. Never: renders.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as router from '../../../src/ui/lib/router.ts';
import { route } from '../../../src/ui/lib/store.ts';
import { autarkBack } from '../../../src/ui/pwa/back.ts';

const { back: headerBack, canGoBack, formatRoute, go, navigate, parseRoute, startRouter } = router;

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
  return { ...seen, seen, history, /** a notification tap: MainActivity.toPage */ link: (hash: string) => { location.hash = hash; } };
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
    if (!start) view.link('#/chat/ch_a');
    assert.deepEqual(walk(), ['#/chats', '#/tasks'], `opened on '${start}'`);
    assert.equal(view.history.length, start ? 1 : 2);
    assert.equal(view.seen.left, 0, 'no Back went into nothing');
  }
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
