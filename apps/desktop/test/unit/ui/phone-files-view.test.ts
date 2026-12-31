// 24.12.2026: what a person sees of a message's picture and recording in a phone app (chat/PhoneFiles.tsx with
// chat/VoicePlayer.tsx): a recording is not loaded because it is drawn, one tap loads and plays it, what the phone holds is
// there at the next start without a connection, and what it does not hold says so and comes with the connection. The same for
// a picture inside an agent's block (blocks/ui/media-link.tsx), for a picture picked here that no PC has yet, and for a long
// text (workspace/file-view/FileStage.tsx). A large file on its way can be stopped wherever it shows (25.12.2026).
// The real views, file calls (lib/files.ts) and store (pwa/kept-files.ts) run here, bundled with esbuild, in node:vm over a small
// DOM stand-in; the connection and the icons are stood in. A new page on the same storage is the app's next start.
// Owns: these assertions. Never: styles, sound or a WebView (test/e2e).

import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { memoryIdb } from './memory-idb.ts';

const UI = path.resolve(import.meta.dirname, '../../../src/ui');

/** The modules replaced, by their path under src/ui. `lab` is this test's side of them. */
const STUBS: Record<string, string> = {
  'lib/rpc.ts': `import { signal } from '@preact/signals';
    const opened = new Set();
    export class RpcError extends Error {}
    export const errorText = (error) => String(error?.message ?? error);
    export const rpc = { status: signal(lab.online ? 'open' : 'connecting'), call: (method, params) => lab.call(method, params), on: () => () => {},
      onOpen: (fn) => { lab.listening = true; opened.add(fn); return () => opened.delete(fn); } };
    lab.opens = () => { rpc.status.value = 'open'; for (const fn of [...opened]) fn(); };
    lab.closes = () => { rpc.status.value = 'connecting'; };`,
  'lib/chat-map.ts': `import { signal } from '@preact/signals'; export const conversations = signal([{ id: 'c1', chatRef: 'ref:c1' }]);`,
  'lib/people.ts': 'export const isPersonSession = () => false;',
  'lib/platform.ts': `export const platform = 'pwa';`,
  'lib/ui.tsx': `import { h } from 'preact';
    export const IconButton = (props) => h('button', { 'aria-label': props.label, onClick: props.onClick });
    export const Icon = () => null;
    export const Spinner = (props) => h('spinner', { 'aria-label': props.label });`,
  'workspace/SaveButton.tsx': `import { h } from 'preact';
    export const SaveButton = (props) => h('save', { file: props.fileId });
    export const saveLabel = () => 'Save';`,
  // Only its loader of a view is asked for here; the drawing library stays out of this page.
  'blocks/mermaid.ts': 'export const retrying = () => () => null;',
  // A long text's reader, as far as it asks for its start: how it scrolls has its own tests.
  'workspace/long-text/LongText.tsx': `import { h } from 'preact'; import { useEffect, useState } from 'preact/hooks';
    export function LongText({ ask }) {
      const [text, setText] = useState('');
      useEffect(() => { let alive = true; ask(0, () => alive).then((piece) => { if (alive) setText('words: ' + String.fromCharCode(...piece.bytes.slice(0, 12))); }); return () => { alive = false; }; }, []);
      return h('p', null, text);
    }`,
};
/** The views FileStage.tsx loads when such a file opens; none does here, and their libraries stay out of this page. */
const LAZY = /^workspace\/file-view\/(.*\/)?\w+Views?\.tsx$/;

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `import { h } from 'preact'; import { useLinkFile } from './blocks/ui/media-link.tsx';
    export { CantShow } from './blocks/ui/media-link.tsx'; export { adoptPort } from './pwa/native-port.ts';
    export function BlockPicture({ fileId }) { const { url, note } = useLinkFile(fileId, 'image'); return url ? h('img', { src: url }) : note; }
    export { h, render } from 'preact'; export { PhonePicture, PhoneRecording, pictureBox } from './chat/PhoneFiles.tsx';
    export { fileFacts, loadRuns, readStored, uploadFile } from './lib/files.ts'; export { FileStage } from './workspace/file-view/FileStage.tsx'; export { stageFile, uploadLocalFile } from './lib/local-files.ts'; export { loadSession } from './lib/session.ts'; export { recordingLengths } from './lib/media-kinds.ts';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS || LAZY.test(name) ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path] ?? 'export default null;', loader: 'js', resolveDir: UI }));
    },
  }],
});

const SIZE = 2048;
/** Over what a page loads by itself (files.ts PREVIEW_MAX, 8 MB). */
const LARGE = 9 * 1024 * 1024;
const voice = { fileId: 'voice-1', name: 'Recording.webm', mime: 'audio/webm', size: SIZE, durationMs: 65_000 };
const picture = { fileId: 'picture-1', name: 'garden.png', mime: 'image/png', size: SIZE, width: 720, height: 360 };
const ON_PC = 'On your PC – comes when this phone is connected';
const wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); });

/** Waits for the state itself, not for a time. */
async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 5_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await wait(5);
  }
}

/** An element as far as these views touch it; a player counts how often it was started. */
class Element extends Node {
  style: Record<string, string> = {};
  paused = true;
  currentTime = 0;
  duration = Number.NaN;
  readyState = 0; // a player that knows nothing of its file yet
  plays = 0;
  load() { /* takes the tap, nothing to load yet */ }
  play() { this.paused = false; this.plays++; return Promise.resolve(); }
  pause() { this.paused = true; }
}

/** One start of the app on `storage`: `asked` are the files it asked its PC for. An ask without a connection waits for it, as the page's own queue does. */
function start(t: { after(fn: () => void): void }, { online = true, offlineKnown = false } = {}) {
  const spinners: Element[] = [];
  /** Every text that stood on the page, also for a blink. */
  const said: string[] = [];
  const queue: Array<() => void> = [];
  const urls = new Map<string, Blob>();
  const lab = {
    online, listening: false, opens: () => undefined, closes: () => undefined,
    asked: [] as string[],
    /** The files it asked its PC about: name, kind and size, no bytes. */
    facts: [] as string[],
    holdFacts: undefined as Promise<void> | undefined,
    gone: new Set<string>(),
    /** What a file really weighs, where it is not SIZE. */
    sizes: new Map<string, number>(),
    /** Set: an answer waits for it. */
    hold: undefined as Promise<void> | undefined,
    /** Set: an ask without a connection is given up once this comes, as the page's own queue does after a few seconds. */
    givesUp: undefined as Promise<void> | undefined,
    call: async (method: string, params: { id: string; name: string; mime: string; dataBase64: string; offset?: number; conversationId?: string; chatRef?: string; final?: boolean }) => {
      if (method === 'files.upload' || method === 'files.uploadChunk') {
        const file = { id: `sent-${params.name}`, name: params.name, mime: params.mime, size: Buffer.from(params.dataBase64, 'base64').length, createdAt: 1 };
        if (method === 'files.upload') return file;
        assert.deepEqual([params.conversationId, params.chatRef, params.final], [pickTarget.conversationId, pickTarget.chatRef, true]);
        return { received: file.size, file };
      }
      const online = () => (lab.online ? undefined : new Promise<void>((go) => { queue.push(go); }));
      if (method === 'files.get') { lab.facts.push(params.id); if (lab.holdFacts) await lab.holdFacts; if (lab.givesUp) { await lab.givesUp; throw Object.assign(new Error('no connection'), { code: 'unavailable' }); } await online(); return { id: params.id, name: params.id, mime: 'image/png', size: lab.sizes.get(params.id) ?? SIZE, createdAt: 1 }; }
      assert.equal(method, 'files.piece');
      lab.asked.push(params.id);
      await online();
      await lab.hold;
      if (lab.gone.has(params.id)) throw Object.assign(new Error('gone'), { code: 'not_found' });
      const size = lab.sizes.get(params.id) ?? SIZE;
      return { data: Buffer.alloc(Math.min(1024 * 1024, size - (params.offset ?? 0)), params.id).toString('base64'), size, mime: params.id.startsWith('picture') ? 'image/png' : 'audio/webm' };
    },
  };
  const { indexedDB, IDBKeyRange } = globalThis;
  const createTextNode = (text: string) => {
    const node = tinyDocument.createTextNode(text);
    said.push(text);
    let now = text;
    Object.defineProperty(node, 'data', { get: () => now, set: (next: string) => { now = next; said.push(next); } });
    return node;
  };
  const document = { ...tinyDocument, createTextNode, createElementNS: (_: string, name: string) => { const node = new Element(name); if (name === 'spinner') spinners.push(node); return node; } };
  const context = vm.createContext({
    lab, document, console, crypto, indexedDB, IDBKeyRange, Blob, TextDecoder, atob, btoa, setTimeout, clearTimeout, queueMicrotask,
    URL: { createObjectURL: (blob: Blob) => { const url = `blob:page/${urls.size + 1}`; urls.set(url, blob); return url; }, revokeObjectURL: () => undefined },
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 5), cancelAnimationFrame: (id: NodeJS.Timeout) => clearTimeout(id),
    navigator: { userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.38', platform: 'Linux armv8l', onLine: !offlineKnown, storage: { estimate: async () => ({ quota: 1e12 }) } },
  });
  vm.runInContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const { page } = context as unknown as { page: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const chip = (more: { why?: string; length?: number; busy?: boolean; onOpen?: () => void; onStop?: () => void }) => [
    page.h('chip', { length: more.length, busy: more.busy ? 'yes' : undefined, onClick: more.onOpen }, more.why ?? 'a file'),
    more.onStop && page.h('button', { 'aria-label': 'Stop loading', onClick: more.onStop }),
  ];
  const draw = (view: string, props: object) => {
    const root = new Element('root');
    page.render(page.h(page[view], { chip, ...props }), root);
    t.after(() => page.render(null, root));
    const button = () => root.all('button')[0]!;
    return {
      root,
      button,
      sound: () => root.all('audio')[0] as Element,
      image: () => root.all('img')[0],
      text: () => root.textContent,
      src: () => (root.all('audio')[0] ?? root.all('img')[0])?.attributes.src,
      tap: () => (root.all('chip')[0] ?? button()).fire('Click'),
      /** The way to end its load, where it offers one. */
      stop: () => root.all('button').find((one) => /^Stop/.test(one.attributes['aria-label'] ?? one.textContent)),
    };
  };
  return {
    page, lab, spinners, urls, said,
    voice: (attachment: object = voice) => draw('PhoneRecording', { attachment, voice: true }),
    recording: (attachment: object = voice) => draw('PhoneRecording', { attachment }),
    picture: (attachment: object = picture) => draw('PhonePicture', { attachment, alone: true, onOpen: () => undefined }),
    broken: (originalSize: number) => draw('CantShow', { kind: 'video', fileId: 'original', originalSize }),
    block: (fileId: string) => draw('BlockPicture', { fileId }),
    file: (file: object) => draw('FileStage', { file, way: 'Save it to your phone to open it.' }),
    connect: () => { lab.online = true; lab.opens(); for (const go of queue.splice(0)) go(); },
    cut: () => { lab.online = false; lab.closes(); },
  };
}
/** Holds every answer of the connection back until the returned function runs. */
function hold(app: ReturnType<typeof start>): () => void {
  let answer = () => undefined as void;
  app.lab.hold = new Promise((done) => { answer = done; });
  return () => { app.lab.hold = undefined; answer(); };
}
const kept = (idb: ReturnType<typeof memoryIdb>, id: string) => until(`${id} is on the phone`, () => idb.rows.has(`file:${id}`));

test('when playback fails, offer Save only if this app can save the original', (t) => {
  memoryIdb();
  const app = start(t);
  const port = { onmessage: null as ((event: { data: string }) => void) | null };
  app.page.adoptPort(port);
  const mb = 1024 * 1024;
  port.onmessage!({ data: JSON.stringify({ t: 'status', saveMax: 100 * mb }) });
  const small = app.broken(100 * mb);
  assert.match(small.text(), /Save it to your phone/);
  assert.equal(small.root.all('save').length, 1);
  const large = app.broken(101 * mb);
  assert.match(large.text(), /can't be played here.*101\.0 MB, over the 100 MB limit.*Update the Autark app, or open it on your PC/s);
  assert.doesNotMatch(large.text(), /Save it to your phone/);
  assert.equal(large.root.all('save').length, 0);
});

test('a voice message stands there with its length and is not loaded for it; one tap loads it and plays it once', async (t) => {
  memoryIdb();
  const app = start(t);
  const view = app.voice();
  assert.equal(view.text(), '1:05', 'the length its line names');
  await wait(100);
  assert.deepEqual(app.lab.asked, [], 'drawing it costs no data');
  assert.equal(view.src(), undefined);

  let answer = () => undefined as void;
  app.lab.hold = new Promise((done) => { answer = done; });
  view.tap();
  await until('a loading sign while it comes', () => view.root.all('spinner').length === 1);
  answer();
  await until('it plays', () => view.sound().plays === 1);
  assert.match(view.src()!, /^blob:/);
  assert.deepEqual(app.lab.asked, ['voice-1']);
  assert.equal(view.root.all('spinner').length, 0);
});

test('a recording whose line names no length shows its size, and the length as soon as the media library names it', async (t) => {
  memoryIdb();
  const app = start(t);
  const view = app.voice({ ...voice, durationMs: undefined });
  assert.equal(view.text(), '2 KB');
  app.page.recordingLengths.value = new Map([['voice-1', 9_000]]);
  await until('the length', () => view.text() === '0:09');
  assert.deepEqual(app.lab.asked, []);
});

test('at the next start without a connection the picture and the voice message are there, with no loading sign and no word', async (t) => {
  const idb = memoryIdb();
  const before = start(t);
  before.picture();
  before.voice().tap();
  await Promise.all([kept(idb, 'picture-1'), kept(idb, 'voice-1')]);

  const after = start(t, { online: false, offlineKnown: true });
  const [seen, heard] = [after.picture(), after.voice()];
  await until('the picture', () => !!seen.image());
  await until('the voice message', () => !!heard.src());
  assert.deepEqual([after.lab.asked, after.spinners.length, seen.text()], [[], 0, '']);
  assert.equal(after.said.includes(ON_PC), false, 'also not for a blink');
  assert.equal(after.urls.get(seen.src()!)!.type, 'image/png');
  heard.tap();
  assert.equal(heard.sound().plays, 1, 'it plays without a connection');
  assert.equal(heard.text(), '1:05');
});

test('what the phone does not hold says where it is, and comes with the connection – a recording without starting to sound by itself', async (t) => {
  memoryIdb();
  const app = start(t, { online: false, offlineKnown: true });
  const [seen, heard] = [app.picture(), app.voice()];
  await until('the picture says it', () => seen.text() === 'On your PC – comes when this phone is connected');
  assert.equal(heard.text(), '1:05', 'nothing is wrong with a recording nobody asked for');
  heard.tap();
  await until('the recording says it', () => /^On your PC – comes when this phone is connected/.test(heard.text()));
  heard.tap(); // tapping again while offline must not start playback when the connection returns
  app.connect();
  await until('the picture', () => !!seen.image());
  await until('the recording', () => !!heard.src());
  await wait(50);
  assert.equal(heard.sound().plays, 0);
  heard.tap();
  assert.equal(heard.sound().plays, 1);
});

test('a kept picture whose bytes the phone lost says at once where it is, and comes with the connection', async (t) => {
  const idb = memoryIdb();
  start(t).picture();
  await kept(idb, 'picture-1');
  idb.rows.delete('file:picture-1'); // its small row stands
  assert.ok(idb.rows.has('file-facts:picture-1'));
  // The missing bytes are reported after the view has seen the small row, not during the first draw.
  let answer = () => undefined as void;
  const held = new Promise<void>((go) => { answer = go; });
  let reading = false;
  idb.late = (key) => { if (key !== 'file:picture-1') return undefined; reading = true; return held; };
  const after = start(t, { online: false, offlineKnown: true });
  const seen = after.picture();
  await until('the view is listening and the phone is looking for the bytes', () => after.lab.listening && reading);
  answer();
  await until('it says so', () => seen.text() === ON_PC);
  await wait(300);
  assert.deepEqual([seen.text(), seen.root.all('spinner').length], [ON_PC, 0]);
  after.connect();
  await until('the picture', () => !!seen.image());
});

test('a phone slow to read its own storage shows its kept picture without a connection', async (t) => {
  const idb = memoryIdb();
  start(t).picture();
  await kept(idb, 'picture-1');
  let answer = () => undefined as void;
  const held = new Promise<void>((go) => { answer = go; });
  idb.late = (key) => (key === 'file-facts:' ? held : undefined);
  const seen = start(t, { online: false, offlineKnown: true }).picture();
  await until('nothing is known of it yet', () => seen.text() === ON_PC);
  answer();
  await until('the picture', () => !!seen.image());
});

test('the same for what a view asks of a file before it shows it (an opened file’s page): the phone’s late word counts', async (t) => {
  const idb = memoryIdb();
  start(t).block('picture-1');
  await kept(idb, 'picture-1');
  let answer = () => undefined as void;
  const held = new Promise<void>((go) => { answer = go; });
  idb.late = (key) => (key === 'file-facts:' ? held : undefined);
  const { page, lab } = start(t, { online: false, offlineKnown: true });
  const told: string[] = [];
  void page.fileFacts('picture-1').then((ref: { id: string }) => { told.push(ref.id); });
  await until('the storage is silent, so the PC is asked, too', () => lab.facts.length === 1);
  assert.deepEqual(told, [], 'neither has answered');
  answer();
  await until('the phone’s own answer', () => told.length === 1);
  assert.deepEqual(told, ['picture-1']);
});

test('the phone’s late word counts also after the ask at the PC was given up for want of a connection; a file it does not hold is refused then', async (t) => {
  const idb = memoryIdb();
  start(t).block('picture-1');
  await kept(idb, 'picture-1');
  let answer = () => undefined as void;
  const held = new Promise<void>((go) => { answer = go; });
  idb.late = (key) => (key === 'file-facts:' ? held : undefined);
  const { page, lab } = start(t, { online: false, offlineKnown: true });
  let giveUp = () => undefined as void;
  lab.givesUp = new Promise<void>((go) => { giveUp = go; });
  const told: string[] = [];
  for (const id of ['picture-1', 'picture-2']) {
    void page.fileFacts(id).then((ref: { id: string }) => { told.push(`${ref.id} is here`); }, (error: { code: string }) => { told.push(`${id}: ${error.code}`); });
  }
  await until('the storage is silent, so the PC is asked for both', () => lab.facts.length === 2);
  giveUp();
  await wait(50);
  assert.deepEqual(told, [], 'nobody has answered yet: no connection says nothing of the file');
  answer();
  await until('the phone’s own answers', () => told.length === 2);
  assert.deepEqual(told.sort(), ['picture-1 is here', 'picture-2: unavailable']);
  await assert.rejects(page.fileFacts('picture-2'), { code: 'unavailable' }, 'and at once when the storage is quick to say so');
});

test('a kept picture in an agent’s block is there without a connection, and no word says otherwise first', async (t) => {
  const idb = memoryIdb();
  start(t).block('picture-1');
  await kept(idb, 'picture-1');
  const after = start(t, { online: false, offlineKnown: true });
  const seen = after.block('picture-1');
  await until('the picture', () => !!seen.image());
  assert.deepEqual([after.said.filter(Boolean), after.spinners.length, after.lab.asked], [[], 0, []]);
  const other = after.block('picture-2');
  await until('one the phone does not hold says so', () => other.text() === ON_PC);
});

test('a recording the PC does not give says so, and the next tap asks again', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.gone.add('voice-1');
  const view = app.voice();
  view.tap();
  await until('it says so', () => /^Could not be loaded – tap to try again/.test(view.text()));
  app.lab.gone.clear();
  view.tap();
  await until('it plays', () => view.sound().plays === 1);
  assert.deepEqual(app.lab.asked, ['voice-1', 'voice-1']);
});

test('a recording sent from this phone is ready without a load', async (t) => {
  memoryIdb();
  const app = start(t);
  const view = app.voice({ ...voice, fileId: 'sent-take.webm' });
  await wait(30);
  await app.page.uploadFile(new Blob([Buffer.alloc(SIZE, 'x')], { type: 'audio/webm' }), 'take.webm');
  await until('it is ready', () => !!view.src());
  assert.deepEqual([app.lab.asked, view.sound().plays], [[], 0]);
});

const pickTarget = { conversationId: 'c1', chatRef: 'ref:c1' };
const device = async () => ({ kind: 'device', device: 'dev_1', chatRefs: true, secure: true, allowedMethods: [] });
test('a picture picked here shows without a connection and is no file of the PC’s; once sent, the phone keeps it under the PC’s id', async (t) => {
  const idb = memoryIdb();
  const app = start(t);
  await app.page.loadSession(device);
  app.cut();
  const picked = app.page.stageFile(new File([Buffer.alloc(SIZE, 'p')], 'beach.png', { type: 'image/png' }), pickTarget);
  const view = app.picture(picked);
  await until('the picked picture', () => !!view.image());
  await wait(50);
  assert.deepEqual([app.lab.asked, app.lab.facts, app.said.includes(ON_PC)], [[], [], false], 'no PC is asked for it or named as its place');
  (view.image() as Element).fire('Error');
  await until('a kind of picture this page cannot draw is a chip', () => view.root.all('chip').length === 1);
  assert.equal(view.text(), 'a file', 'which a tap opens: nothing is missing');

  app.connect();
  await app.page.loadSession(device);
  const sent = await app.page.uploadLocalFile(picked, pickTarget);
  assert.equal(sent.fileId, 'sent-beach.png');
  await kept(idb, sent.fileId);
  assert.deepEqual([...idb.rows.keys()].filter((key) => String(key).startsWith('file:')), [`file:${sent.fileId}`], 'the pick itself is not kept a second time');
  const after = start(t, { online: false, offlineKnown: true });
  const seen = after.picture(sent);
  await until('the sent picture at the next start', () => !!seen.image());
  assert.deepEqual([app.lab.asked, after.lab.asked], [[], []], 'it was never loaded back');
});

test('a picked picture whose bytes this phone lost is not said to be on the PC: no connection brings it', async (t) => {
  const idb = memoryIdb();
  const app = start(t);
  await app.page.loadSession(device);
  const picked = app.page.stageFile(new File([Buffer.alloc(SIZE, 'p')], 'beach.png', { type: 'image/png' }), pickTarget);
  await until('the pick is on the phone', () => idb.rows.has(picked.fileId));
  idb.rows.delete(picked.fileId);

  const after = start(t, { online: false, offlineKnown: true });
  await after.page.loadSession(device);
  const seen = after.picture(picked);
  await until('it says so', () => seen.text() === 'Not loaded on this device – click to open');
  await wait(50);
  assert.deepEqual([after.said.includes(ON_PC), after.lab.asked, after.lab.facts], [false, [], []], 'also not for a blink, and no PC is asked');
});

test('another recording is a chip until it is tapped, then the plain player', async (t) => {
  memoryIdb();
  const app = start(t);
  const view = app.recording();
  await wait(50);
  assert.deepEqual([view.root.all('chip')[0]!.attributes.length, app.lab.asked], ['65000', []]);
  view.tap();
  await until('the player', () => !!view.src());
  assert.equal(view.root.all('chip').length, 0);
});

test('a picture over 8 MB is not loaded because it is drawn: a tap brings it in place and says how far it is, and the phone keeps it', async (t) => {
  const idb = memoryIdb();
  const app = start(t);
  app.lab.sizes.set('picture-1', LARGE);
  const view = app.picture({ ...picture, size: LARGE });
  await wait(50);
  assert.deepEqual([view.text(), app.lab.asked], ['Tap to load', []], 'drawing it costs no data');
  let answer = () => undefined as void;
  app.lab.hold = new Promise((done) => { answer = done; });
  view.tap();
  await until('how far it is', () => view.text() === '0 %');
  answer();
  await until('the picture', () => !!view.image());
  assert.equal(app.urls.get(view.src()!)!.size, LARGE, 'whole');
  assert.ok(app.said.some((text) => /^[1-9]\d? %$/.test(text)), 'the share grew');

  await kept(idb, 'picture-1');
  const after = start(t, { online: false, offlineKnown: true });
  const seen = after.picture({ ...picture, size: LARGE });
  await until('the kept picture at the next start', () => !!seen.image());
  assert.deepEqual(after.lab.asked, []);
});

test('a picture larger than its line says asks before it comes, too', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.sizes.set('picture-1', LARGE);
  const view = app.picture();
  await until('it asks', () => view.text() === 'Tap to load');
  assert.deepEqual(app.lab.asked, ['picture-1'], 'its first piece named the size');
  view.tap();
  await until('the picture', () => !!view.image());
});

test('a large picture that does not come says why, and the next tap asks again', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.sizes.set('picture-1', LARGE);
  app.lab.gone.add('picture-1');
  const view = app.picture({ ...picture, size: LARGE });
  view.tap();
  await until('it says so', () => view.text() === 'Could not be loaded – tap to try again');
  app.lab.gone.clear();
  view.tap();
  await until('the picture', () => !!view.image());

  const far = start(t, { online: false, offlineKnown: true });
  const seen = far.picture({ ...picture, fileId: 'picture-2', size: LARGE });
  assert.equal(seen.text(), 'Tap to load');
  seen.tap();
  await until('without a connection it says where it is', () => seen.text() === ON_PC);
  far.connect();
  await until('and comes with it', () => !!seen.image());
});

test('a recording of any size comes on a tap; a large one says how far it is', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.sizes.set('voice-1', LARGE);
  const view = app.recording({ ...voice, size: LARGE });
  let answer = () => undefined as void;
  app.lab.hold = new Promise((done) => { answer = done; });
  view.tap();
  await until('how far it is', () => view.text() === '0 %');
  answer();
  await until('the player', () => !!view.src());
  for (const draw of [app.recording, app.voice]) {
    const huge = draw({ ...voice, fileId: `voice-${draw.name}`, size: 3 * 1024 ** 3 });
    huge.tap();
    await until('one whose line names 3 GB is not refused', () => !!huge.src());
  }
});

test('a large picture on its way can be stopped: nothing more is asked for, every view of it offers it again, and the next tap brings it whole', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.sizes.set('picture-1', LARGE);
  const line = { ...picture, size: LARGE };
  const view = app.picture(line);
  assert.equal(view.stop(), undefined, 'nothing to stop yet');
  const answer = hold(app);
  view.tap();
  await until('it is on its way', () => view.text() === '0 %' && app.lab.asked.length === 1);
  const [later, block] = [app.picture(line), app.block('picture-1')];
  await until('views opened meanwhile show the same load', () => later.text() === '0 %' && block.text() === 'Loading picture…Stop');

  block.stop()!.fire('Click');
  await until('all offer it again', () => view.text() === 'Tap to load' && later.text() === 'Tap to load' && block.text() === 'Load picture · 9.0 MB');
  assert.deepEqual([view.stop(), later.stop(), block.stop()], [undefined, undefined, undefined]);
  answer();
  await wait(50);
  assert.deepEqual(app.lab.asked, ['picture-1'], 'only the piece that was already under way');
  assert.equal(view.image(), undefined);

  view.tap();
  await until('the picture', () => !!view.image());
  assert.equal(app.urls.get(view.src()!)!.size, LARGE);
  assert.equal(app.lab.asked.length, 1 + 9, 'nine pieces of 1 MB');
});

test('a stopped load asked for again while its piece is still under way goes on with it', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.sizes.set('picture-1', LARGE);
  const view = app.picture({ ...picture, size: LARGE });
  const answer = hold(app);
  view.tap();
  await until('its first piece is asked for', () => app.lab.asked.length === 1 && !!view.stop());
  view.stop()!.fire('Click');
  await until('it is offered again', () => view.text() === 'Tap to load');
  view.tap();
  await until('it is on its way again', () => view.text() === '0 %');
  await wait(30);
  answer();
  await until('the picture', () => !!view.image());
  assert.equal(app.lab.asked.length, 9, 'no piece came twice');
});

test('stopping a view leaves a save of the same file alone; what that brought is on the phone, so the picture shows', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.sizes.set('picture-1', LARGE);
  const view = app.picture({ ...picture, size: LARGE });
  const answer = hold(app);
  const saved = app.page.readStored('picture-1', Number.POSITIVE_INFINITY) as Promise<Blob>;
  view.tap();
  await until('its first piece is asked for', () => app.lab.asked.length === 1 && !!view.stop());
  await wait(30);
  view.stop()!.fire('Click');
  await until('it is offered again', () => view.text() === 'Tap to load');
  answer();
  assert.equal((await saved).size, LARGE, 'the save has all of it');
  await until('the picture', () => !!view.image());
  assert.equal(app.lab.asked.length, 9);
});

for (const kind of ['voice', 'recording', 'picture', 'block'] as const) {
  test('Stop works on the very first draw: ' + kind, async (t) => {
    memoryIdb();
    const app = start(t);
    const fileId = 'quick-' + kind;
    app.lab.sizes.set(fileId, LARGE);
    const view = kind === 'block' ? app.block(fileId) : app[kind]({ ...(kind === 'picture' ? picture : voice), fileId, size: LARGE });
    if (kind === 'block') await until('the load button', () => view.text() === 'Load picture · 9.0 MB');
    const answer = hold(app);
    view.tap();
    await Promise.resolve(); // Preact has drawn the button, but has not run after-paint effects
    assert.ok(view.stop(), 'Stop is visible');
    view.stop()!.fire('Click');
    await Promise.resolve();
    answer();
    assert.equal(app.page.loadRuns(fileId), false, 'no late start on the redraw after Stop');
    await until('offered again', () => !view.stop() && !view.root.all('spinner').length);
    assert.equal(view.src(), undefined);
  });
}

test('a second view still asking for the size does not restart a stopped load', async (t) => {
  memoryIdb();
  const app = start(t);
  app.lab.sizes.set('picture-1', LARGE);
  const view = app.picture({ ...picture, size: LARGE });
  const answer = hold(app);
  view.tap();
  await until('first piece', () => app.lab.asked.length === 1 && !!view.stop());
  let facts = () => undefined as void;
  app.lab.holdFacts = new Promise((done) => { facts = done; });
  const block = app.block('picture-1');
  await until('the block asks', () => app.lab.facts.includes('picture-1'));
  view.stop()!.fire('Click');
  await until('stopped', () => view.text() === 'Tap to load');
  facts();
  answer();
  await until('the block also offers it again', () => block.text() === 'Load picture · 9.0 MB' || !!block.image() || !!block.stop());
  assert.equal(block.text(), 'Load picture · 9.0 MB');
  assert.deepEqual(app.lab.asked, ['picture-1']);
});

for (const lateFacts of [false, true]) {
  test('a block that joined a large load retries it on one tap after a failure' + (lateFacts ? ' before the size arrived' : ''), async (t) => {
    memoryIdb();
    const app = start(t);
    app.lab.sizes.set('picture-1', LARGE);
    const view = app.picture({ ...picture, size: LARGE });
    const answer = hold(app);
    view.tap();
    await until('first piece', () => app.lab.asked.length === 1);
    let facts = () => undefined as void;
    if (lateFacts) app.lab.holdFacts = new Promise((done) => { facts = done; });
    const block = app.block('picture-1');
    await until('it joined', () => lateFacts ? app.lab.facts.includes('picture-1') : !!block.stop());
    app.page.render(null, view.root);
    app.lab.gone.add('picture-1');
    answer();
    await until('retry offered', () => block.text().includes('Try again'));
    app.lab.gone.clear();
    if (lateFacts) {
      facts();
      await wait(0); // let the facts promise and the redraw's layout effect finish before tapping
      assert.deepEqual(app.lab.asked, ['picture-1'], 'the size is not a tap on Try again');
      assert.equal(app.page.loadRuns('picture-1'), false, 'no hidden load behind Try again');
    }
    block.tap();
    await until('one tap gets the picture', () => !!block.image() || block.text() === 'Load picture · 9.0 MB');
    assert.ok(block.image(), 'no second tap');
  });
}

test('a large recording on its way can be stopped, in the voice player and on a chip, and does not start to sound later by itself', async (t) => {
  memoryIdb();
  const app = start(t);
  for (const [draw, fileId] of [[app.voice, 'voice-1'], [app.recording, 'voice-2']] as const) {
    app.lab.sizes.set(fileId, LARGE);
    const line = { ...voice, fileId, size: LARGE };
    const view = draw(line);
    const answer = hold(app);
    view.tap();
    await until('it can be stopped', () => !!view.stop());
    assert.match(view.text(), /0 %/, 'it says how far it is');
    view.stop()!.fire('Click');
    await until('it is offered again', () => !view.stop() && view.root.all('spinner').length === 0);
    assert.doesNotMatch(view.text(), /Loading|Could not|%/, 'a stop is no failure');
    answer();
    await wait(50);
    assert.equal(view.src(), undefined);

    const other = draw(line);
    other.tap();
    await until('it came for another view', () => !!other.src() && !!view.src());
    await wait(50);
    const sounds = (one: typeof view) => one.sound().plays > 0 || one.sound().attributes.autoPlay === 'true';
    assert.deepEqual([sounds(other), sounds(view)], [true, false], 'only where it was asked for');
  }
});

test('a recording a page loads in a moment has no stop', async (t) => {
  memoryIdb();
  const app = start(t);
  const view = app.voice();
  const answer = hold(app);
  view.tap();
  await until('a loading sign', () => view.root.all('spinner').length === 1);
  assert.equal(view.stop(), undefined);
  answer();
  await until('it plays', () => view.sound().plays === 1);
});

test('a recording this phone cannot play says so and offers to save it; one that breaks off midway keeps its player', async (t) => {
  memoryIdb();
  const app = start(t);
  for (const [draw, fileId] of [[app.recording, 'voice-1'], [app.voice, 'voice-2']] as const) {
    const view = draw({ ...voice, fileId });
    view.tap();
    await until('the player', () => !!view.src());
    view.sound().readyState = 1;
    view.sound().fire('Error');
    await wait(50);
    assert.ok(view.src(), 'it knew its file: a pause in the middle is no word about the kind');

    view.sound().readyState = 0;
    view.sound().fire('Error');
    await until('it says so', () => view.text() === "This recording can't be played here. Save it to your phone and open it with another app.");
    assert.deepEqual([view.root.all('audio').length, view.root.all('save').map((button) => button.attributes.file)], [0, [fileId]]);
  }
});

test('a picture’s box has its final size before the picture is there', async (t) => {
  memoryIdb();
  const app = start(t);
  assert.deepEqual({ ...app.page.pictureBox({ width: 720, height: 360 }) }, { width: '360px', aspectRatio: '720 / 360' });
  assert.deepEqual({ ...app.page.pictureBox({ width: 400, height: 800 }) }, { width: '160px', aspectRatio: '400 / 800' }, 'at most 320 high');
  assert.deepEqual({ ...app.page.pictureBox({ width: 40, height: 20 }) }, { width: '40px', aspectRatio: '40 / 20' }, 'a small one is not blown up');
  assert.equal(app.page.pictureBox({ width: undefined, height: undefined }), undefined);
});

test('only a phone app has these views: a PC’s window and a browser keep theirs', () => {
  const source = readFileSync(path.join(UI, 'chat/Attachments.tsx'), 'utf8');
  assert.match(source, /if \(!onPhoneLink\(\)\) return <ImageThumb attachment=\{attachment\}/);
  assert.match(source, /if \(!onPhoneLink\(\)\) return <AudioPlayer \{\.\.\.props\} \/>;/);
});

// 25.12.2026: a long file is read in pieces (long-text/StoredPieces.tsx). The two ways FileStage.tsx takes there: a text by its
// name, and a file nothing names whose first piece says that it is text.
for (const [way, file] of [
  ['a long text', { id: 'log-1', name: 'server.log', mime: 'text/plain', size: 3 * 1024 * 1024, createdAt: 1 }],
  ['a long file nothing names', { id: 'log-2', name: 'output', mime: 'application/octet-stream', size: 3 * 1024 * 1024, createdAt: 1 }],
] as const) {
  const words = `words: ${Buffer.alloc(12, file.id)}`;

  test(`${way} the phone keeps opens without a connection, and no PC is asked`, async (t) => {
    const idb = memoryIdb();
    await start(t).page.readStored(file.id, 8 * 1024 * 1024);
    await kept(idb, file.id);
    const app = start(t, { online: false, offlineKnown: true });
    const view = app.file(file);
    await until('its words', () => view.text() === words);
    assert.deepEqual(app.lab.asked, []);
    assert.equal(app.said.includes(ON_PC), false, 'also not for a blink');
  });

  test(`${way} the phone does not hold says where it is, comes with the connection, and is kept and stays when that goes`, async (t) => {
    const idb = memoryIdb();
    const app = start(t, { online: false, offlineKnown: true });
    const view = app.file(file);
    await until('it says where it is', () => view.text() === ON_PC);
    app.connect();
    await until('its words', () => view.text() === words);
    await kept(idb, file.id);
    app.cut();
    await wait(50);
    assert.equal(view.text(), words);
  });
}
