// The one fixed area (lib/panel.tsx): what opens lands in the shell's host, the newest one shows, Back and Escape
// close the top one, and a form's buttons sit in the panel's foot. The real panel.tsx runs here (bundled with
// esbuild, in node:vm over a small DOM stand-in).
// Owns: these assertions. Never: lays anything out.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact';
    export { Panel, PanelActions, PanelHost, panelOpen } from './lib/panel.tsx'; export { layers } from './lib/back-layers.ts';` },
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
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  attributes: Record<string, string> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  localName: string;
  data: string;
  nodeType: number;
  constructor(localName: string, data = '') { this.localName = localName; this.data = data; this.nodeType = localName === '#text' ? 3 : 1; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get isConnected() { return true; }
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
  addEventListener() {}
  removeEventListener() {}
  contains(other: unknown): boolean { return other === this || this.childNodes.some((child) => child.contains(other)); }
  querySelector() { return null; }
  focus() {}
  all(): Node[] { return this.childNodes.flatMap((child) => [child, ...child.all()]); }
  having(name: string) { return this.all().filter((node) => (node.attributes.class ?? node.attributes.className ?? '').split(' ').includes(name)); }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

function area() {
  const body = new Node('body');
  const keys: ((event: unknown) => void)[] = [];
  const document = Object.assign(new Node('#document'), { body, activeElement: body,
    createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name),
    createTextNode: (data: string) => new Node('#text', data),
    addEventListener(type: string, run: (event: unknown) => void) { if (type === 'keydown') keys.push(run); } });
  const context: Record<string, any> = { document, console, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  const { h, render, Panel, PanelActions, PanelHost, panelOpen, layers } = context.page;
  const open: string[] = [];
  const show = () => render(h('div', null,
    h(PanelHost, null),
    ...open.map((title) => h(Panel, { key: title, open: true, title, width: title === 'Wide' ? 720 : undefined,
      onClose: () => { open.splice(open.indexOf(title), 1); show(); } },
      h('p', null, `body of ${title}`), h(PanelActions, null, h('button', null, `Save ${title}`)))),
  ), root);
  show();
  return {
    host: () => root.having('panel-host')[0]!,
    titles: () => root.having('panel-view').map((panel) => panel.attributes['aria-label']),
    async openPanel(title: string) { open.push(title); show(); await settle(); },
    async escape() { keys.forEach((run) => run({ key: 'Escape', defaultPrevented: false, preventDefault() {} })); await settle(); },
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