// A person's "Use my words for invitations" on the meeting screen: what ends it, and that the PC is told at once. The real
// button, microphone signal and phone routes run in a tiny DOM with a PC and an Android app that answer from here.
// Owns: these assertions. Never: a real microphone, phone, network or layout.

import assert from 'node:assert/strict';
import path from 'node:path';
import type { TestContext } from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parseWav } from '../../../src/shared/voice/wav.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const stubs: Record<string, string> = {
  'lib/rpc.ts': `import { signal } from '@preact/signals';
    export const rpc = { status: signal('open'), call: (method, params) => pc.call(method, params) };
    export const dropThisLink = () => () => { pc.dropped++; };`,
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const isMobile = signal(false), shownConversationId = signal(null), conversationMap = signal(new Map([['ch_room', { id: 'ch_room', chatRef: 'ref_1', settings: { room: true, access: 'company', roomMatching: true } }]]));`,
  'lib/microphone.ts': 'export const openMicrophone = (listen, opts) => pc.open(listen, opts);',
  'chat/composer/device-speech.ts': 'export const deviceSpeech = { speaking: () => pc.speaking };',
  'lib/toasts.ts': 'export const toastError = () => {};',
  'pwa/native-port.ts': 'export const nativeCan = () => true, sendNative = () => true; export const onNative = (type, run) => { pc.phone[type] = run; };',
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `import { h, render } from 'preact'; import { act } from 'preact/test-utils';
    import { RoomSpeechControl } from './meeting/RoomSpeechControl.tsx'; import { askPhoneRoutes } from './calls/phone-route.ts';
    export { rpc } from './lib/rpc.ts'; export { setCallMuted } from './chat/call/mute.ts'; export { microphoneChanged, tabPlaying, microphoneIn, soundArrived } from './chat/call/call-sound.ts';
    import { speechTicket } from './chat/call/room-speech.ts';
    export const ticket = () => speechTicket(() => ({ conversationId: 'ch_room', chatRef: 'ref_1' }));
    export { dictationStarting, dictating, transcribing } from './chat/composer/take-wait.ts';
    export { voiceSessions } from './lib/shell-state.ts';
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
  microphoneIn(stream: object, on: boolean): void;
  soundArrived(key: string, sound: object | null): void;
  dictating: { value: string | null };
  dictationStarting: { value: string | null };
  transcribing: { value: Set<string> };
  voiceSessions: { value: object[] };
  tabPlaying(stream: object, on: boolean): void;
  ticket(): string | undefined;
  setCallVolume(value: number): void;
  rememberAudio(patch: { input?: string }): void;
  show(root: Node): Promise<void>;
  leave(root: Node): Promise<void>;
}
interface Ask { action: string; ticket: string; conversationId: string; callId: string; chatRef?: string; stamp?: number; wav?: string; epoch?: number }

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done)); };

async function screen(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = new Node('body');
  const asks: Ask[] = [];
  const track = new EventTarget();
  const stream = { getAudioTracks: () => [track] };
  type Options = { stream?: typeof stream; constraints?: { deviceId?: { exact: string } } };
  const mics: Array<{ listen(samples: Float32Array, rate: number): void; opts: Options; closed: boolean }> = [];
  const pc = {
    speaking: false,
    ready: Promise.resolve(),
    async open(listen: (samples: Float32Array, rate: number) => void, opts: Options) {
      const mic = { listen, opts, closed: false };
      mics.push(mic);
      await pc.ready;
      return { stream: opts.stream ?? stream, close: () => { mic.closed = true; } };
    },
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
  const context = vm.createContext({ document, pc, crypto, Date, btoa, performance, setTimeout, clearTimeout, queueMicrotask, console, localStorage, addEventListener: windows.addEventListener.bind(windows) });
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
  function sound(voiced: number, quiet = 25, mic = mics.at(-1)!, rate = 16_000) {
    const tone = Float32Array.from({ length: rate * 0.032 }, (_, i) => 0.15 * Math.sin(i * 2 * Math.PI * 200 / rate));
    const silence = new Float32Array(tone.length);
    for (let i = 0; i < voiced + quiet; i++) mic.listen(i < voiced ? tone : silence, rate);
  }
  return { root, page, pc, asks, button, tap, said, route, elsewhere, beat, sound, mics, track, stream };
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

test('alone: only a tap and fresh PC permission open the chosen input; voice is one bounded WAV, never a queue', async (t) => {
  const s = await screen(t);
  assert.match(s.root.all('span')[0]!.textContent, /ChatGPT for transcription/);
  s.page.rememberAudio({ input: 'headset' });
  assert.equal(s.mics.length, 0);
  s.pc.says.allow = { active: true, turnEpoch: 2 };
  const heard = Promise.withResolvers<{ active: boolean }>();
  s.pc.says.turn = heard.promise;
  await s.tap();
  assert.equal(s.mics[0]!.opts.constraints?.deviceId?.exact, 'headset');
  s.sound(0, 60);
  s.sound(1);
  assert.deepEqual(s.said(), ['allow'], 'silence and an isolated click');
  s.sound(15, 0);
  assert.deepEqual(s.said(), ['allow'], 'voice is still running');
  s.sound(0);
  assert.deepEqual(s.said(), ['allow', 'turn']);
  const turn = s.asks[1]!;
  assert.equal(turn.ticket, s.asks[0]!.ticket);
  assert.equal(turn.epoch, 2);
  assert.deepEqual(Object.keys(turn).sort(), ['action', 'callId', 'conversationId', 'epoch', 'ticket', 'wav']);
  const wav = parseWav(Buffer.from(turn.wav!, 'base64'));
  assert.equal(wav.sampleRate, 16_000);
  assert.ok(wav.samples.length >= 4800 && wav.samples.length <= 128000 && wav.samples.some((x) => x > 0.1));
  s.sound(15);
  heard.resolve({ active: true });
  await settle();
  assert.deepEqual(s.said(), ['allow', 'turn'], 'not even a deferred second upload');
  s.sound(270);
  assert.deepEqual(s.said(), ['allow', 'turn', 'turn']);
  assert.equal(parseWav(Buffer.from(s.asks[2]!.wav!, 'base64')).samples.length, 128000);
  await s.tap();
  assert.ok(s.mics[0]!.closed);
  s.sound(15);
  assert.deepEqual(s.said(), ['allow', 'turn', 'turn', 'stop']);
});

test('one call mic, no echo or dictation; source changes discard the whole partial turn, Live releases the tap', async (t) => {
  const s = await screen(t);
  s.page.microphoneIn(s.stream, true);
  s.pc.says.allow = { active: true, turnEpoch: 5 };
  s.pc.says.turn = { active: true };
  await s.tap();
  assert.equal(s.mics[0]!.opts.stream, s.stream);
  s.sound(12, 0);
  s.pc.speaking = true;
  s.sound(15);
  s.pc.speaking = false;
  s.sound(0);
  s.page.soundArrived('peer', { stream: {}, person: 'another', callId: 'call_1' });
  s.sound(15); // without a remote level meter we cannot rule out echo
  s.page.soundArrived('peer', null);
  assert.deepEqual(s.said(), ['allow']);
  s.page.dictationStarting.value = 'draft';
  assert.ok(s.mics[0]!.closed);
  s.page.dictating.value = 'draft';
  s.page.dictationStarting.value = null;
  s.page.transcribing.value = new Set(['draft']);
  s.page.dictating.value = null;
  s.page.voiceSessions.value = [{}];
  s.page.transcribing.value = new Set();
  s.sound(15);
  assert.equal(s.mics.length, 1);
  s.page.voiceSessions.value = [];
  await settle();
  s.sound(12, 0);
  s.pc.says.here = { active: true, turnEpoch: 6 };
  await s.beat();
  s.sound(0);
  s.sound(15, 25, s.mics[1]!);
  assert.deepEqual(s.said(), ['allow', 'here']);
  s.sound(15, 25, s.mics.at(-1)!, 48_000);
  assert.equal(s.asks[2]!.epoch, 6);
  assert.equal(parseWav(Buffer.from(s.asks[2]!.wav!, 'base64')).sampleRate, 16_000);
  s.pc.says.here = { active: true };
  await s.beat();
  assert.ok(s.mics.every((mic) => mic.closed));
  s.sound(15);
  assert.deepEqual(s.said(), ['allow', 'here', 'turn', 'here']);
  s.pc.says.here = { active: true, turnEpoch: 8 };
  await s.beat();
  assert.equal(s.mics.at(-1)!.closed, false);
  s.track.dispatchEvent(new Event('ended'));
  assert.equal(s.mics.at(-1)!.closed, true);
  assert.equal(s.said().at(-1), 'stop');
});

test('a late microphone or heartbeat never reinstates permission', async (t) => {
  const s = await screen(t);
  const open = Promise.withResolvers<void>();
  s.pc.ready = open.promise;
  s.pc.says.allow = { active: true, turnEpoch: 11 };
  await s.tap();
  s.page.setCallMuted(true);
  open.resolve();
  await settle();
  assert.ok(s.mics[0]!.closed);
  s.page.setCallMuted(false);
  await s.tap();
  const here = Promise.withResolvers<{ active: true; turnEpoch: number }>();
  s.pc.says.here = here.promise;
  await s.beat();
  t.mock.timers.tick(4000);
  here.resolve({ active: true, turnEpoch: 12 });
  await settle();
  assert.equal(s.mics.length, 2);
  assert.ok(s.mics[1]!.closed);
  s.sound(15);
  assert.deepEqual(s.said(), ['allow', 'stop', 'allow', 'here', 'stop']);
});
