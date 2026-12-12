// Settings › Secrets as the page renders it (12.12.2026): Delete in the head stays grey until the person has changed the
// selection, says why, and deletes nothing while grey; a login without fields says so on its row.
// The real SecretsPage.tsx and secret-catalog.ts run here (bundled with esbuild, in node:vm over a small DOM stand-in);
// the runtime, the lists and the form are stubbed.
// Owns: these assertions. Never: lays anything out or talks to a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/rpc.ts': `export const errorText = String; export const rpc = { call: async () => ({}), on: () => () => {} };`,
  'lib/session.ts': `export const can = () => true;`,
  'lib/toasts.ts': `export const pushToast = () => {}; export const toastError = () => {};`,
  'lib/ui.tsx': `import { h } from 'preact';
    export const Button = (p) => h('button', { title: p.title, disabled: p.disabled, onClick: p.onClick }, p.children);
    export const confirm = async (question) => { asked.push(question.title); return false; };`,
  'settings/controls.tsx': `import { h } from 'preact';
    export const act = (run) => run();
    export const Group = (p) => h('div', {}, p.actions, p.children);
    export const Row = (p) => h('div', {}, p.label, p.children);
    export const useLive = (data) => ({ data, error: null, reload: () => {} });
    export const useAsync = () => ({ data: { missing: [], notices: [], refused: [] }, error: null, reload: () => {} });`,
  'settings/settings-lists.ts': 'export const secretList = secrets; export const secretGroupList = groups;',
  'settings/SecretRows.tsx': 'export const SecretBand = (p) => p.children;',
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { SecretsPage } from './settings/SecretsPage.tsx';` },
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

/** As much of the DOM as Preact's renders touch here; a click also reaches a disabled button, so its handler's guard is seen. */
class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  attributes: Record<string, string> = {};
  listeners: Record<string, (event: { type: string }) => void> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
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
  addEventListener(type: string, listener: (event: { type: string }) => void) { this.listeners[type] = listener; }
  removeEventListener() {}
  all(): Node[] { return this.childNodes.flatMap((child) => [child, ...child.all()]); }
  click() {
    const [type, listener] = Object.entries(this.listeners).find(([name]) => name.toLowerCase() === 'click')!;
    listener.call(this, { type });
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

test('the head\'s Delete is off as the page opens, on after All, off after None; a login without fields says so', async () => {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), { body, createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data) });
  const asked: string[] = [];
  const secrets = [{ id: 'sec_key', label: 'Deploy key', kind: 'api_key', route: 'keys', createdAt: 1 }];
  const groups = [{ id: 'g_empty', label: 'Example login', kind: 'login', route: 'logins', createdAt: 1 }];
  const context: Record<string, any> = { document, console, asked, secrets, groups, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  context.page.render(context.page.h(context.page.SecretsPage, {}), root);
  await tick();
  /** The head's button of that name (a row's own buttons carry an aria-label). */
  const head = (name: string) => root.all().find((node) => node.localName === 'button' && node.textContent === name && !node.attributes['aria-label'])!;
  const deleteState = () => [head('Delete').attributes.disabled !== undefined, head('Delete').attributes.title];
  const off = [true, 'Pick what to delete first'];

  assert.deepEqual(deleteState(), off, 'all selected, nothing picked yet');
  assert.equal(head('Export').attributes.disabled, undefined, 'Export is open as the page opens, while Delete is grey');
  head('Delete').click();
  assert.deepEqual(asked, [], 'and it asks nothing');
  head('All').click();
  await tick();
  assert.deepEqual(deleteState(), [false, undefined]);
  head('Delete').click();
  assert.deepEqual(asked, ['Delete 2 entries?']);
  head('None').click();
  await tick();
  assert.deepEqual(deleteState(), off, 'nothing selected');
  assert.deepEqual(root.all().filter((node) => node.attributes.class === 'secret-none').map((node) => node.textContent), ['No fields – fill it in or delete it']);
});
