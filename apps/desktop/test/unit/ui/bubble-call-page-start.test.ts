// 24.12.2026 (7.1.28): the phone bubble's Call opens '#/chat/<id>?call=1' in a page that has only just started. The phone's own
// store puts the chats there at once, what this phone may do comes later – and the chat's call cell dropped the call it was asked
// for in between: the bubble waited 20 s and said that the call could not start. The page keeps the call until it can start it,
// as long as the bubble waits for it, and not a moment longer: no microphone opens after the bubble gave up.
// The real call layer, call cell, router, session rights and native port run here (bundled with esbuild, in node:vm over a small
// DOM stand-in). The stores, the drawing, the start itself (calls/join-room.ts callTap) and the Android app are stand-ins.
// Owns: these assertions. Never: the app's side (DotCallTest, PhoneRoutesTest) or real audio.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build, test } from '../../helpers/esbuild-gate.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const CHAT = '1.1.1';
const RIGHTS = { kind: 'device', secure: true, allowedMethods: ['voice.transcribe', 'messages.send', 'files.upload', 'chats.get'] };

const signals = (values: Record<string, string>) => `import { signal } from '@preact/signals'; ${Object.entries(values).map(([name, value]) => `export const ${name} = signal(${value});`).join(' ')}`;
const nothing = (...names: string[]) => names.map((name) => `export const ${name} = () => null;`).join(' ');
/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/platform.ts': `export const platform = 'pwa';`,
  'lib/store.ts': signals({ conversationMap: 'new Map()', isMobile: 'true', shownConversationId: 'null' }),
  'lib/shell-state.ts': signals({ voiceSessions: '[]' }),
  'lib/back-layers.ts': nothing('addBackLayer'),
  'lib/ui.tsx': nothing('Icon'),
  'lib/store-text-only.ts': 'export const iosStoreTextOnly = () => false;',
  'lib/toasts.ts': 'export const toastError = (error) => { throw error; };',
  'meeting/open-meeting.ts': nothing('isRoom', 'openMeeting'),
  'pwa/native.ts': 'export const isAndroidApp = () => true;',
  'chat/composer/voice.ts': `import { can } from '../../lib/session.ts'; export const conversationAvailable = () => can('voice.transcribe') && can('messages.send') && can('files.upload') && can('chats.get'); export const stopVoice = async () => {};`,
  'chat/call/mute.ts': `${signals({ callMuted: 'false' })} export const setCallMuted = () => {};`,
  'chat/call/realtime-call.ts': `${signals({ realtimeChat: 'null' })} export const talking = () => false; export const stopRealtime = () => {};`,
  'chat/call/call-view.ts': `${signals({ callShare: 'null' })} export const stopShare = () => {};`,
  'chat/call/share-link.ts': 'export const watchShare = () => () => {};',
  'chat/call/CallCard.tsx': nothing('CallCard'),
  'chat/call/call-start.ts': nothing('answerRing', 'joinCall'),
  'chat/call/call-notices.ts': signals({ offeredCalls: '[]' }),
  'calls/call-live-store.ts': `${signals({ inCallOpen: 'null', liveStates: '[]', rings: '[]' })} export const demo = false; export const watchLive = () => () => {}; ${nothing('demoHere', 'demoSeat', 'dropLive', 'liveInChat', 'startScoped')}`,
  'calls/InCall.tsx': nothing('InCall', 'useNow'),
  'calls/in-call-model.ts': nothing('pillLine'),
  'calls/calls-list-model.ts': 'export const joinsDirectly = () => false;',
  'calls/CallSheet.tsx': nothing('CallSheet'),
  'calls/join-room.ts': 'export const callTap = async (chat) => { globalThis.started.push(chat.id); }; export const joinRoomPath = async () => {};',
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `
      import { h, render } from 'preact';
      import { CallLayer } from './calls/CallPill.tsx';
      import { useCallCell } from './chat/call/CallHeader.tsx';
      import { conversationMap } from './lib/store.ts';
      import { route, startRouter } from './lib/router.ts';
      export { callLink, callRequest, navigate } from './lib/router.ts';
      export { session } from './lib/session.ts';
      export { adoptPort } from './pwa/native-port.ts';
      export { conversationMap };
      const Head = ({ chat }) => { useCallCell(chat); return null; };
      const App = () => {
        const chat = route.value.view === 'chat' ? conversationMap.value.get(route.value.id) : undefined;
        return [h(CallLayer, { key: 'layer' }), chat && h(Head, { key: chat.id, chat })];
      };
      export const open = (root) => { startRouter(); render(h(App, null), root); };`,
  },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js', resolveDir: path.join(UI, path.dirname(args.path)) }));
    },
  }],
});

/** Lets everything run that waits for no clock: messages, Preact's drawing and its effects. */
async function settle(): Promise<void> { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); }

/**
 * The page the bubble's Call opened. The app says once that it opened this chat's call and how long its bubble still waits
 * (`left`; undefined: an app that does not say it). `rights` and `chat`: they are there from the start.
 */
async function page(t: TestContext, { left, rights = false, chat = true }: { left?: number; rights?: boolean; chat?: boolean } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const started: string[] = [];
  const heard: Record<string, () => void> = {};
  const location = { hash: `#/chat/${CHAT}?call=1` };
  const go = (_state: unknown, _title: string, url: string) => { location.hash = url; };
  const context: Record<string, any> = {
    document: { ...tinyDocument, createElement: (name: string) => new Node(name), body: new Node('body') },
    location, history: { state: null, replaceState: go, pushState: go }, addEventListener: (type: string, run: () => void) => { heard[type] = run; }, removeEventListener() {},
    started, console, performance, URLSearchParams, queueMicrotask, Date, clearTimeout,
    // Preact runs its effects in a setTimeout without a delay: that is the next moment, not a wait. Held by the test's clock, the call
    // cell would look only after the rights came, and the fault would not show.
    setTimeout: (run: () => void, ms?: number) => (ms ? setTimeout(run, ms) : setImmediate(run)),
    requestAnimationFrame: (run: () => void) => setImmediate(run), cancelAnimationFrame: clearImmediate,
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const ui = context.page;
  const giveRights = () => { ui.session.value = RIGHTS; };
  const giveChat = () => { ui.conversationMap.value = new Map([[CHAT, { id: CHAT, title: 'Manager', settings: {} }]]); };
  let opened: string = CHAT;
  const port = {
    onmessage: null as null | ((event: { data: string }) => void), close() {},
    postMessage(data: string) {
      if (JSON.parse(data).t !== 'call.opened') return;
      const answer = { t: 'call.opened', chat: opened, ...(opened && left !== undefined ? { left } : {}) };
      opened = '';
      setImmediate(() => port.onmessage?.({ data: JSON.stringify(answer) }));
    },
  };
  if (rights) giveRights();
  if (chat) giveChat();
  ui.adoptPort(port);
  port.onmessage!({ data: JSON.stringify({ t: 'status', connected: true, callOpened: true }) });
  ui.open(new Node('div'));
  await settle();
  return {
    started, ui, giveRights, giveChat,
    /** Time passes, and what waited for it runs. */
    async pass(ms: number) { t.mock.timers.tick(ms); await settle(); },
    /** The app opens the call's address once more: the bubble asks again when the page behind it did not take the call in 5 s. */
    async again() { opened = CHAT; location.hash = `#/chat/${CHAT}?call=1`; heard.hashchange!(); await settle(); },
    /** Nothing of the call is left that could still start it. */
    forgotten: () => ui.callLink.value === null && ui.callRequest.value === null,
  };
}

test('what the phone may do is known already: the call starts at once, once', async (t) => {
  const { started, giveRights, pass, forgotten } = await page(t, { left: 17_000, rights: true });
  assert.deepEqual(started, [CHAT]);
  assert.ok(forgotten());
  giveRights(); // the same answer again after a new connection
  await pass(30_000);
  assert.deepEqual(started, [CHAT]);
});

test('7.1.28: the chat is there before the phone knows what it may do: the call waits for that and starts once', async (t) => {
  const { started, giveRights, pass, forgotten } = await page(t, { left: 17_000 });
  await pass(6_000);
  assert.deepEqual(started, [], 'nothing may start yet');
  giveRights();
  await pass(0);
  assert.deepEqual(started, [CHAT]);
  assert.ok(forgotten());
  await pass(30_000);
  assert.deepEqual(started, [CHAT], 'never a second time');
});

test('the chat itself comes later than the address: its call still starts', async (t) => {
  const { started, giveChat, pass } = await page(t, { left: 17_000, rights: true, chat: false });
  await pass(4_000);
  assert.deepEqual(started, []);
  giveChat();
  await pass(0);
  assert.deepEqual(started, [CHAT]);
});

test('the bubble asks again while the page still waits: one call', async (t) => {
  const { started, giveRights, again, pass } = await page(t, { left: 20_000 });
  await pass(5_000);
  await again();
  giveRights();
  await pass(0);
  await pass(30_000);
  assert.deepEqual(started, [CHAT]);
});

test('the bubble gave the call up: no microphone opens afterwards, whatever comes later', async (t) => {
  const { started, giveRights, pass, forgotten } = await page(t, { left: 14_000 });
  await pass(13_999);
  assert.ok(!forgotten(), 'until then it waits');
  await pass(1);
  assert.ok(forgotten());
  giveRights();
  await pass(30_000);
  assert.deepEqual(started, []);
});

test('the bubble had given it up before the page asked: no call', async (t) => {
  const { started, forgotten } = await page(t, { left: 0, rights: true });
  assert.deepEqual(started, []);
  assert.ok(forgotten());
});

test('an app that does not say how long: the page waits its own 20 s', async (t) => {
  const { started, giveRights, pass } = await page(t);
  await pass(19_000);
  giveRights();
  await pass(0);
  assert.deepEqual(started, [CHAT]);
});

test('the person went to another place meanwhile, or ended it: no call, not even back in the chat', async (t) => {
  await t.test('another place', async (t) => {
    const { started, ui, giveRights, pass, forgotten } = await page(t, { left: 17_000 });
    ui.navigate({ view: 'tasks' });
    await pass(1_000);
    assert.ok(forgotten());
    ui.navigate({ view: 'chat', id: CHAT });
    giveRights();
    await pass(1_000);
    assert.deepEqual(started, []);
  });
  await t.test('End in the notice (boot/desktop.ts stopAllVoice)', async (t) => {
    const { started, ui, giveRights, pass } = await page(t, { left: 17_000 });
    ui.callLink.value = null;
    ui.callRequest.value = null;
    giveRights();
    await pass(1_000);
    assert.deepEqual(started, []);
  });
});
