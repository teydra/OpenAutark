// The one fixed area (lib/panel.tsx): what opens lands in the shell's host, the newest one shows, Back and Escape
// close the top one, the focus goes back to where it was, and a form's buttons sit in the panel's foot. The real
// panel.tsx runs here (bundled with esbuild, in node:vm over a small DOM stand-in).
// Owns: these assertions. Never: lays anything out.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { signal } from '@preact/signals';
    export { Panel, PanelActions, PanelHost, panelOpen } from './lib/panel.tsx'; export { Menu } from './lib/popover.tsx'; export { layers } from './lib/back-layers.ts';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /(back-layers\.ts|icons\.tsx)$/ }, (args) => ({ path: path.basename(args.path), namespace: 'stub' }));
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', contents: args.path === 'back-layers.ts'
        ? 'export const layers = []; export const addBackLayer = (layer) => { layers.push(layer); return () => {}; };'
        : 'export const Icon = () => null;' }));
    },
  }],
});

/** As much of the DOM as these renders touch. */
class Node {
  /** Who has the focus; as in a browser it is gone when its element leaves the page. */
  static focused: Node | null = null;
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  localName: string;
  data: string;
  nodeType: number;
  constructor(localName: string, data = '') { this.localName = localName; this.data = data; this.nodeType = localName === '#text' ? 3 : 1; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get isConnected(): boolean { return this.localName === 'body' || !!this.parentNode?.isConnected; }
  get textContent(): string { return this.nodeType === 3 ? String(this.data) : this.childNodes.map((child) => child.textContent).join(''); }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : -1;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child: Node) { return this.insertBefore(child, null); }
  removeChild(child: Node) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    if (child.contains(Node.focused)) Node.focused = null;
    return child;
  }
  setAttribute(name: string, value: unknown) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener() {}
  removeEventListener() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  contains(other: unknown): boolean { return other === this || this.childNodes.some((child) => child.contains(other)); }
  querySelector() { return null; }
  focus() { if (this.isConnected) Node.focused = this; }
  all(): Node[] { return this.childNodes.flatMap((child) => [child, ...child.all()]); }
  having(name: string) { return this.all().filter((node) => (node.attributes.class ?? node.attributes.className ?? '').split(' ').includes(name)); }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

function area() {
  const body = new Node('body');
  const keys: { run: (event: unknown) => void; first: boolean }[] = [];
  Node.focused = null;
  const document = Object.assign(new Node('#document'), { body,
    createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name),
    createTextNode: (data: string) => new Node('#text', data),
    addEventListener(type: string, run: (event: unknown) => void, first = false) { if (type === 'keydown') keys.push({ run, first }); },
    removeEventListener(type: string, run: (event: unknown) => void) { const at = type === 'keydown' ? keys.findIndex((key) => key.run === run) : -1; if (at >= 0) keys.splice(at, 1); } });
  Object.defineProperty(document, 'activeElement', { get: () => Node.focused ?? body });
  const context: Record<string, any> = { document, console, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout, innerWidth: 800, innerHeight: 600 };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  const { h, render, signal, Panel, PanelActions, PanelHost, Menu, panelOpen, layers } = context.page;
  const open: string[] = [];
  const requests = new Map<string, object>();
  /** Two views that keep their own state, as search and the panel its entry opens do. */
  const search = signal(false);
  const found = signal(false);
  const menu = signal(false);
  const opener = body.appendChild(new Node('button'));
  const Rows = () => h(Menu, { anchor: opener, open: menu.value, onClose: () => { menu.value = false; }, label: 'Rows', sections: [] });
  const View = ({ of, title }: { of: { value: boolean }; title: string }) => h(Panel, { open: of.value, title, onClose: () => { of.value = false; } });
  const show = () => render(h('div', null,
    h(PanelHost, null), h(View, { of: search, title: 'Search' }), h(View, { of: found, title: 'Found' }), h(Rows, null),
    ...open.map((title) => h(Panel, { key: title, open: true, title, raiseOn: requests.get(title), width: title === 'Wide' ? 720 : undefined,
      onClose: () => { open.splice(open.indexOf(title), 1); show(); } },
      h('p', null, `body of ${title}`), h(PanelActions, null, h('button', null, `Save ${title}`)))),
  ), root);
  show();
  return {
    search, found, menu,
    menus: () => body.having('menu').length,
    field: () => body.appendChild(new Node('textarea')),
    focused: () => Node.focused?.attributes['aria-label'] ?? Node.focused?.localName ?? 'nobody',
    host: () => root.having('panel-host')[0]!,
    titles: () => root.having('panel-view').map((panel) => panel.attributes['aria-label']),
    async openPanel(title: string) { open.push(title); show(); await settle(); },
    async showAgain(title: string) { requests.set(title, {}); show(); await settle(); },
    /** As a browser sends it: the capturing listeners first, and none after one that keeps the key. */
    async escape() {
      let kept = false;
      const event = { key: 'Escape', defaultPrevented: false, preventDefault() { event.defaultPrevented = true; }, stopPropagation() { kept = true; } };
      for (const { run } of [...keys].sort((a, b) => Number(b.first) - Number(a.first))) if (!kept) run(event);
      await settle();
    },
    async back() { layers[0].close(); await settle(); },
    isOpen: () => panelOpen.value as boolean,
    hasBack: () => layers[0].open() as boolean,
  };
}

test('panels land in the one host, newest last; Escape and Back close the top one only', async () => {
  const page = area();
  await settle();
  assert.equal(page.isOpen(), false);
  await page.openPanel('First');
  await page.openPanel('Second');
  assert.deepEqual(page.titles(), ['First', 'Second']);
  assert.equal(page.host().having('panel-view').length, 2);
  assert.deepEqual([page.isOpen(), page.hasBack()], [true, true]);
  await page.escape();
  assert.deepEqual(page.titles(), ['First']);
  await page.back();
  assert.deepEqual(page.titles(), []);
  assert.deepEqual([page.isOpen(), page.hasBack()], [false, false]);
});

test('a form\u2019s buttons sit in the panel\u2019s foot, and a wide panel widens the host', async () => {
  const page = area();
  await settle();
  await page.openPanel('Form');
  const panel = page.host().having('panel-view')[0]!;
  assert.match(panel.having('dialog-footer')[0]!.textContent, /Save Form/);
  assert.doesNotMatch(panel.having('dialog-content')[0]!.textContent, /Save Form/);
  assert.doesNotMatch(page.host().attributes.class ?? '', /wide/);
  await page.openPanel('Wide');
  assert.match(page.host().attributes.class ?? '', /wide/);
});

test('asking again brings that same panel and its footer forward; Back closes it and restores the new opener', async () => {
  const page = area();
  await settle();
  await page.openPanel('Wide');
  const first = page.host().having('panel-view')[0]!;
  await page.openPanel('Second');
  const field = page.field();
  field.focus();
  await page.showAgain('Wide');
  assert.deepEqual(page.titles(), ['Second', 'Wide']);
  assert.equal(page.host().having('panel-view')[1], first);
  assert.match(first.having('dialog-footer')[0]!.textContent, /Save Wide/);
  assert.match(page.host().attributes.class ?? '', /wide/);
  assert.equal(page.focused(), 'Wide');
  await page.back();
  assert.deepEqual(page.titles(), ['Second']);
  assert.equal(Node.focused, field);
  assert.doesNotMatch(page.host().attributes.class ?? '', /wide/);
});

test('the focus goes back to where it was, also when the panel was opened from search', async () => {
  for (const order of ['search closes first', 'the panel opens first']) {
    const page = area();
    await settle();
    page.field().focus();
    page.search.value = true;
    await settle();
    assert.equal(page.focused(), 'Search');
    if (order === 'search closes first') { page.search.value = false; page.found.value = true; } else { page.found.value = true; page.search.value = false; }
    await settle();
    assert.deepEqual([page.titles(), page.focused()], [['Found'], 'Found'], order);
    await page.escape();
    assert.deepEqual([page.titles(), page.focused()], [[], 'textarea'], order);
  }
});

test('a panel opened from another one gives the focus back to it, or past it when it is gone', async () => {
  const page = area();
  await settle();
  page.field().focus();
  page.search.value = true;
  await settle();
  page.found.value = true;
  await settle();
  await page.escape();
  assert.deepEqual([page.titles(), page.focused()], [['Search'], 'Search']);
  page.found.value = true;
  await settle();
  page.search.value = false;
  await settle();
  assert.equal(page.focused(), 'Found', 'the one under it closes without taking the focus');
  await page.escape();
  assert.equal(page.focused(), 'textarea');
});

test('Escape right after a menu row opened a panel closes the panel, though the closed menu has not stopped listening', async () => {
  const page = area();
  await settle();
  page.menu.value = true;
  await settle();
  assert.equal(page.menus(), 1);
  page.menu.value = false; // what a row does: its menu closes, its panel opens
  page.found.value = true;
  for (let step = 0; step < 20; step++) await Promise.resolve(); // rendered, but no frame yet: effects are cleaned up after one
  assert.deepEqual([page.menus(), page.titles(), page.focused()], [0, ['Found'], 'Found']);
  await page.escape();
  assert.deepEqual(page.titles(), []);
  page.menu.value = true;
  await settle();
  await page.escape();
  assert.equal(page.menus(), 0, 'an open menu still closes');
});
