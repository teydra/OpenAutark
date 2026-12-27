// 12.12.2026 (check on an Android phone): the player's own menu offered a "Download" that did nothing, and after "Save to
// phone" nothing on the page said it worked. The real SaveButton.tsx runs here (bundled with esbuild, in node:vm over a
// small DOM stand-in) with the real native port and a fake app behind it.
// Owns: these assertions. Never: a WebView or a real link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build, esbuildBlocked } from '../../helpers/esbuild-gate.ts';
import { playerGuard } from '../../../src/ui/lib/media-stream.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

test('in a phone app a blob: player offers no download of its own; a desktop or browser player keeps its menu', () => {
  assert.equal(playerGuard('blob:https://app.local/1', true).controlsList, 'nodownload');
  assert.deepEqual(playerGuard('blob:https://app.local/1', false), {});
  assert.deepEqual(playerGuard('wf-file://' + 'a'.repeat(64), true), {});
});

test('every <audio controls> player takes the same guard', () => {
  for (const file of ['blocks/ui/Record.tsx', 'blocks/ui/Voiceover.tsx', 'chat/Attachments.tsx']) {
    const players = readFileSync(path.join(UI, file), 'utf8').split('\n').filter((line) => /<audio\b.*\bcontrols\b/.test(line));
    assert.ok(players.length > 0, file);
    for (const line of players) assert.match(line, /\{\.\.\.playerGuard\(/, file);
  }
});

const STUBS: Record<string, string> = {
  'lib/rpc.ts': 'export const rpc = { call: async () => ({}) };',
  'lib/toasts.ts': 'export const toastError = (error, title) => { globalThis.toasted.push([title, error.message]); };',
  'pwa/native.ts': 'export const isPhoneApp = () => true; export const isAndroidApp = () => globalThis.android;',
  'workspace/media-save.ts': 'export const cantSave = () => \'\'; import { streamToPhone } from "../pwa/phone-download.ts"; export const saveFile = async (file) => { await streamToPhone(file.name, file.mime, async (put) => { put(new Uint8Array(5), 5); }, file.id); return \'phone\'; };',
  'lib/files.ts': 'export const ANY_SIZE = Infinity; export const fileFacts = () => { throw new Error("the button has the file already"); }; export const toBase64 = () => \'\';',
};

class El {
  nodeType = 1;
  onclick = null; // so preact listens under the lower-case name
  childNodes: El[] = [];
  parentNode: El | null = null;
  data = '';
  listeners: Record<string, (event: unknown) => void> = {};
  localName: string;
  constructor(localName: string) { this.localName = localName; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling(): El | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  insertBefore(child: El, before: El | null) {
    child.remove();
    child.parentNode = this;
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    return child;
  }
  appendChild(child: El) { return this.insertBefore(child, null); }
  removeChild(child: El) { child.remove(); return child; }
  remove() { const all = this.parentNode?.childNodes; if (all) all.splice(all.indexOf(this), 1); this.parentNode = null; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener(type: string, fn: (event: unknown) => void) { this.listeners[type.toLowerCase()] = fn; }
  removeEventListener() {}
  get textContent(): string { return this.localName === '#text' ? this.data : this.childNodes.map((c) => c.textContent).join(''); }
}

/** The real button in a fake app, tapped once (the bytes are sent); `answer` is the app's 'saved' message. */
async function tappedButton(android: boolean, name = 'clip.mp4') {
  const bundle = await build({
    stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { SaveButton } from './workspace/SaveButton.tsx'; export { adoptPort } from './pwa/native-port.ts';` },
    bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
    plugins: [{
      name: 'stubs',
      setup(esbuild) {
        esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
          const file = path.resolve(args.resolveDir, args.path);
          const name = path.relative(UI, file).split(path.sep).join('/');
          return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
        });
        esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js', resolveDir: path.dirname(path.join(UI, args.path)) }));
      },
    }],
  });
  const document = {
    createElement: (name: string) => new El(name),
    createElementNS: (_: string, name: string) => new El(name),
    createTextNode: (data: string) => Object.assign(new El('#text'), { nodeType: 3, data }),
  };
  const toasted: string[][] = [];
  const sent: Record<string, unknown>[] = [];
  const context = vm.createContext({ toasted, android, document, setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms).unref(), clearTimeout, queueMicrotask, console });
  vm.runInContext(bundle.outputFiles[0]!.text, context);
  const page = (context as unknown as { page: { h: Function; render: Function; SaveButton: unknown; adoptPort: (port: unknown) => void } }).page;
  const port = { postMessage: (data: string) => { sent.push(JSON.parse(data) as Record<string, unknown>); }, close: () => undefined, onmessage: null as ((event: { data: string }) => void) | null };
  page.adoptPort(port);
  const root = new El('div');
  page.render(page.h(page.SaveButton, { file: { id: 'a'.repeat(64), name, mime: 'video/mp4', size: 5, createdAt: 0 } }), root);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(root.textContent, 'Save to phone');
  const button = root.childNodes[0]!;
  button.listeners.click!.call(button, { type: 'click' });
  await settle();
  assert.equal(root.textContent, 'Save to phone', 'bytes sent are not yet a saved file');
  const answer = async (saved: string) => { port.onmessage!({ data: JSON.stringify({ t: 'saved', name: saved }) }); await settle(); };
  const say = async (msg: Record<string, unknown>) => { port.onmessage!({ data: JSON.stringify(msg) }); await settle(); };
  const open = async () => { const second = root.childNodes[1]!; second.listeners.click!.call(second, { type: 'click' }); await settle(); };
  return { text: () => root.textContent, answer, say, open, sent, toasted };
}

test('after a save the Android button says "Saved to Downloads" – only once the app said it wrote the file', { skip: esbuildBlocked }, async () => {
  const button = await tappedButton(true);
  await button.answer('another.mp4');
  assert.equal(button.text(), 'Save to phone', 'another file\'s answer is not ours');
  await button.answer('clip.mp4');
  assert.equal(button.text(), 'Saved to Downloads');
});

test('a name that only ends like ours is another file; the number an old Android puts in front is still ours', { skip: esbuildBlocked }, async () => {
  const button = await tappedButton(true, 'other.mp4');
  await button.answer('another.mp4');
  assert.equal(button.text(), 'Save to phone');
  await button.answer('1-other.mp4');
  assert.equal(button.text(), 'Saved to Downloads');
});

test('on iPhone the person picked the place in the share sheet: the button says "Saved", not "Saved to Downloads"', { skip: esbuildBlocked }, async () => {
  const button = await tappedButton(false);
  await button.answer('clip.mp4');
  assert.equal(button.text(), 'Saved');
});

const FILE = 'a'.repeat(64);

test('an app that names the saved file back can open it: "Open" stands beside the button and asks for exactly that file', { skip: esbuildBlocked }, async () => {
  const button = await tappedButton(true);
  assert.equal(button.sent.find((msg) => msg.t === 'download')!.file, FILE, 'the download names the stored file');
  await button.say({ t: 'saved', name: 'clip.mp4', file: FILE });
  assert.equal(button.text(), 'Saved to DownloadsOpen');
  await button.open();
  assert.deepEqual(button.sent.at(-1), { t: 'open', file: FILE });
  await button.say({ t: 'opened', file: FILE });
  assert.deepEqual(button.toasted, []);
  assert.equal(button.text(), 'Saved to DownloadsOpen');
});

test('an older app names no file: saved as before, no "Open"', { skip: esbuildBlocked }, async () => {
  const button = await tappedButton(true);
  await button.say({ t: 'saved', name: 'clip.mp4' });
  assert.equal(button.text(), 'Saved to Downloads');
});

test('another file saved offers no "Open" here', { skip: esbuildBlocked }, async () => {
  const button = await tappedButton(true);
  await button.say({ t: 'saved', name: 'other.mp4', file: 'b'.repeat(64) });
  assert.doesNotMatch(button.text(), /Open/);
});

test('no app for the file: its plain reason shows and "Open" stays; a file that is gone takes "Open" away', { skip: esbuildBlocked }, async () => {
  const button = await tappedButton(true);
  await button.say({ t: 'saved', name: 'clip.mp4', file: FILE });
  await button.open();
  await button.say({ t: 'opened', file: FILE, error: 'No app on this phone can open this file.' });
  assert.deepEqual(button.toasted.map((line) => [...line]), [["Couldn't open the file", 'No app on this phone can open this file.']]);
  assert.equal(button.text(), 'Saved to DownloadsOpen');
  await button.open();
  await button.say({ t: 'opened', file: FILE, error: 'The file is no longer in Downloads.', gone: true });
  assert.equal(button.toasted.length, 2);
  assert.equal(button.text(), 'Saved to Downloads');
});
