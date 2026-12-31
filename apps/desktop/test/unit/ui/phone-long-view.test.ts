// 25.12.2026: a long text or web page in a phone's file tab (workspace/MediaView.tsx with long-text/StoredPieces.tsx): it is
// kept behind the view and opens at the app's next start in flight mode, one the phone does not hold says where it is, and a
// closed tab loads nothing more.
// The real views, file calls and store run here, bundled with esbuild, in node:vm over a small DOM stand-in; the readers, the
// tab's surroundings and the connection are stood in.
// Owns: these assertions. Never: which bytes come (phone-long-text.test.ts), or FileStage's files (phone-files-view.test.ts).

import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { memoryIdb } from './memory-idb.ts';

const UI = path.resolve(import.meta.dirname, '../../../src/ui');
const nothing = (...names: string[]) => names.map((name) => `export const ${name} = () => null;`).join(' ');
/** A reader as far as it asks for its start. */
const reader = (name: string, says: string) => `import { h } from 'preact'; import { useEffect, useState } from 'preact/hooks';
  export function ${name}({ ask }) {
    const [text, setText] = useState('');
    useEffect(() => { let alive = true; ask(0, () => alive).then((piece) => { if (alive) setText('${says}: ' + String.fromCharCode(...piece.bytes.slice(0, 5))); }); return () => { alive = false; }; }, []);
    return h('p', null, text);
  }`;
/** The modules replaced, by their path under src/ui. `lab` is this test's side of them. */
const STUBS: Record<string, string> = {
  'lib/rpc.ts': `import { signal } from '@preact/signals';
    const opened = new Set();
    export class RpcError extends Error {}
    export const errorText = (error) => String(error?.message ?? error);
    export const rpc = { status: signal(lab.online ? 'open' : 'connecting'), call: (method, params) => lab.call(method, params), on: () => () => {}, onOpen: (fn) => { opened.add(fn); return () => opened.delete(fn); } };
    lab.opens = () => { rpc.status.value = 'open'; for (const fn of [...opened]) fn(); };`,
  'lib/people.ts': 'export const isPersonSession = () => false;',
  'lib/platform.ts': `export const platform = 'pwa';`,
  'lib/ui.tsx': nothing('IconButton', 'Icon', 'Spinner'),
  'lib/context-menu.tsx': 'export const useContextMenu = () => ({});',
  'blocks/mermaid.ts': 'export const retrying = () => () => null;',
  'blocks/host.ts': nothing('openPath'),
  'blocks/markdown.tsx': nothing('Markdown'),
  'blocks/ui/Media.tsx': nothing('MediaImage', 'MediaPlayer'),
  'workspace/file-tabs.ts': 'export const onPc = () => ({});',
  'workspace/HtmlPage.tsx': nothing('HtmlPage'),
  'workspace/pages.ts': nothing('nameTab'),
  'workspace/PaneMenu.tsx': nothing('PaneMenu'),
  'workspace/PathFoot.tsx': nothing('PathFoot'),
  'workspace/PathMissing.tsx': nothing('PathMissing'),
  'workspace/PrintButton.tsx': nothing('PrintButton'),
  'workspace/SaveButton.tsx': nothing('SaveButton', 'saveLabel'),
  'workspace/space.ts': `export const useSpace = () => 'main';`,
  'workspace/view-sync.ts': nothing('useTimePosition'),
  'workspace/long-text/LongPage.tsx': reader('LongPage', 'page'),
  'workspace/long-text/LongText.tsx': reader('LongText', 'text'),
};
/** The views FileStage.tsx loads when such a file opens; none does here. */
const LAZY = /^workspace\/file-view\/(.*\/)?\w+Views?\.tsx$/;

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { MediaView } from './workspace/MediaView.tsx';` },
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

const MIB = 1024 * 1024;
const ON_PC = 'On your PC – comes when this phone is connected';
const FILES: Record<string, object> = {
  notes: { id: 'notes', name: 'notes.md', mime: 'text/markdown', size: 6 * MIB, createdAt: 1 },
  pages: { id: 'pages', name: 'report.html', mime: 'text/html', size: 6 * MIB, createdAt: 1 },
};
const wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); });
async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 5_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await wait(5);
  }
}

/** One start of the app with the file's tab open; `asked` are the places its PC was asked for. */
function open(t: { after(fn: () => void): void }, id: string, online = true) {
  const queue: Array<() => void> = [];
  const lab = {
    online, asked: [] as number[], opens: () => undefined,
    call: async (method: string, { offset = 0 }: { offset?: number }) => {
      if (method === 'files.piece') lab.asked.push(offset);
      if (!lab.online) await new Promise<void>((go) => { queue.push(go); }); // as the page's own queue does
      await wait(10);
      if (method === 'files.get') return FILES[id];
      assert.equal(method, 'files.piece');
      return { data: Buffer.alloc(MIB, id).toString('base64'), size: 6 * MIB, mime: 'text/plain' };
    },
  };
  const { indexedDB, IDBKeyRange } = globalThis;
  const context = vm.createContext({
    lab, document: tinyDocument, console, crypto, indexedDB, IDBKeyRange, Blob, TextDecoder, atob, btoa, setTimeout, clearTimeout, queueMicrotask,
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 5), cancelAnimationFrame: (frame: NodeJS.Timeout) => clearTimeout(frame),
    navigator: { userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.38', platform: 'Linux armv8l', onLine: online, storage: { estimate: async () => ({ quota: 1e12 }) } },
  });
  vm.runInContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const { page } = context as unknown as { page: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const root = new Node('root');
  page.render(page.h(page.MediaView, { id: 'tab-1', fileId: id }), root);
  const close = () => page.render(null, root);
  t.after(close);
  return { lab, close, text: () => root.textContent, connect: () => { lab.online = true; lab.opens(); for (const go of queue.splice(0)) go(); } };
}

for (const [id, words] of [['notes', 'text: notes'], ['pages', 'page: pages']] as const) {
  test(`${words}: kept behind its view, and there at the next start in flight mode`, async (t) => {
    const idb = memoryIdb();
    const seen = open(t, id);
    await until('its words', () => seen.text().includes(words));
    await until('the phone keeps it', () => idb.rows.has(`file:${id}`));
    assert.deepEqual(seen.lab.asked, [0, 1, 2, 3, 4, 5].map((nr) => nr * MIB), 'every piece once');
    const app = open(t, id, false);
    await until('its words', () => app.text().includes(words));
    assert.deepEqual(app.lab.asked, []);
  });

  test(`${words}: not on the phone it says where it is, comes with the connection, and a closed tab loads nothing more`, async (t) => {
    const idb = memoryIdb();
    const app = open(t, id, false);
    await until('it says where it is', () => app.text().includes(ON_PC));
    app.connect();
    await until('its words', () => app.text().includes(words));
    await until('more of it comes', () => app.lab.asked.length > 1);
    app.close();
    const asked = app.lab.asked.length;
    await wait(200);
    assert.equal(app.lab.asked.length, asked);
    assert.equal(idb.rows.has(`file:${id}`), false);
  });
}
