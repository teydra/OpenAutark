// B-076 on the UI side: the remote website tab's helpers (src/ui/workspace/remote-web.ts) – a tab on a PC is one feed
// key and back (no device: this PC), the same input failure is said once in a while – and the feed's pull loop with
// `retryMs` (browser-feed.ts): a PC that cannot be reached shows its reason, the loop asks again after the wait and the
// picture comes back by itself; without a view nothing is asked any more. Konrad 24.11.2026: while this window's
// connection is away the last picture stays and a tap waits for the connection (quiet-reconnect.test.ts has the whole
// path through rpc). The view's wiring is read from its source (no DOM here): its picture never
// takes the keyboard by itself (BrowserSurface autoFocus false – only a click does), the pane's tab shortcuts stay the
// app's, its toolbar keeps the address row's cells in their places with the pane's menu cell last, a problem stands in
// the picture's place only after the grace, and the page's dialog lies over the picture.
// Owns: these assertions only. Never: a DOM, runtime or socket.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROBLEM_GRACE_MS, browserProblem, farProblem, inputFailure, remoteKey, remoteTarget, sayOnce } from '../../../src/ui/workspace/remote-web.ts';
import { LOST_TEXT, NOT_SENT_DESKTOP, NOT_SENT_PHONE, RpcError, errorText } from '../../../src/ui/lib/rpc-error.ts';
import { toastError, toasts, unsent } from '../../../src/ui/lib/toasts.ts';
import { unsentToast } from '../../../src/ui/shell/connection-line.ts';
import { createInputSender } from '../../../src/ui/workspace/browser-input.ts';
import type { BrowserInput } from '../../../src/shared/model/browser.ts';
import { createBrowserFeed, type FeedView } from '../../../src/ui/workspace/browser-feed.ts';
import type { SideFrame, SideViewState } from '../../../src/shared/model/side-view.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const WORKSPACE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/workspace');
const source = (file: string) => readFileSync(path.join(WORKSPACE, file), 'utf8');

test('a tab on a PC is one feed key and back; an empty device is this PC', () => {
  assert.equal(remoteKey('dev_a', 'web-1'), 'dev_a|web-1');
  assert.deepEqual(remoteTarget(remoteKey('dev_a', 'web-1')), { device: 'dev_a', tab: 'web-1' });
  assert.deepEqual(remoteTarget(remoteKey('', 'web-1')), { tab: 'web-1' });
});

test('the same failure is said once per period, a different one at once', () => {
  let now = 0;
  const fresh = sayOnce(5000, () => now);
  assert.equal(fresh('The page did not take that input.'), true);
  now = 4000;
  assert.equal(fresh('The page did not take that input.'), false);
  assert.equal(fresh('There is no picture of this tab yet.'), true);
  now = 9500;
  assert.equal(fresh('There is no picture of this tab yet.'), true);
});

test('a failed pull shows its reason and is tried again after retryMs while the view stays', async () => {
  const state: SideViewState = { tab: 'web-1', pc: 'office-pc', open: true, live: true, url: 'https://a.example/', title: 'A', back: false, forward: false, loading: false, at: 1 };
  let calls = 0;
  let viewers = 0;
  const feed = createBrowserFeed<SideViewState, SideFrame>({
    subscribe: () => Promise.reject(new Error('pulled')), unsubscribe: async () => undefined,
    onState: () => () => {}, onFrame: () => () => {}, onOpen: () => () => {},
    errorText: (error) => (error as Error).message,
    pulls: () => true,
    pull: async () => {
      calls++;
      if (calls === 1) throw new Error('office-pc is not reachable (seen 2 min ago).');
      if (calls === 2) return { state, frame: { tab: 'web-1', data: 'JPEG', width: 1280, height: 800, at: 2 } };
      await wait(viewers ? 5 : 0);
      return { state };
    },
    pullPart: async () => ({ data: '' }),
    retryMs: 20,
  });
  const seen: Array<FeedView<SideViewState, SideFrame>> = [];
  viewers = 1;
  const off = feed.subscribe('dev_a|web-1', (view) => { seen.push(view); });
  await wait(5);
  assert.equal(seen.at(-1)?.error, 'office-pc is not reachable (seen 2 min ago).');
  await wait(40);
  assert.equal(seen.at(-1)?.error, null, 'the picture came back by itself');
  assert.equal(seen.at(-1)?.frame?.data, 'JPEG');
  viewers = 0;
  off();
  const after = calls;
  await wait(40);
  assert.ok(calls <= after + 1, 'without a view the loop ends');
});

test('Konrad 24.11.2026: this window\'s dropped connection is no problem of the picture; a far PC\'s problem shows after the grace', () => {
  assert.equal(farProblem(LOST_TEXT), null, 'the pulls the drop broke start again on reconnect');
  assert.equal(farProblem('Your PC is not reachable right now – nothing was sent.'), null);
  assert.equal(farProblem('office-pc is not reachable (seen 2 min ago).'), 'office-pc is not reachable (seen 2 min ago).');
  assert.equal(farProblem(null, 'The page crashed.'), 'The page crashed.');
  assert.equal(farProblem(LOST_TEXT, 'The page crashed.'), 'The page crashed.');
  assert.equal(PROBLEM_GRACE_MS, 5000);
});

test('a tap made while the connection is away waits for it instead of failing (the sender drops nothing behind a lost one)', async () => {
  const sent: string[] = [];
  const failed: string[] = [];
  let open = false;
  const waiting: Array<() => void> = [];
  const send = (tab: string, input: BrowserInput) => new Promise<unknown>((resolve, reject) => {
    if (input.kind === 'key' && input.key === 'x') { reject(new Error(LOST_TEXT)); return; } // on its way when the drop came
    const go = () => { sent.push(`${tab} ${input.kind} ${input.kind === 'mouse' ? input.type : ''}`); resolve({ ok: true }); };
    if (open) go(); else waiting.push(go);
  });
  const sender = createInputSender(send, (error) => { failed.push((error as Error).message); }, { window: 8, lost: (error) => (error as Error).message === LOST_TEXT });
  const tap: BrowserInput = { kind: 'mouse', type: 'down', x: 10, y: 20, width: 400, height: 300, button: 'left', clicks: 1 };
  sender.push('web-1', { kind: 'key', type: 'down', key: 'x', code: '' });
  sender.push('web-1', tap);
  sender.push('web-1', { ...tap, type: 'up' });
  await wait(0);
  assert.deepEqual(failed, [], 'a lost input says nothing');
  open = true;
  for (const go of waiting.splice(0)) go();
  await wait(0);
  assert.deepEqual(sent, ['web-1 mouse down', 'web-1 mouse up'], 'in order once it is back');
});

test('the remote tab: no keyboard grab on a picture appearing, the address row\'s cells in their places, one connection line, the page\'s dialog', () => {
  const tab = source('RemoteWebTab.tsx');
  const surface = source('BrowserSurface.tsx');
  assert.match(tab, /<BrowserSurface [^]*?autoFocus=\{false\} appKeys /, 'the picture appearing (a tab switch on the other PC, a recovery) never takes the keyboard');
  assert.match(surface, /if \(props\.autoFocus !== false\) surface\.current\?\.focus/, 'only a takeover that asks for it focuses on mount');
  assert.match(surface, /onMouseDown=\{\(event\) => \{\s*surface\.current\?\.focus/, 'a click on the picture brings the keyboard');
  assert.match(source('pane-shortcuts.ts'), /closest\('\.browser-touch:not\(\[data-app-keys\]\)'\)/, 'the pane\'s tab shortcuts stay the app\'s in a remote picture');
  const toolbar = /<div class="browser-live-toolbar">([^]*?)\n {6}<\/div>/.exec(tab)?.[1] ?? '';
  const order = ['label="Back"', 'label="Forward"', 'label="Reload"', 'class="remote-web-mark"', '<Address', 'browser-live-trail'].map((cell) => toolbar.indexOf(cell));
  assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!)), `Back, Forward, Reload first, the menu cell last: ${order.join(', ')}`);
  assert.match(source('WorkspacePane.tsx'), /<RemoteWebTab [^>]*trail=\{<PaneMenu id=\{entry\.id\} \/>\}/, 'the pane\'s menu cell (All tabs, History, Full view) is there');
  assert.match(tab, /const connected = rpc\.status\.value === 'open'/);
  assert.match(tab, /const late = useLate\(connected \? farProblem\(error, state\?\.error\) : null, PROBLEM_GRACE_MS\)/, 'show a far PC problem only while connected, after its grace');
  assert.match(tab, /const problem = connected \? late : null;\s*[^\n]*\n\s*const shown = problem \? null : frame/, 'the connection line alone speaks, with or without a picture');
  assert.doesNotMatch(tab, /Offline .+the page shows again|\bOFFLINE\b/, 'never duplicate the global status in this pane');
  assert.match(tab, /send=\{send\}/);
  assert.match(tab, /const send = \(frameTab: string, input: BrowserInput\) => \{/, 'input goes to rpc.call, which holds it while the connection is away');
  assert.match(source('BrowserSurface.tsx'), /lost: \(error\) => connectionFailure\(error\) === 'lost'/, 'the surface\'s sender drops nothing behind an input the drop took');
  assert.match(tab, /state\?\.dialog && <PageDialog [^>]*onAnswer=\{\(answer\) => go\(\{ dialog: answer \}\)\}/, 'the page\'s dialog is answered from here');
});

test('Konrad 3.12.2026: an agent browser view never says the dropped connection a second time – short drop, long drop, and other failures stay', async () => {
  // the feed's own pull fails the way a drop breaks it (a short and a long one look the same to the view: the status line's 5 s grace decides)
  let drops = 2;
  const feed = createBrowserFeed<SideViewState, SideFrame>({
    subscribe: async () => { throw new Error('not used: this feed pulls'); }, unsubscribe: async () => undefined,
    onState: () => () => {}, onFrame: () => () => {}, onOpen: () => () => {},
    errorText, pulls: () => true,
    pull: async () => { await wait(5); if (drops-- > 0) throw Object.assign(new Error(LOST_TEXT), { code: 'unavailable' }); return { state: { tab: 'web-1', pc: 'office-pc', open: true, live: true, url: 'https://a.example/', title: 'A', back: false, forward: false, loading: false, at: 1 } }; },
    pullPart: async () => ({ data: '' }), retryMs: 10,
  });
  const seen: Array<FeedView<SideViewState, SideFrame>> = [];
  const off = feed.subscribe('dev_a|web-1', (view) => { seen.push(view); });
  await wait(60);
  off();
  const lost = seen.filter((view) => view.error === LOST_TEXT);
  assert.ok(lost.length > 0, 'the feed does carry the drop as its error (so the view must hold it back)');
  for (const view of lost) assert.equal(browserProblem(view.error, view.state?.error), null, 'short or long: nothing in the view');
  assert.equal(browserProblem(LOST_TEXT, null, LOST_TEXT), null, 'a tap the drop took is no line either');
  assert.equal(browserProblem(null, null, NOT_SENT_PHONE), null, 'nor one that never went out (the status line says it)');
  assert.equal(browserProblem(null, null, 'The page did not take that input.'), 'The page did not take that input.', 'another input failure keeps its words');
  assert.equal(browserProblem('office-pc is not reachable (seen 2 min ago).'), 'office-pc is not reachable (seen 2 min ago).', 'a far PC problem too');
  assert.equal(browserProblem(LOST_TEXT, 'The browser crashed.', LOST_TEXT), 'The browser crashed.', 'the page\'s own error shows even in a drop');
  assert.equal(browserProblem(null, null, null), null);
  // state.error: the page's own text shows; a repeat of the drop (never set by the runtime today) does not – in any of the three slots
  assert.equal(browserProblem(null, LOST_TEXT), null, 'state.error carrying the drop says nothing');
  assert.equal(browserProblem(null, NOT_SENT_PHONE), null);
  assert.equal(browserProblem(null, NOT_SENT_DESKTOP), null);
  assert.equal(browserProblem(LOST_TEXT, LOST_TEXT, LOST_TEXT), null, 'all three the drop: nothing');
  assert.equal(browserProblem(LOST_TEXT, LOST_TEXT, 'The page did not take that input.'), 'The page did not take that input.', 'the drop in two slots does not hide a third, real failure');
  assert.equal(browserProblem(null, 'The live view could not start for this tab.'), 'The live view could not start for this tab.', 'the runtime\'s own page error keeps its words');
  assert.equal(browserProblem('Boom.', 'The browser crashed.', 'Nope.'), 'Boom.', 'the feed\'s error wins when several are real');
  assert.equal(browserProblem(undefined, undefined, undefined), null);
  assert.equal(browserProblem('', '', ''), null, 'empty texts are no line');
  const live = source('BrowserLive.tsx');
  assert.match(live, /const problem = browserProblem\(error, state\?\.error, inputError\)/, 'the agent browser view uses the one rule');
  assert.doesNotMatch(live, /error \?\? state\?\.error \?\? inputError/);
});

test('Konrad 3.12.2026: a long drop (many failed pulls in a row), then another failure, then the way back – the view only ever shows the other failure', async () => {
  const state: SideViewState = { tab: 'web-1', pc: 'office-pc', open: true, live: true, url: 'https://a.example/', title: 'A', back: false, forward: false, loading: false, at: 1 };
  const script: Array<string | 'ok'> = [LOST_TEXT, LOST_TEXT, LOST_TEXT, LOST_TEXT, LOST_TEXT, LOST_TEXT, NOT_SENT_PHONE, NOT_SENT_PHONE, 'office-pc is not reachable (seen 2 min ago).', 'ok'];
  let step = 0;
  const feed = createBrowserFeed<SideViewState, SideFrame>({
    subscribe: async () => { throw new Error('not used: this feed pulls'); }, unsubscribe: async () => undefined,
    onState: () => () => {}, onFrame: () => () => {}, onOpen: () => () => {},
    errorText, pulls: () => true,
    pull: async () => {
      await wait(3);
      const next = script[Math.min(step++, script.length - 1)];
      if (next === 'ok') return { state };
      throw Object.assign(new Error(next), { code: 'unavailable' });
    },
    pullPart: async () => ({ data: '' }), retryMs: 5,
  });
  const seen: Array<FeedView<SideViewState, SideFrame>> = [];
  const off = feed.subscribe('dev_a|web-1', (view) => { seen.push(view); });
  for (let waited = 0; step < script.length + 1 && waited < 5000; waited += 10) await wait(10); // the timers of a busy machine are slow; the script decides when it is over
  off();
  assert.ok(step >= script.length, 'the whole script ran (' + step + ' pulls)');
  const errors = seen.map((view) => view.error).filter((error): error is string => error !== null);
  assert.ok(errors.includes(LOST_TEXT) && errors.includes(NOT_SENT_PHONE), 'the feed carried both kinds of connection failure');
  const shown = seen.map((view) => browserProblem(view.error, view.state?.error)).filter((line) => line !== null);
  assert.deepEqual([...new Set(shown)], ['office-pc is not reachable (seen 2 min ago).'], 'only the far PC\'s own failure ever shows');
  assert.equal(seen.at(-1)?.error, null, 'after the way back the feed holds no error at all');
  assert.equal(browserProblem(seen.at(-1)?.error, seen.at(-1)?.state?.error), null);
});

test('3.12.2026: an input of the agent browser view that never went out is said once the connection is back – not lost with the hidden line', async () => {
  // the routing: a connection failure goes to `away` (toastError), never into the view's line; any other keeps its words
  const lines: string[] = [];
  const away: unknown[] = [];
  inputFailure(new RpcError({ code: 'unavailable', message: NOT_SENT_PHONE }), (text) => lines.push(text), (error) => away.push(error));
  inputFailure(new Error(NOT_SENT_DESKTOP), (text) => lines.push(text), (error) => away.push(error));
  inputFailure(new Error(LOST_TEXT), (text) => lines.push(text), (error) => away.push(error));
  inputFailure(new Error('The page did not take that input.'), (text) => lines.push(text), (error) => away.push(error));
  assert.deepEqual(lines, ['The page did not take that input.']);
  assert.equal(away.length, 3);

  // the whole path as BrowserLive wires it: the input waited QUEUE_LIMIT_MS and was rejected unsent
  toasts.value = [];
  unsent.value = [];
  let line: string | null = null;
  const onError = (failure: unknown) => inputFailure(failure, (text) => { line = text; }, (error) => toastError(error, 'The page did not take that'));
  const sender = createInputSender(async () => { throw new RpcError({ code: 'unavailable', message: NOT_SENT_PHONE }); }, onError,
    { window: 8, lost: (error) => (error as Error).message === LOST_TEXT });
  sender.push('web-1', { kind: 'key', type: 'down', key: 'x', code: 'KeyX' });
  sender.push('web-1', { kind: 'mouse', type: 'down', x: 10, y: 20, width: 400, height: 300, button: 'left', clicks: 1 });
  await wait(0);
  assert.equal(line, null, 'no second drop sentence in the view');
  assert.equal(browserProblem(null, null, line), null);
  assert.equal(toasts.value.length, 0, 'no red toast while the connection is away');
  assert.deepEqual(unsent.value, ['The page did not take that'], 'held once for the quiet toast after the reconnect');
  assert.deepEqual(unsentToast(unsent.value), { title: 'Not sent while the connection was away', body: 'The page did not take that', tone: 'info' });
  unsent.value = [];

  const live = source('BrowserLive.tsx');
  assert.match(live, /onError=\{\(failure\) => inputFailure\(failure, setInputError, \(away\) => toastError\(away, 'The page did not take that'\)\)\}/, 'the view routes its input failures through inputFailure');
  assert.doesNotMatch(live, /onError=\{\(failure\) => setInputError\(errorText\(failure\)\)\}/);
});