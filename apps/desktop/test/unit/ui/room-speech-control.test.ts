// A person's "Use my words for invitations" on the meeting screen: what ends it, and that the PC is told at once. The real
// button, microphone signal and phone routes run in a tiny DOM with a PC and an Android app that answer from here.
// Owns: these assertions. Never: a real microphone, phone, network or layout.

import assert from 'node:assert/strict';
import path from 'node:path';
import type { TestContext } from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { build, test } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const stubs: Record<string, string> = {
  'lib/rpc.ts': `import { signal } from '@preact/signals';
    export const rpc = { status: signal('open'), call: (method, params) => pc.call(method, params) };
    export const dropThisLink = () => () => { pc.dropped++; };`,
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const conversationMap = signal(new Map([['ch_room', { id: 'ch_room', chatRef: 'ref_1', settings: { room: true, access: 'company', roomMatching: true } }]]));`,
  'lib/toasts.ts': 'export const toastError = () => {};',
  'pwa/native-port.ts': 'export const nativeCan = () => true, sendNative = () => true; export const onNative = (type, run) => { pc.phone[type] = run; };',
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `import { h, render } from 'preact'; import { act } from 'preact/test-utils';
    import { RoomSpeechControl } from './meeting/RoomSpeechControl.tsx'; import { askPhoneRoutes } from './calls/phone-route.ts';
    export { rpc } from './lib/rpc.ts'; export { setCallMuted } from './chat/call/mute.ts'; export { microphoneChanged, tabPlaying } from './chat/call/call-sound.ts';
    import { speechTicket } from './chat/call/room-speech.ts';
    export const ticket = () => speechTicket(() => ({ conversationId: 'ch_room', chatRef: 'ref_1' }));
    export { setCallVolume } from './chat/call/call-volume.ts';
    export { rememberAudio } from './chat/call/audio-devices.ts';
    export const show = (root) => { askPhoneRoutes(); return act(() => render(h(RoomSpeechControl, { conversationId: 'ch_room', callId: 'call_1' }), root)); };
    export const leave = (root) => act(() => render(null, root));` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const name = path.relative(UI, path.resolve(args.resolveDir, args.path)).split(path.sep).join('/');
        return name in stubs ? { path: name, namespace: 'stub' } : undefined;
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path]!, loader: 'js', resolveDir: UI }));
    },
  }],
});

interface Page {
  rpc: { status: { value: string } };
  setCallMuted(on: boolean): void;
  microphoneChanged(): void;
  tabPlaying(stream: object, on: boolean): void;
  ticket(): string | undefined;
  setCallVolume(value: number): void;
  rememberAudio(patch: { input?: string }): void;
  show(root: Node): Promise<void>;
  leave(root: Node): Promise<void>;
}
interface Ask { action: string; ticket: string; conversationId: string; callId: string; chatRef?: string; stamp?: number }

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done)); };

async function screen(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = new Node('body');
  const asks: Ask[] = [];
  const pc = {
    dropped: 0,
    phone: {} as Record<string, (msg: object) => void>,
    /** What the PC says to each action; a promise: it answers late. */
    says: { allow: { active: true }, here: { active: true }, stop: { active: false } } as Record<string, unknown>,
    async call(method: string, params: Ask) {
      assert.equal(method, 'calls.roomSpeech');
      asks.push(params);
      return pc.says[params.action];
    },
  };
  const document = { ...tinyDocument, createElementNS: (_: string, name: string) => Object.assign(new Node(name), { onclick: null }) };
  const kept = new Map<string, string>();
  const localStorage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
  const windows = new EventTarget();
  const context = vm.createContext({ document, pc, crypto, setTimeout, clearTimeout, queueMicrotask, console, localStorage, addEventListener: windows.addEventListener.bind(windows) });
  vm.runInContext(bundle.outputFiles[0]!.text, context);
  const page = context.page as Page;
  await page.show(root);
  t.after(() => page.leave(root));
  const button = () => root.all('button')[0]!;
  const tap = async () => { button().fire('click'); await settle(); };
  const said = () => asks.map((one) => one.action);
  const route = (current: string) => pc.phone['call.audioRoutes']!({ routes: ['earpiece', 'speaker', 'bluetooth'], current });
  /** Another window picks a microphone, and the browser tells this one. */
  const elsewhere = (input: string) => { kept.set('autark.callAudio', JSON.stringify({ input })); windows.dispatchEvent(Object.assign(new Event('storage'), { key: 'autark.callAudio' })); };
  const beat = async () => { t.mock.timers.tick(1_000); await settle(); };
  return { root, page, pc, asks, button, tap, said, route, elsewhere, beat };
}

test('sharing begins with a tap and ends with another, for one ticket; the page says every second that it still shares', async (t) => {
  const { button, tap, asks, said, beat, pc } = await screen(t);
  assert.deepEqual(said(), [], 'nothing without a tap');
  pc.says.allow = { active: true, stamp: 1 };
  await tap();
  assert.equal(button().textContent, 'Stop using my words');
  pc.says.here = { active: true, stamp: 2 };
  await beat();
  await beat();
  assert.deepEqual(asks.map((one) => one.stamp), [undefined, 1, 2], 'each word names the newest reply this page has read');
  await tap();
  await beat();
  assert.deepEqual(said(), ['allow', 'here', 'here', 'stop']);
  assert.equal(new Set(asks.map((one) => one.ticket)).size, 1);
  assert.deepEqual([asks[0]!.conversationId, asks[0]!.callId, asks[0]!.chatRef], ['ch_room', 'call_1', 'ref_1']);
  assert.equal(button().textContent, 'Use my words for invitations');
  await tap();
  assert.equal(new Set(asks.map((one) => one.ticket)).size, 2, 'a new choice is a new ticket');
});

test('tab sound withdraws the dictation ticket and stops confirming Live words until a fresh tap', async (t) => {
  const { root, page, pc, asks, said, tap, beat } = await screen(t);
  const a = {}, b = {};
  await tap();
  assert.equal(page.ticket(), asks[0]!.ticket);
  page.setCallVolume(0);
  page.tabPlaying(a, true);
  assert.equal(page.ticket(), asks[0]!.ticket, 'not audible at zero volume');
  const late = Promise.withResolvers<{ active: boolean; mark: number }>();
  pc.says.here = late.promise;
  await beat();
  page.setCallVolume(0.35);
  assert.equal(page.ticket(), undefined);
  assert.deepEqual(said(), ['allow', 'here', 'stop']);
  late.resolve({ active: true, mark: 42 });
  page.tabPlaying(b, true);
  page.tabPlaying(a, false);
  await beat();
  assert.match(root.all('span').at(-1)!.textContent, /Shared tab sound/);
  await tap();
  page.tabPlaying(b, false);
  await beat();
  assert.deepEqual(said(), ['allow', 'here', 'stop'], 'no confirmation of a sentence, no automatic regrant');
  await tap();
  assert.notEqual(page.ticket(), asks[0]!.ticket);
  assert.equal(page.ticket(), asks[3]!.ticket);
});

test('another microphone, a mute, a lost link or leaving the screen ends sharing at once, also while the PC is still asked', async (t) => {
  const changed = /Your microphone changed\. Tap again to share\./;
  const ends: Array<[name: string, end: (s: Awaited<ReturnType<typeof screen>>) => unknown, notice?: RegExp]> = [
    ['another microphone', (s) => s.page.microphoneChanged(), changed],
    ['another one is picked, and none is open yet', (s) => s.page.rememberAudio({ input: 'headset' }), changed],
    ['another window picks one', (s) => s.elsewhere('headset'), changed],
    ['a headset on the phone is gone', (s) => s.route('speaker'), changed],
    ['mute', (s) => s.page.setCallMuted(true)],
    ['tab sound', (s) => s.page.tabPlaying({}, true), /Shared tab sound/],
    ['the link', (s) => { s.page.rpc.status.value = 'closed'; }],
    ['the screen', (s) => s.page.leave(s.root)],
  ];
  for (const asking of [false, true]) {
    for (const [name, end, notice] of ends) {
      await t.test(`${name}${asking ? ', while asked' : ''}`, async (t) => {
        const s = await screen(t);
        const late = Promise.withResolvers<{ active: boolean }>();
        if (asking) s.pc.says.allow = late.promise;
        s.route('bluetooth');
        await s.tap();
        const done = end(s);
        assert.deepEqual(s.said(), ['allow', 'stop'], 'in the same step');
        assert.equal(s.asks[1]!.ticket, s.asks[0]!.ticket);
        await done;
        late.resolve({ active: true });
        await settle();
        await s.beat();
        assert.deepEqual(s.said(), ['allow', 'stop'], 'and nothing more');
        if (name === 'the screen') return;
        assert.equal(s.button().textContent, 'Use my words for invitations');
        const status = s.root.all('span').at(-1)!.textContent;
        if (notice) assert.match(status, notice); else assert.equal(status, '');
      });
    }
  }
});

test('the phone\'s earpiece and loudspeaker share one microphone; a headset that comes is another', async (t) => {
  const s = await screen(t);
  s.route('earpiece');
  await s.tap();
  s.route('speaker');
  s.route('speaker');
  s.route('earpiece');
  assert.deepEqual(s.said(), ['allow']);
  s.route('bluetooth');
  assert.deepEqual(s.said(), ['allow', 'stop']);
});

test('a PC that says no, or lets go of it later, is told to the person; a stop nobody confirms drops the link', async (t) => {
  const s = await screen(t);
  const status = () => s.root.all('span').at(-1)!.textContent;
  s.pc.says.allow = { active: false };
  await s.tap();
  assert.match(status(), /Not available on this connection, or because others speak into this microphone\./);
  assert.equal(s.button().textContent, 'Use my words for invitations');
  s.pc.says.allow = { active: true };
  await s.tap();
  assert.equal(status(), '');
  s.pc.says.here = { active: false };
  await s.beat();
  assert.match(status(), /Not available/);
  s.page.microphoneChanged();
  assert.deepEqual(s.said(), ['allow', 'allow', 'here'], 'nothing left to stop');
  assert.match(status(), /Not available/);
  s.pc.says.stop = new Promise(() => undefined);
  await s.tap();
  await s.tap();
  assert.equal(s.button().textContent, 'Stopping…');
  assert.equal(s.pc.dropped, 0);
  await s.beat();
  await s.beat();
  assert.equal(s.pc.dropped, 1);
  assert.equal(s.button().textContent, 'Use my words for invitations');
});
