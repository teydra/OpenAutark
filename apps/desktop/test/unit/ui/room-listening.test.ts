// Invitations from what a person says in a company meeting: the one question, its three answers, what shares their words by
// itself afterwards and what ends it. The real question, microphone signal and phone routes run in a tiny DOM with a PC and an
// Android app that answer from here.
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
    export const isMobile = signal(false), shownConversationId = signal(null), conversationMap = signal(new Map([['ch_room', { id: 'ch_room', chatRef: 'ref_1', settings: { room: true, access: 'company'} }]]));
    export const settings = signal({ preferences: { meetingInvites: 'ask' } });
    export const updatePreferences = async (patch) => { if (pc.saveFails) throw new Error('no link'); pc.saved.push(patch.meetingInvites); settings.value = { preferences: patch }; };`,
  'meeting/room-topics.ts': `import { signal } from '@preact/signals'; export const topics = signal([{ conversationId: 'ch_room', callId: 'call_1', canMatch: true }, { conversationId: 'ch_room', callId: 'call_2', canMatch: true }]);
    export const useRoomTopics = () => topics.value; export const roomTopic = (list, id, callId) => list.find((one) => one.conversationId === id && one.callId === callId);`,
  'lib/microphone.ts': 'export const openMicrophone = (listen, opts) => pc.open(listen, opts);',
  'chat/composer/device-speech.ts': 'export const deviceSpeech = { speaking: () => pc.speaking };',
  'lib/toasts.ts': 'export const toastError = () => { pc.errors++; };',
  'pwa/native-port.ts': 'export const nativeCan = () => true, sendNative = () => true; export const onNative = (type, run) => { pc.phone[type] = run; };',
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `import { h, render } from 'preact'; import { act } from 'preact/test-utils';
    import { signal } from '@preact/signals'; import { RoomInviteQuestion } from './meeting/RoomInviteQuestion.tsx'; import { watchRoomWords } from './meeting/room-listening.ts'; import { askPhoneRoutes } from './calls/phone-route.ts';
    export { rpc } from './lib/rpc.ts'; export { setCallMuted } from './chat/call/mute.ts'; export { microphoneChanged, tabPlaying, microphoneIn, soundArrived } from './chat/call/call-sound.ts';
    import { speechTicket } from './chat/call/room-speech.ts';
    export const ticket = () => speechTicket(() => ({ conversationId: 'ch_room', chatRef: 'ref_1' }));
    export { dictationStarting, dictating, transcribing } from './chat/composer/take-wait.ts';
    export { voiceSessions } from './lib/shell-state.ts';
    export { setCallVolume } from './chat/call/call-volume.ts';
    export { rememberAudio } from './chat/call/audio-devices.ts';
    import { session } from './lib/session.ts'; session.value = { kind: 'owner', allowedMethods: [] };
    export { onlyThisNow } from './meeting/room-listening.ts';
    export { settings, conversationMap } from './lib/store.ts'; export { topics } from './meeting/room-topics.ts';
    export const here = signal({ conversationId: 'ch_room', callId: 'call_1' });
    export const show = (root) => { askPhoneRoutes(); const off = watchRoomWords(() => here.value);
      act(() => render(h(() => here.value ? h(RoomInviteQuestion, here.value) : null, null), root)); return () => { off(); act(() => render(null, root)); }; };` },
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
  settings: { value: { preferences: { meetingInvites?: string } } };
  conversationMap: { value: Map<string, object> };
  onlyThisNow: { value: boolean };
  topics: { value: { conversationId: string; callId: string; canMatch?: true }[] };
  here: { value: { conversationId: string; callId: string } | undefined };
  show(root: Node): () => void;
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
    errors: 0,
    saved: [] as string[],
    saveFails: false,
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
  t.after(page.show(root));
  const tap = async (label: string) => { root.all('button').find((one) => one.textContent === label)!.fire('click'); await settle(); };
  /** The answer they gave before, in Settings or an earlier meeting. */
  const answer = (meetingInvites: string) => { page.settings.value = { preferences: { meetingInvites } }; };
  const begin = async () => { answer('always'); await settle(); };
  const tickets = () => new Set(asks.map((one) => one.ticket)).size;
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
  return { root, page, pc, asks, tap, answer, begin, tickets, said, route, elsewhere, beat, sound, mics, track, stream };
}

test('before a yes nothing is shared; "Yes, always" is asked once and holds for every later meeting, without another press', async (t) => {
  const { root, tap, asks, said, beat, pc, page, tickets } = await screen(t);
  await beat();
  assert.deepEqual(said(), [], 'no word leaves before the answer');
  assert.equal(pc.saved.length, 0);
  assert.match(root.textContent, /Invite people and agents who fit the topic\?.*your AI provider hears/);
  assert.deepEqual([...root.all('button')].map((one) => one.textContent), ['Yes, always', 'Only this meeting', 'No']);
  pc.says.allow = { active: true, stamp: 1 };
  await tap('Yes, always');
  assert.deepEqual([...pc.saved], ['always']);
  assert.equal(root.all('button').length, 0, 'answered: gone');
  pc.says.here = { active: true, stamp: 2 };
  await beat();
  await beat();
  assert.deepEqual(asks.map((one) => one.stamp), [undefined, 1, 2], 'each word names the newest reply this page has read');
  assert.deepEqual(said(), ['allow', 'here', 'here']);
  assert.equal(tickets(), 1);
  assert.deepEqual([asks[0]!.conversationId, asks[0]!.callId, asks[0]!.chatRef], ['ch_room', 'call_1', 'ref_1']);
  page.here.value = undefined;
  await settle();
  page.here.value = { conversationId: 'ch_room', callId: 'call_2' };
  await settle();
  assert.equal(root.all('button').length, 0, 'the next meeting asks nothing');
  assert.deepEqual(said().slice(3), ['stop', 'allow']);
  assert.equal(asks.at(-1)!.callId, 'call_2');
  assert.equal(tickets(), 2, 'another call is a new ticket');
});

test('"No" shares nothing and is not asked again; "Only this meeting" ends with the meeting', async (t) => {
  await t.test('no', async (t) => {
    const s = await screen(t);
    await s.tap('No');
    await s.beat();
    assert.deepEqual([...s.pc.saved], ['never']);
    assert.equal(s.root.all('button').length, 0);
    s.page.here.value = { conversationId: 'ch_room', callId: 'call_2' };
    await s.beat();
    assert.equal(s.root.all('button').length, 0);
    assert.deepEqual(s.said(), []);
  });
  await t.test('only this meeting', async (t) => {
    const s = await screen(t);
    await s.tap('Only this meeting');
    assert.deepEqual([...s.pc.saved], ['never'], 'later meetings neither ask nor listen');
    assert.deepEqual(s.said(), ['allow']);
    assert.equal(s.page.onlyThisNow.value, true, 'Settings says so while it counts');
    s.page.here.value = { conversationId: 'ch_room', callId: 'call_2' };
    await s.beat();
    assert.deepEqual(s.said(), ['allow', 'stop']);
    assert.equal(s.page.onlyThisNow.value, false);
    assert.equal(s.root.all('button').length, 0);
  });
  await t.test('an answer that could not be kept is asked again', async (t) => {
    const s = await screen(t);
    s.pc.saveFails = true;
    await s.tap('Yes, always');
    assert.equal(s.pc.errors, 1);
    assert.equal(s.root.all('button').length, 3);
    assert.deepEqual(s.said(), []);
  });
  await t.test('an older PC that cannot keep the answer is not asked about', async (t) => {
    const s = await screen(t);
    s.page.settings.value = { preferences: {} };
    await s.beat();
    assert.equal(s.root.all('button').length, 0);
    assert.deepEqual(s.said(), []);
  });
});

test('without a plan that can find who fits nobody is asked; once there is one they are, and a yes stays a yes', async (t) => {
  const { root, page, tap, beat, said } = await screen(t);
  const topic = { conversationId: 'ch_room', callId: 'call_1' };
  const buttons = () => root.all('button').length;
  for (const list of [[], [topic], [{ ...topic, callId: 'call_2', canMatch: true as const }]]) {
    page.topics.value = list;
    await beat();
    assert.equal(buttons(), 0, JSON.stringify(list));
  }
  page.topics.value = [{ ...topic, canMatch: true }];
  await beat();
  assert.equal(buttons(), 3, 'a plan was connected: now the question makes sense');
  assert.deepEqual(said(), []);
  await tap('Yes, always');
  page.topics.value = [topic];
  await beat();
  page.topics.value = [{ ...topic, canMatch: true }];
  await beat();
  assert.equal(buttons(), 0, 'answered: not asked again when the plan comes back');
  assert.ok(!said().includes('stop'));
});

test('audible tab sound withdraws the dictation ticket at once; when it is over, sharing starts again under a new one', async (t) => {
  const { page, pc, asks, said, begin, beat } = await screen(t);
  const a = {}, b = {};
  await begin();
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
  assert.deepEqual(said(), ['allow', 'here', 'stop'], 'no confirmation of a sentence while another tab is heard');
  page.tabPlaying(b, false);
  await settle();
  assert.deepEqual(said(), ['allow', 'here', 'stop', 'allow']);
  assert.notEqual(page.ticket(), asks[0]!.ticket);
  assert.equal(page.ticket(), asks[3]!.ticket);
});

test('whatever ends sharing ends it in the same step, also while the PC is still asked; afterwards it comes back by itself under a new ticket', async (t) => {
  type Screen = Awaited<ReturnType<typeof screen>>;
  const tab = {};
  const room = (settings: object) => new Map([['ch_room', { id: 'ch_room', chatRef: 'ref_1', settings: { room: true, access: 'company', ...settings } }]]);
  const ends: Array<[name: string, end: (s: Screen) => unknown, over?: (s: Screen) => unknown]> = [
    ['another microphone', (s) => s.page.microphoneChanged()],
    ['another one is picked, and none is open yet', (s) => s.page.rememberAudio({ input: 'headset' })],
    ['another window picks one', (s) => s.elsewhere('headset')],
    ['a headset on the phone is gone', (s) => s.route('speaker')],
    ['mute', (s) => s.page.setCallMuted(true), (s) => s.page.setCallMuted(false)],
    ['tab sound', (s) => s.page.tabPlaying(tab, true), (s) => s.page.tabPlaying(tab, false)],
    ['the link', (s) => { s.page.rpc.status.value = 'closed'; }, (s) => { s.page.rpc.status.value = 'open'; }],
    ['leaving the call', (s) => { s.page.here.value = undefined; }, (s) => { s.page.here.value = { conversationId: 'ch_room', callId: 'call_1' }; }],
    ['no in Settings', (s) => s.answer('never'), (s) => s.answer('always')],
    ['the room stops inviting', (s) => { s.page.conversationMap.value = room({ roomMatching: false }); }, (s) => { s.page.conversationMap.value = room({}); }],
  ];
  for (const asking of [false, true]) {
    for (const [name, end, over] of ends) {
      await t.test(`${name}${asking ? ', while asked' : ''}`, async (t) => {
        const s = await screen(t);
        const late = Promise.withResolvers<{ active: boolean }>();
        if (asking) s.pc.says.allow = late.promise;
        s.route('bluetooth');
        await s.beat();
        await s.begin();
        end(s);
        assert.deepEqual(s.said(), ['allow', 'stop'], 'in the same step');
        assert.equal(s.asks[1]!.ticket, s.asks[0]!.ticket);
        late.resolve({ active: true });
        await settle();
        assert.deepEqual(s.said(), ['allow', 'stop'], 'a late yes counts for nothing');
        if (over) {
          await s.beat();
          assert.deepEqual(s.said(), ['allow', 'stop'], 'and nothing more while it lasts');
          over(s);
          await settle();
        } else await s.beat();
        assert.deepEqual(s.said(), ['allow', 'stop', 'allow']);
        assert.equal(s.tickets(), 2);
      });
    }
  }
});

test('the phone\'s earpiece and loudspeaker share one microphone; a headset that comes is another', async (t) => {
  const s = await screen(t);
  s.route('earpiece');
  await s.beat();
  await s.begin();
  s.route('speaker');
  s.route('speaker');
  s.route('earpiece');
  assert.deepEqual(s.said(), ['allow']);
  s.route('bluetooth');
  assert.deepEqual(s.said(), ['allow', 'stop']);
});

test('a PC that says no is asked again after a while, one that lets go soon; a stop nobody confirms drops the link first', async (t) => {
  const s = await screen(t);
  s.pc.says.allow = { active: false };
  await s.begin();
  for (let i = 0; i < 9; i++) await s.beat();
  assert.deepEqual(s.said(), ['allow'], 'no hammering');
  s.pc.says.allow = { active: true };
  await s.beat();
  assert.deepEqual(s.said(), ['allow', 'allow']);
  s.pc.says.here = { active: false };
  await s.beat();
  assert.equal(s.page.ticket(), undefined);
  assert.deepEqual(s.said(), ['allow', 'allow', 'here'], 'nothing left to stop');
  s.pc.says.here = { active: true };
  await s.beat();
  assert.deepEqual(s.said(), ['allow', 'allow', 'here', 'allow']);
  s.pc.says.stop = new Promise(() => undefined);
  s.page.setCallMuted(true);
  s.page.setCallMuted(false);
  await settle();
  await s.beat();
  assert.deepEqual(s.said().slice(4), ['stop'], 'no new start while the old permission may still stand');
  assert.equal(s.pc.dropped, 0);
  await s.beat();
  assert.equal(s.pc.dropped, 1);
  assert.deepEqual(s.said().slice(4), ['stop', 'allow']);
});

test('a microphone that does not open is not asked for again until another one is there', async (t) => {
  const s = await screen(t);
  s.pc.ready = Promise.reject(new Error('blocked'));
  s.pc.ready.catch(() => undefined);
  s.pc.says.allow = { active: true, turnEpoch: 3 };
  await s.begin();
  assert.deepEqual(s.said(), ['allow', 'stop']);
  for (let i = 0; i < 12; i++) await s.beat();
  assert.deepEqual(s.said(), ['allow', 'stop'], 'the browser\'s question does not come back by itself');
  assert.equal(s.mics.length, 1);
  s.pc.ready = Promise.resolve();
  s.page.rememberAudio({ input: 'headset' });
  await s.beat();
  assert.deepEqual(s.said(), ['allow', 'stop', 'allow']);
  assert.equal(s.mics.length, 2);
});

test('alone: only a yes and fresh PC permission open the chosen input; voice is one bounded WAV, never a queue', async (t) => {
  const s = await screen(t);
  s.page.rememberAudio({ input: 'headset' });
  await s.beat();
  assert.equal(s.mics.length, 0);
  s.pc.says.allow = { active: true, turnEpoch: 2 };
  const heard = Promise.withResolvers<{ active: boolean }>();
  s.pc.says.turn = heard.promise;
  await s.begin();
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
  s.answer('never');
  assert.ok(s.mics[0]!.closed);
  s.sound(15);
  assert.deepEqual(s.said(), ['allow', 'turn', 'turn', 'stop']);
});

test('one call mic, no echo or dictation; source changes discard the whole partial turn, Live releases the microphone', async (t) => {
  const s = await screen(t);
  s.page.microphoneIn(s.stream, true);
  s.pc.says.allow = { active: true, turnEpoch: 5 };
  s.pc.says.turn = { active: true };
  await s.begin();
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
  await s.begin();
  s.page.setCallMuted(true);
  open.resolve();
  await settle();
  assert.ok(s.mics[0]!.closed);
  s.page.setCallMuted(false);
  await settle();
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
