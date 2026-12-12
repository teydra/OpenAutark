// 12.12.2026 (check on an Android phone): the player's own menu offered a "Download" that did nothing, and after "Save to
// phone" nothing on the page said it worked. The real SaveButton.tsx runs here (bundled with esbuild, in node:vm over a
// small DOM stand-in) with the real native port and a fake app behind it.
// Owns: these assertions. Never: a WebView or a real link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { playerGuard } from '../../../src/ui/lib/media-stream.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

test('a phone app\'s video (a blob: URL) offers no download of its own; other players keep their menu', () => {
  assert.equal(playerGuard('blob:https://app.local/1').controlsList, 'nodownload');
  assert.deepEqual(playerGuard('wf-file://' + 'a'.repeat(64)), {});
});

const STUBS: Record<string, string> = {
  'lib/rpc.ts': 'export const rpc = { call: async () => ({}) };',
  'lib/toasts.ts': 'export const toastError = () => {};',
  'pwa/native.ts': 'export const isPhoneApp = () => true;',
  'workspace/media-save.ts': 'export const cantSave = () => \'\'; export const saveFile = async () => \'phone\';',
  'lib/files.ts': 'export const PHONE_FILE_MAX = 1; export const toBase64 = () => \'\';',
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

test('after a save the button says "Saved to Downloads" – only once the app said it wrote the file', async () => {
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
        esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js' }));
      },
    }],
  });
  const document = {
    createElement: (name: string) => new El(name),
    createElementNS: (_: string, name: string) => new El(name),
    createTextNode: (data: string) => Object.assign(new El('#text'), { nodeType: 3, data }),
  };
  const context = vm.createContext({ document, setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms).unref(), clearTimeout, queueMicrotask, console });
  vm.runInContext(bundle.outputFiles[0]!.text, context);
  const page = (context as unknown as { page: { h: Function; render: Function; SaveButton: unknown; adoptPort: (port: unknown) => void } }).page;
  const port = { postMessage: () => undefined, close: () => undefined, onmessage: null as ((event: { data: string }) => void) | null };
  page.adoptPort(port);
  const root = new El('div');
  page.render(page.h(page.SaveButton, { file: { id: 'a'.repeat(64), name: 'clip.mp4', mime: 'video/mp4', size: 5, createdAt: 0 } }), root);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(root.textContent, 'Save to phone');
  const button = root.childNodes[0]!;
  button.listeners.click!.call(button, { type: 'click' });
  await settle();
  assert.equal(root.textContent, 'Save to phone', 'bytes sent are not yet a saved file');
  port.onmessage!({ data: JSON.stringify({ t: 'saved', name: 'another.mp4' }) });
  await settle();
  assert.equal(root.textContent, 'Save to phone', 'another file\'s answer is not ours');
  port.onmessage!({ data: JSON.stringify({ t: 'saved', name: 'clip.mp4' }) });
  await settle();
  assert.equal(root.textContent, 'Saved to Downloads');
});
