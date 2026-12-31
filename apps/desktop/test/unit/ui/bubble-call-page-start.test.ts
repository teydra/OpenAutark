// 24.12.2026 (7.1.28): the phone bubble's Call opens '#/chat/<id>?call=1' in a page that has only just started. The phone's own
// store puts the chats there at once, what this phone may do comes later – and the chat's call cell dropped the call it was asked
// for in between: the bubble waited 20 s and said that the call could not start. The page keeps the call until it can start it,
// as long as the bubble waits for it, and not a moment longer: no microphone opens after the bubble gave up.
// The real call layer, call cell, router, session rights and native port run here (bundled with esbuild, in node:vm over a small
// DOM stand-in). The stores, the drawing, the audio legs and the Android app are stand-ins.
// Owns: these assertions. Never: the app's side (DotCallTest, PhoneRoutesTest) or real audio.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';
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
  'lib/toasts.ts': 'export const toastError = (error) => globalThis.errors.push(error.message);',
  'meeting/open-meeting.ts': nothing('isRoom', 'openMeeting'),
  'meeting/room-topics.ts': `export const roomDoor = () => 'Join', useRoomTopics = () => [];`,
  'chat/call/call-link.ts': signals({ callLinkLost: 'false' }),
  'pwa/native.ts': 'export const isAndroidApp = () => true;',
  'chat/composer/voice.ts': `import { can } from '../../lib/session.ts'; export const conversationAvailable = () => can('voice.transcribe') && can('messages.send') && can('files.upload') && can('chats.get'); export const stopVoice = async () => {};`,
  'chat/call/mute.ts': `${signals({ callMuted: 'false' })} export const setCallMuted = () => {};`,
  'chat/call/realtime-call.ts': `${signals({ realtimeChat: 'null' })} export const talking = () => false; export const stopRealtime = () => {};`,
  'chat/call/call-view.ts': `${signals({ callShare: 'null', callShares: '[]' })} export const stopShare = () => {};`,
  'chat/call/quiet-here.ts': nothing('inCall', 'leaveQuiet'),
  'chat/call/share-link.ts': 'export const watchShare = () => () => {};',
  'chat/call/CallCard.tsx': nothing('CallCard'),
  'chat/call/call-start.ts': `
    export const boundTalk = (id, chatRef) => ({ chatRef });
    const leg = kind => async (id, call, deps) => { globalThis.started.push(id); globalThis.legs.push([kind, deps?.chatRef].join(':')); };
    export const startCall = leg('start'), answerRing = leg('answer'), joinCall = leg('join');`,
  'chat/call/call-notices.ts': signals({ liveCalls: '[]', offeredCalls: '[]' }),
  'calls/call-live-store.ts': `${signals({ inCallOpen: 'null', liveStates: '[]', rings: '[]' })} export const demo = false; export const watchLive = () => () => {}; ${nothing('demoHere', 'demoSeat', 'dropLive', 'liveInChat')} export const startScoped = async ({ conversationId }) => { globalThis.started.push(conversationId); };`,
  'calls/InCall.tsx': nothing('InCall', 'useNow'),
  'calls/in-call-model.ts': nothing('pillLine'),
  'calls/calls-list-model.ts': 'export const joinsDirectly = (chat) => chat.settings.room === true;',
  'calls/CallSheet.tsx': nothing('CallSheet'),
  'lib/dictation-notes.ts': 'export const microphoneProblem = () => undefined;',
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `
      import { h, render } from 'preact';
      import { CallLayer } from './calls/CallPill.tsx';
      import { hangUp, useCallCell } from './chat/call/CallHeader.tsx';
      import { conversationMap } from './lib/store.ts';
      import { route, startRouter } from './lib/router.ts';
      export { callLink, callRequest, navigate } from './lib/router.ts';
      export { session } from './lib/session.ts';
      export { adoptPort } from './pwa/native-port.ts';
      export { conversationMap, hangUp, route };
      export { offeredCalls } from './chat/call/call-notices.ts';
      const Head = ({ chat }) => { globalThis.cell = useCallCell(chat); return null; };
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
async function page(t: TestContext, { left, rights = false, chat = true, spoken, proof }: { left?: number; rights?: boolean; chat?: boolean; spoken?: string; proof?: string } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const started: string[] = [], legs: string[] = [], errors: string[] = [];
  const heard: Record<string, () => void> = {};
  const location = { hash: `#/chat/${CHAT}?${spoken ? `spoken=${spoken}` : 'call=1'}` };
  const go = (_state: unknown, _title: string, url: string) => { location.hash = url; };
  const context: Record<string, any> = {
    document: { ...tinyDocument, createElement: (name: string) => new Node(name), body: new Node('body') },
    location, history: { state: null, replaceState: go, pushState: go }, addEventListener: (type: string, run: () => void) => { heard[type] = run; }, removeEventListener() {},
    started, legs, errors, console, performance, URLSearchParams, queueMicrotask, Date, clearTimeout,
    // Preact runs its effects in a setTimeout without a delay: that is the next moment, not a wait. Held by the test's clock, the call
    // cell would look only after the rights came, and the fault would not show.
    setTimeout: (run: () => void, ms?: number) => (ms ? setTimeout(run, ms) : setImmediate(run)),
    requestAnimationFrame: (run: () => void) => setImmediate(run), cancelAnimationFrame: clearImmediate,
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const ui = context.page;
  const giveRights = () => { ui.session.value = RIGHTS; };
  const giveChat = (chatRef = 'ref_1') => { ui.conversationMap.value = new Map([[CHAT, { id: CHAT, chatRef, title: 'Manager', settings: {} }]]); };
  let opened: string = CHAT;
  const port = {
    onmessage: null as null | ((event: { data: string }) => void), close() {},
    postMessage(data: string) {
      if (JSON.parse(data).t !== 'call.opened') return;
      const answer = { t: 'call.opened', chat: opened, chatRef: proof, ...(opened && left !== undefined ? { left } : {}) };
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
    started, legs, errors, ui, giveRights, giveChat,
    /** A tap on the chat's call button as it stands now. */
    async tap() { context.cell.onClick(); await settle(); },
    /** Time passes, and what waited for it runs. */
    async pass(ms: number) { t.mock.timers.tick(ms); await settle(); },
    /** The app opens the call's address once more: the bubble asks again when the page behind it did not take the call in 5 s. */
    async again() { opened = CHAT; location.hash = `#/chat/${CHAT}?call=1`; heard.hashchange!(); await settle(); },
    /** Nothing of the call is left that could still start it. */
    forgotten: () => ui.callLink.value === null && ui.callRequest.value === null,
  };
}

test('a spoken call needs the same reference on the address, the native reply and the chat at start', async (t) => {
  const { started, legs, giveRights, forgotten } = await page(t, { left: 17_000, spoken: 'ref_1', proof: 'ref_1' });
  assert.deepEqual(started, []);
  giveRights();
  await settle();
  assert.deepEqual(started, [CHAT]);
  assert.deepEqual(legs, ['start:ref_1']);
  assert.ok(forgotten());
});

for (const state of ['running', 'ringing']) {
  test(`a spoken call keeps the reference when the call is ${state}`, async (t) => {
    const { ui, started, legs, giveRights } = await page(t, { left: 17_000, spoken: 'ref_1', proof: 'ref_1' });
    ui.offeredCalls.value = [{ conversationId: CHAT, state, callId: 'live', until: Date.now() + 10_000 }];
    ui.conversationMap.value = new Map([[CHAT, { id: CHAT, chatRef: 'ref_1', settings: { room: true } }]]);
    giveRights();
    await settle();
    assert.deepEqual(started, [CHAT]);
    assert.deepEqual(legs, [state === 'running' ? 'join:ref_1' : 'answer:ref_1']);
    assert.equal(ui.route.value.view, state === 'running' ? 'meeting' : 'chat');
  });
}

for (const [spoken, proof] of [['ref_1', 'ref_2'], ['ref_1', undefined], [undefined, 'ref_1']] as const) {
  test(`an opening for ${proof} cannot confirm an address for ${spoken}`, async (t) => {
    const { started, forgotten } = await page(t, { left: 17_000, rights: true, spoken, proof });
    assert.deepEqual(started, []);
    assert.ok(forgotten());
  });
}

test('publishing a room before unlock requires a new tap, even with the same chat reference', async (t) => {
  const { started, legs, ui, giveRights, forgotten } = await page(t, { left: 17_000, spoken: 'ref_1', proof: 'ref_1' });
  ui.conversationMap.value = new Map([[CHAT, { id: CHAT, chatRef: 'ref_1', settings: { room: true, roomPublished: 'shared' } }]]);
  giveRights();
  await settle();
  assert.deepEqual(started, []);
  assert.deepEqual(legs, []);
  assert.ok(forgotten());
});

test('the chat number was reassigned before unlock: never call its replacement', async (t) => {
  const { started, giveRights, giveChat, forgotten } = await page(t, { left: 17_000, spoken: 'ref_1', proof: 'ref_1' });
  giveChat('replacement');
  giveRights();
  await settle();
  assert.deepEqual(started, []);
  assert.ok(forgotten());
});

test('the PC window also checks the captured chat before starting', async (t) => {
  const { started, ui, errors, forgotten } = await page(t, { left: 0, rights: true });
  ui.callRequest.value = { conversationId: CHAT, chatRef: 'replacement' };
  await settle();
  assert.deepEqual(started, []);
  assert.ok(forgotten());
  assert.match(errors[0]!, /chosen chat changed/);
  ui.callRequest.value = { conversationId: CHAT, chatRef: 'ref_1' };
  await settle();
  assert.deepEqual(started, [CHAT]);
  assert.ok(forgotten());
});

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

test('3.1.63: a second tap on End, which has become Join, starts no new call; a moment later Join joins', async (t) => {
  const { started, ui, pass, tap } = await page(t, { left: 0 });
  ui.conversationMap.value = new Map([[CHAT, { id: CHAT, chatRef: 'ref_1', settings: { room: true } }]]);
  ui.session.value = RIGHTS;
  await settle();
  await tap();
  assert.deepEqual(started, [CHAT], 'the first tap is not held back');
  ui.hangUp(CHAT, 'call_1');
  await pass(1_400);
  await tap();
  assert.deepEqual(started, [CHAT]);
  await pass(600);
  await tap();
  assert.deepEqual(started, [CHAT, CHAT]);
});
