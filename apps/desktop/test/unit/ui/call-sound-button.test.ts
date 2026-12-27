// Phone check 09.12.2026 (owner: "I could not just tap speaker – I had to open a menu") gave the in-call screen a sound button;
// 20.12.2026 (6S3, owner #25 "the speaker button is still there") it went again: an Android call starts on the loudspeaker
// (CallAudioRoute.begin, host-tested in Java) and the routes are in the Audio menu. 23.12.2026 (2.1.195, owner: a direct button, no
// menu) it is back as Speaker, on or off with one tap.
// The real InCall.tsx and phone-route.ts run here (bundled with esbuild, in node:vm over a small DOM stand-in); the screen's
// children, stores and the native port are stubbed – the port records what the page sends the app.
// Owns: these assertions. Never: lays anything out or routes real audio (the app's CallAudioRoute does, host-tested in Java).

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const part = (name: string) => `export const ${name} = () => null;`;
/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/chat-naming.ts': 'export const chatTitle = (chat) => chat.title;',
  'lib/shell-state.ts': `import { signal } from '@preact/signals'; export const voiceSessions = signal(globalThis.voiceChats ?? []); export const voicePhase = (chat) => chat.phase;`,
  'lib/store.ts': `import { signal } from '@preact/signals'; export const conversationMap = signal(new Map()); export const settings = signal(undefined); export const updateSettings = async () => {};`,
  'lib/chat-lines.ts': `import { signal } from '@preact/signals'; export const messagesFor = () => signal([]);`,
  'lib/session.ts': `import { signal } from '@preact/signals'; export const session = signal(null); export const can = () => false, sessionConfirmed = () => false, resetSessionLink = () => {}, sessionDisconnected = () => {};`,
  'lib/ui.tsx': `export const Icon = (props) => 'icon-' + props.name + ' ';`,
  'chat/call/mute.ts': `import { signal } from '@preact/signals'; export const callMuted = signal(false); export const setCallMuted = () => {};`,
  'chat/composer/device-speech.ts': `import { signal } from '@preact/signals'; export const CANNOT_SPEAK = 'cannot speak'; export const cannotSpeak = signal(false);`,
  'chat/call/realtime-call.ts': `import { signal } from '@preact/signals'; export const liveMiss = signal(null); export const legConnecting = () => globalThis.legIsConnecting === true; export const realtimeChat = signal(globalThis.realtimeIs ? 'c1' : null); export const realtimePhase = signal(globalThis.realtimeIs ?? 'connecting');`,
  'chat/call/call-link.ts': `import { signal } from '@preact/signals'; export const callLinkLost = signal(globalThis.linkIsLost === true);`,
  'calls/AddSheet.tsx': part('AddSheet'),
  'calls/AudioPicker.tsx': part('AudioPicker'),
  'calls/EngineLine.tsx': part('VoiceSwitch'),
  'calls/KnockChip.tsx': part('KnockChip'),
  'calls/Roster.tsx': part('Roster'),
  'calls/ShareStrip.tsx': part('ShareStrip'),
  'calls/FloorQueue.tsx': part('FloorQueue'),
  'pwa/native-port.ts': `export const nativeCan = () => true; export const onNative = () => {}; export const askNative = async (type, ask, waitMs, none) => none; export const sendNative = (msg) => { (globalThis.sent ??= []).push(msg); return true; };`,
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { InCall } from './calls/InCall.tsx'; export { phoneRoutes } from './calls/phone-route.ts'; export * as callSound from './chat/call/call-sound.ts';` },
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

/** As much of the DOM as Preact's first render touches; click handlers are kept so a tap can be sent. */
class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  attributes: Record<string, string> = {};
  listeners: Record<string, (this: Node, event: unknown) => void> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  onclick = null; // Preact only names a handler "click" when the element has an onclick property
  localName: string;
  data: string;
  nodeType: number;
  constructor(localName: string, data = '') { this.localName = localName; this.data = data; this.nodeType = localName === '#text' ? 3 : 1; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? String(this.data) : this.childNodes.map((child) => child.textContent).join(''); }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : -1;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child: Node) { return this.insertBefore(child, null); }
  removeChild(child: Node) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; return child; }
  setAttribute(name: string, value: unknown) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener(type: string, listener: (event: unknown) => void) { this.listeners[type] = listener; }
  removeEventListener() {}
  all(): Node[] { return this.childNodes.flatMap((child) => [child, ...child.all()]); }
}

const state = { conversationId: 'c1', callId: 'k1', startedAt: 0, agents: [], lead: '', caption: [], voice: undefined };

/** The in-call screen drawn while the app says `routes`; `tap` presses the sound button and returns what the page sent the app. `call`: how far the voice is. */
function screen(routes: { routes: string[]; current?: string; error?: string } | null, call: { voice?: object; legIsConnecting?: boolean; voiceChats?: object[]; realtime?: 'connecting' | 'listening' | 'speaking'; linkIsLost?: boolean; micIsSilent?: boolean } = {}) {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), { body, createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data), addEventListener() {}, removeEventListener() {} });
  // the screen's clock ticks every second; its timers must not keep this test process alive
  const later = (run: () => void, ms?: number) => setTimeout(run, ms).unref();
  const context: Record<string, any> = { document, console, performance, setTimeout: later, clearTimeout, queueMicrotask, setInterval: (run: () => void, ms?: number) => setInterval(run, ms).unref(), clearInterval, requestAnimationFrame: (run: () => void) => later(run, 0), cancelAnimationFrame: clearTimeout, legIsConnecting: call.legIsConnecting, voiceChats: call.voiceChats, realtimeIs: call.realtime, linkIsLost: call.linkIsLost };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  context.page.phoneRoutes.value = routes;
  if (call.micIsSilent) context.page.callSound.microphoneGives?.({}, false);
  const root = body.appendChild(new Node('div'));
  context.page.render(context.page.h(context.page.InCall, { state: { ...state, voice: call.voice }, layout: 'phone', onHangUp() {} }), root);
  const button = root.all().find((node) => (node.attributes.class ?? '').split(' ').includes('sound'));
  return {
    button,
    label: button?.textContent.trim(),
    text: root.textContent,
    tap(): Array<Record<string, unknown>> {
      context.sent = [];
      button!.listeners.click!.call(button!, { type: 'click' }); // Preact's handler reads its own element as this
      return JSON.parse(JSON.stringify(context.sent)); // made in the page's own realm: plain objects for deepEqual
    },
  };
}

test('2.1.195: one tap on Speaker switches between the loudspeaker and the earpiece, no menu', () => {
  const loud = screen({ routes: ['earpiece', 'speaker'], current: 'speaker' });
  assert.equal(loud.label, 'icon-speaker-high Speaker');
  assert.equal(loud.button!.attributes['aria-pressed'], 'true');
  assert.deepEqual(loud.tap(), [{ t: 'call.audioRoute', route: 'earpiece' }]);
  const ear = screen({ routes: ['earpiece', 'speaker'], current: 'earpiece' });
  assert.equal(ear.button!.attributes['aria-pressed'], 'false');
  assert.deepEqual(ear.tap(), [{ t: 'call.audioRoute', route: 'speaker' }]);
  assert.deepEqual(screen({ routes: ['earpiece', 'speaker', 'bluetooth'], current: 'speaker' }).tap(), [{ t: 'call.audioRoute', route: 'bluetooth' }], 'a headset is there: off goes to it');
  for (const routes of [{ routes: ['speaker'], current: 'speaker' }, null]) assert.equal(screen(routes).button, undefined, 'nothing to switch, or no app');
});

test('a switch the phone refused is said in the call screen itself, until the next answer: there it lies over the status lines', () => {
  assert.match(screen({ routes: ['earpiece', 'speaker'], current: 'earpiece', error: 'Android kept the sound where it was.' }).text, /Sound not switched: Android kept the sound where it was\./);
  assert.doesNotMatch(screen({ routes: ['earpiece', 'speaker'], current: 'speaker' }).text, /Sound not switched/);
});

test('the Audio control beside it says Audio, or Bluetooth while the call sounds there', () => {
  assert.match(screen({ routes: ['earpiece', 'speaker'], current: 'speaker' }).text, /Audio/);
  assert.match(screen({ routes: ['earpiece', 'speaker', 'bluetooth'], current: 'bluetooth' }).text, /Bluetooth/);
  assert.match(screen(null).text, /Audio/, 'a PC or an older app: Audio');
});

test('the title says Connecting… instead of a clock until someone can hear the person', () => {
  const title = (call: Parameters<typeof screen>[1]) => screen(null, call).text;
  const voice = { engine: 'codex-live', mode: 'live', transport: 'webrtc' };
  const clock = /Call · \d+:\d\d/;
  assert.match(title({}), /Connecting… · Call/, 'no voice named yet');
  assert.match(title({ voice, legIsConnecting: true }), /Connecting… · Call/, 'a voice is named, this device is not connected yet');
  assert.doesNotMatch(title({ voice, legIsConnecting: true }), clock);
  for (const heard of [{ voice }, { voiceChats: [{ conversationId: 'c1' }] }]) { // connected; the chat's plain voice conversation names no voice
    assert.match(title(heard), clock);
    assert.doesNotMatch(title(heard), /Connecting…/);
  }
});

test('the call screen says Listening or Speaking once the voice is up – never before, and silence reads Listening (#509 on the PC)', () => {
  const text = (call: Parameters<typeof screen>[1]) => screen(null, call).text;
  const voice = { engine: 'codex-live', mode: 'live', transport: 'webrtc' };
  assert.match(text({ voice, realtime: 'listening' }), /Listening/);
  assert.doesNotMatch(text({ voice, realtime: 'listening' }), /Speaking/);
  assert.match(text({ voice, realtime: 'speaking' }), /Speaking/);
  assert.match(text({ voice, realtime: 'listening', micIsSilent: true }), /No sound from your microphone/, '7.1.33: never Listening with a dead microphone');
  assert.doesNotMatch(text({ voice, realtime: 'listening', micIsSilent: true }), /Listening/);
  assert.doesNotMatch(text({ voice, realtime: 'connecting', legIsConnecting: true }), /Listening|Speaking/, 'the title says Connecting…, no second word');
  assert.doesNotMatch(text({}), /Listening|Speaking/, 'no voice named yet');
  assert.match(text({ voiceChats: [{ conversationId: 'c1', phase: 'speaking' }] }), /Speaking/, 'the chat\'s plain voice conversation too');
  assert.doesNotMatch(text({ voice, realtime: 'listening', linkIsLost: true }), /Listening|Speaking/, 'link down: the card says Connection lost, this screen says no phase');
});
