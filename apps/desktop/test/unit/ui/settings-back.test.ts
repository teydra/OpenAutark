// Owner 18.12.2026: one Back from a settings page opened in another area returns there (never to the settings list and then
// out of the app), and a meeting's settings sit at the meeting (ui/lib/router.ts back, closeMeetingSettings,
// ui/pwa/back.ts). The Meetings header has no gear.
// Owns: these assertions. Never: renders.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { back as headerBack, closeMeetingSettings, closeSettings, formatRoute, go, navigate, parseRoute, settingsOriginBehind, startRouter, type Route } from '../../../src/ui/lib/router.ts';
import { openMemberProfile } from '../../../src/ui/lib/shell-state.ts';
import { route } from '../../../src/ui/lib/store.ts';
import { closeFeedback, feedbackOpen } from '../../../src/ui/feedback/feedback.ts';
import { autarkBack, nextBack } from '../../../src/ui/pwa/back.ts';

const none = { overlay: false, sheet: false, area: false };

/** A browser history whose back() lands at once; `left` counts Backs that would leave the app. */
function phone(t: TestContext, initial: Route) {
  const host = new EventTarget();
  const location = { hash: formatRoute(initial) };
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash: location.hash }];
  const seen = { left: 0, entries };
  const history = {
    get state() { return entries.at(-1)?.state; },
    pushState(state: unknown, _title: string, hash: string) { location.hash = hash; entries.push({ state, hash }); },
    replaceState(state: unknown, _title: string, hash: string) { location.hash = hash; entries[entries.length - 1] = { state, hash }; },
    back() {
      if (entries.length === 1) { seen.left++; return; }
      entries.pop();
      location.hash = entries.at(-1)!.hash;
      host.dispatchEvent(new Event('popstate'));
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
  route.value = initial;
  startRouter();
  return seen;
}

const origins: Route[] = [
  { view: 'calls' }, { view: 'calls', settings: 'ch_a' }, { view: 'meeting', chat: 'ch_a' }, { view: 'meeting', chat: 'ch_a', settings: true },
  { view: 'chat', id: 'ch_b' }, { view: 'tasks', task: 'task_abc12345' }, { view: 'tasks' }, { view: 'team', agentId: 'ag_1' },
];
for (const origin of origins) for (const [how, back] of [['system', autarkBack], ['header', headerBack]] as const) {
  test(`${how} Back from a settings page opened at ${formatRoute(origin)} returns exactly there`, (t) => {
    const seen = phone(t, origin);
    go.settings('meetings');
    assert.equal(settingsOriginBehind(route.value), true);
    assert.notEqual(back(), false, 'the app stays in front');
    assert.deepEqual(route.value, origin);
    assert.deepEqual([seen.left, seen.entries.length], [0, 1], 'nothing is left behind it');
  });
}

test('a page opened in the settings list goes back to the list, then to where Settings was opened', (t) => {
  phone(t, { view: 'calls' });
  go.settings();
  go.settings('devices');
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, { view: 'settings' });
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, { view: 'calls' });
});

test('a settings page without a place behind it goes to the list, then to Tasks', (t) => {
  phone(t, { view: 'settings', section: 'devices' });
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, { view: 'settings' });
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, { view: 'tasks' });
  assert.equal(autarkBack(), false);
});

test('another page in the same entry (the computer\'s page list): Back still returns to where Settings was opened', (t) => {
  phone(t, { view: 'calls' });
  go.settings('meetings');
  navigate({ view: 'settings', section: 'devices' }, { replace: true });
  assert.equal(settingsOriginBehind(route.value), true);
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, { view: 'calls' });
});

for (const start of [{ view: 'settings', section: 'plugins' }, { view: 'settings', section: 'plugins', entry: 'discover' }] as Route[]) {
  test(`switching between the two plugin pages (opened at ${formatRoute(start)}) keeps one Back to the chat`, (t) => {
    const seen = phone(t, { view: 'chat', id: 'ch_b' });
    navigate(start);
    navigate({ view: 'settings', section: 'plugins', entry: 'discover' }, { replace: true });
    navigate({ view: 'settings', section: 'plugins' }, { replace: true });
    navigate({ view: 'settings', section: 'plugins', entry: 'discover' }, { replace: true });
    assert.equal(settingsOriginBehind(route.value), true);
    assert.equal(autarkBack(), true);
    assert.deepEqual(route.value, { view: 'chat', id: 'ch_b' });
    assert.equal(seen.entries.length, 1);
  });
}

test('the computer\'s Back from Settings adds no entry, so closing the meeting\'s settings then shows the list', (t) => {
  const seen = phone(t, { view: 'calls' });
  navigate({ view: 'calls', settings: 'ch_a' });
  go.settings('meetings');
  navigate({ view: 'settings', section: 'devices' }, { replace: true });
  closeSettings();
  assert.deepEqual(route.value, { view: 'calls', settings: 'ch_a' });
  closeMeetingSettings();
  assert.deepEqual(route.value, { view: 'calls' });
  assert.deepEqual([seen.left, seen.entries.length], [0, 1]);
});

test('Back from a Team profile to the directory never loops between the two', (t) => {
  phone(t, { view: 'team', agentId: 'ag_1' });
  const passed: string[] = [];
  while (autarkBack()) { passed.push(formatRoute(route.value)); assert.ok(passed.length < 6, passed.join(' → ')); }
  assert.deepEqual(passed, ['#/settings/team', '#/settings', '#/tasks']);
});

test('a meeting\'s settings have an address at the list and at the meeting, and one Back closes only them', (t) => {
  for (const at of [{ view: 'calls', settings: 'ch_a' }, { view: 'meeting', chat: 'ch_a', settings: true }] as const) {
    assert.deepEqual(parseRoute(formatRoute(at)), at);
  }
  assert.deepEqual(nextBack({ view: 'calls', settings: 'ch_a' }, none), { view: 'calls' });
  assert.deepEqual(nextBack({ view: 'meeting', chat: 'ch_a', settings: true }, none), { view: 'meeting', chat: 'ch_a' });
  for (const close of [autarkBack, closeMeetingSettings]) {
    const seen = phone(t, { view: 'meeting', chat: 'ch_a' });
    navigate({ view: 'meeting', chat: 'ch_a', settings: true });
    close();
    assert.deepEqual(route.value, { view: 'meeting', chat: 'ch_a' });
    assert.equal(seen.entries.length, 1);
    close === closeMeetingSettings && close();
    assert.deepEqual(route.value, { view: 'meeting', chat: 'ch_a' }, 'closing twice goes no further');
  }
});

test('a reload on a meeting\'s settings closes to the list in place', (t) => {
  const seen = phone(t, { view: 'calls', settings: 'ch_a' });
  closeMeetingSettings();
  assert.deepEqual(route.value, { view: 'calls' });
  assert.deepEqual([seen.entries.length, seen.left], [1, 0]);
});

test('a member opened from a meeting\'s settings comes back to them', (t) => {
  const at = { view: 'calls', settings: 'ch_a' } as const;
  phone(t, at);
  openMemberProfile({ memberId: 'ag_1', kind: 'agent' } as never);
  assert.deepEqual(route.value, { view: 'team', agentId: 'ag_1' });
  assert.equal(autarkBack(), true);
  assert.deepEqual(route.value, at);
});

test('the Meetings header has no gear; each meeting\'s card and the meeting itself open its settings', () => {
  const source = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');
  const list = source('calls/CallsPage.tsx');
  const header = /export function callsListHeader[\s\S]*?\n\}/.exec(list)?.[0] ?? '';
  assert.doesNotMatch(header, /cells/); // New call stands in the page, not in the header
  assert.match(list, />New call</);
  assert.doesNotMatch(header, /gear|settings/i);
  assert.match(list, /onClick=\{\(\) => navigate\(\{ view: 'calls', settings: chat\.id \}\)\}/);
  assert.match(source('meeting/MeetingView.tsx'), /navigate\(\{ view: 'meeting', chat: conversationId, settings: true \}\)/);
});

/** MainActivity.backParked's own script: Back while a pairing waits behind the page. 'true': the pairing stays there for now. */
const shellBack = () => {
  const java = readFileSync(new URL('../../../../android/app/src/main/java/com/teydralab/autark/android/MainActivity.java', import.meta.url), 'utf8');
  const script = /void backParked\(\)[\s\S]*?evaluateJavascript\("((?:[^"\\]|\\.)*)"/.exec(java)?.[1];
  assert.ok(script);
  return new Function(`return ${script}`) as () => boolean;
};
test('feedback over a parked pairing: Back closes the form and leaves the page where it was; the form\'s own word brings the pairing back, not this answer', (t) => {
  const seen = phone(t, { view: 'tasks' });
  t.after(() => { feedbackOpen.value = false; });
  feedbackOpen.value = true;
  (window as unknown as { autarkBack: () => boolean }).autarkBack = () => { closeFeedback(); return true; }; // the panel's Back layer (lib/panel.tsx)
  assert.equal(shellBack()(), true);
  assert.equal(feedbackOpen.value, false);
  assert.deepEqual([seen.entries.length, location.hash, seen.left], [1, '#/tasks', 0]);
});

test('feedback over a parked pairing in an older interface, whose Back opens the settings list at once: the answer itself brings the pairing back', (t) => {
  phone(t, { view: 'tasks' });
  location.hash = '#/settings/feedback'; // its feedback was a settings page
  (window as unknown as { autarkBack: () => boolean }).autarkBack = () => { navigate({ view: 'settings' }); return true; };
  assert.equal(shellBack()(), false);
});
