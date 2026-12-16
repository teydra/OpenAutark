// The PC sidebar's top row with the floating bubble (owner 01.12.2026): the bubble icon top left, left of the title, the
// sidebar toggle right beside it – no longer at the row's end. And the icon's drag (owner 26.11.2026): lifted on the
// icon's own place the bubble parks, anywhere else it stays where it was let go; a plain click brings it back.
// The real Sidebar.tsx, lib/header.tsx and DesktopBubbleHandle.tsx run here (bundled with esbuild, in node:vm over a
// small DOM stand-in); store, the bridge to main and the frame's buttons are stubbed. Main's side: float-bar.test.ts.
// Owns: these assertions. Never: lays anything out (the widths are read from header.css as text).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/store.ts': 'export const updatePreferences = async () => {}; export const preferences = { value: { sidebarOpen: true } };',
  'shell/ColumnResize.tsx': 'export const ColumnResize = () => null;',
  'shell/WindowBar.tsx': `import { h } from 'preact'; export const SidebarToggle = () => h('button', { class: 'icon-button sidebar-toggle' });`,
  'lib/context-menu.tsx': 'export const useContextMenu = () => ({});',
  'pwa/bubble-handle.tsx': 'export const bubbleLead = () => undefined;',
  'lib/ui.tsx': `import { h } from 'preact';
    export const IconButton = (props) => h('button', { class: 'icon-button ' + (props.class ?? ''), 'aria-label': props.label });
    export const Menu = () => null; export const Spinner = () => null;`,
  'lib/platform.ts': `export const sent = []; export const homes = [];
    export const bridge = { bubbleHandle: (step) => sent.push(step), bubbleHome: (at) => homes.push(at), bubbleState: () => new Promise(() => {}), onBubbleState: () => {} };`,
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `export { h, render } from 'preact'; export { act } from 'preact/test-utils';
      export { Sidebar } from './shell/Sidebar.tsx'; export { desktopBubble } from './shell/DesktopBubbleHandle.tsx';
      export { sent, homes } from './lib/platform.ts';`,
  },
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

interface Fired { type: string; target: Node; currentTarget?: Node; button: number; isPrimary: boolean; pointerId: number; clientX: number; clientY: number; detail: number }

/** As much of the DOM as Preact and these components touch. */
class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  handlers: Array<{ type: string; run: (event: Fired) => void }> = [];
  attributes: Record<string, string> = {};
  style = { setProperty() {} };
  rect = { left: 0, top: 0, width: 0, height: 0 };
  data: string;
  localName: string;
  nodeType: number;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  constructor(localName: string, data = '') { this.localName = localName; this.data = data; this.nodeType = localName === '#text' ? 3 : 1; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get parentElement() { return this.parentNode; }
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
  addEventListener(type: string, run: (event: Fired) => void) { this.handlers.push({ type, run }); }
  removeEventListener(type: string, run: (event: Fired) => void) { this.handlers = this.handlers.filter((h) => h.type !== type || h.run !== run); }
  setPointerCapture() {}
  getBoundingClientRect() { return this.rect; }
  /** Every element below this one that carries `name` among its classes, in document order. */
  byClass(name: string): Node[] {
    return this.childNodes.flatMap((child) => [...((child.attributes.class ?? '').split(' ').includes(name) ? [child] : []), ...child.byClass(name)]);
  }
}
// Preact takes an event's lower-case name when the element knows it.
for (const type of ['click', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
  Object.defineProperty(Node.prototype, `on${type}`, { value: null, writable: true });
}

function open(available: boolean) {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), {
    body, createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data),
  });
  const timers: Array<ReturnType<typeof setInterval>> = [];
  const listeners: Array<{ type: string; run: () => void }> = [];
  const context: Record<string, any> = {
    document, console, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    setInterval: (run: () => void, ms: number) => { const t = setInterval(run, ms); t.unref?.(); timers.push(t); return t; }, clearInterval,
    addEventListener: (type: string, run: () => void) => listeners.push({ type, run }),
    removeEventListener: (type: string, run: () => void) => { const at = listeners.findIndex((l) => l.type === type && l.run === run); if (at >= 0) listeners.splice(at, 1); },
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const page = context.page;
  page.desktopBubble.value = { available, out: false };
  const root = body.appendChild(new Node('div'));
  const view = { key: 'chats', body: null, header: () => ({ title: 'Chats', cells: [{ id: 'add', icon: 'plus', label: 'New chat' }] }) };
  page.act(() => page.render(page.h(page.Sidebar, { view, width: 288, onLiveWidth: () => {} }), root));
  const fire = (target: Node, type: string, at: { x: number; y: number }, detail = 1, pointerId = 1) => {
    const event: Fired = { type, target, button: 0, isPrimary: true, pointerId, clientX: at.x, clientY: at.y, detail };
    page.act(() => { for (const handler of target.handlers.filter((h) => h.type === type)) { event.currentTarget = target; handler.run.call(target, event); } });
  };
  const resize = () => page.act(() => { for (const l of listeners.filter((l) => l.type === 'resize')) l.run(); });
  const unmount = () => { page.act(() => page.render(null, root)); for (const t of timers) clearInterval(t); };
  return { page, body, fire, resize, unmount };
}

// 15.12.2026: main snaps the floating dot onto this icon, so the icon tells main where its middle is (and when it is gone).
test('the icon tells main where its middle is, again when the window changes, and null when it is gone', () => {
  const { page, body, resize, unmount } = open(true);
  const handle = body.byClass('desktop-bubble-handle')[0]!;
  assert.deepEqual([...page.homes], [null], 'not laid out yet: no place');
  handle.rect = { left: 12, top: 2, width: 44, height: 44 };
  resize();
  assert.equal(JSON.stringify(page.homes.at(-1)), '{"x":34,"y":24}');
  const told = page.homes.length;
  resize();
  assert.equal(page.homes.length, told, 'the same place is told once');
  unmount();
  assert.equal(page.homes.at(-1), null, 'gone with the icon');
});

test('PC with the bubble: the sidebar toggle sits right beside the bubble icon, left of the title, not at the row\'s end', () => {
  const { body } = open(true);
  const header = body.byClass('frame-header')[0]!;
  assert.ok(header.attributes.class!.split(' ').includes('has-lead-pair'));
  const [lead, title] = header.childNodes;
  assert.equal(lead!.attributes['data-cell'], 'bubble');
  assert.ok(title!.attributes.class!.includes('frame-header-title'), 'the title comes after the lead');
  const inLead = [...lead!.byClass('desktop-bubble-handle'), ...lead!.byClass('sidebar-toggle')];
  assert.equal(inLead.length, 2, 'the icon and the toggle are both in the lead');
  const pair = lead!.byClass('sidebar-lead-pair')[0]!;
  assert.ok(pair.childNodes[0]!.attributes.class!.includes('desktop-bubble-handle'), 'the icon first');
  assert.equal(pair.childNodes[1]!.attributes['data-cell'], 'sidebar-toggle', 'the toggle right after it');
  const end = header.byClass('frame-header-end')[0]!;
  assert.equal(end.byClass('sidebar-toggle').length, 0, 'no toggle at the end');
  assert.deepEqual(end.childNodes.map((cell) => cell.attributes['data-cell']), ['add'], 'the view\'s own cells stay');
});

test('PC without the bubble: the sidebar row is as before (no lead pair, the rail keeps the toggle)', () => {
  const { body } = open(false);
  const header = body.byClass('frame-header')[0]!;
  assert.ok(!header.attributes.class!.split(' ').includes('has-lead-pair'));
  assert.equal(body.byClass('desktop-bubble-handle').length + body.byClass('sidebar-toggle').length, 0);
});

test('the lead track holds the 44 px icon, a 4 px gap and the 32 px toggle; other rows keep their 36 px lead', () => {
  const css = readFileSync(path.join(UI, 'styles/header.css'), 'utf8');
  const lead = Number(/\.frame-header\.has-lead-pair \{ --lead-w: (\d+)px; \}/.exec(css)?.[1]);
  assert.ok(lead >= 44 + 4 + 32, `lead track ${lead}px`);
  assert.match(css, /\.frame-header\.has-lead \{ grid-template-columns: var\(--lead-w, 36px\)/);
  assert.match(css, /\.sidebar-lead-pair \{[^}]*grid-template-columns: 44px 32px; column-gap: 4px;/);
});

test('the icon: a drag lifted on its own place parks the bubble, lifted elsewhere drops it; a plain click brings it back', () => {
  const { page, body, fire } = open(true);
  const handle = body.byClass('desktop-bubble-handle')[0]!;
  handle.rect = { left: 12, top: 2, width: 44, height: 44 }; // middle (34, 24)
  const drag = (to: { x: number; y: number }) => {
    fire(handle, 'pointerdown', { x: 34, y: 24 });
    fire(handle, 'pointermove', { x: 34, y: 120 });
    fire(handle, 'pointermove', { x: to.x, y: to.y });
    fire(handle, 'pointerup', to);
    fire(handle, 'click', to);
  };
  drag({ x: 40, y: 30 });
  assert.deepEqual([...page.sent], ['pull', 'move', 'park'], 'back on the icon: parked, and the drag\'s click is no press');
  page.sent.length = 0;
  drag({ x: 34 + 30, y: 24 });
  assert.deepEqual([...page.sent], ['pull', 'move', 'drop'], '30 px off the middle: it stays where it was let go');
  page.sent.length = 0;
  fire(handle, 'pointerdown', { x: 34, y: 24 });
  fire(handle, 'pointermove', { x: 36, y: 26 }); // under 5 px: no pull
  fire(handle, 'pointerup', { x: 36, y: 26 });
  fire(handle, 'click', { x: 36, y: 26 });
  assert.deepEqual([...page.sent], ['press']);
});

test('only the grabbing pointer can finish a drag; lost capture drops instead of parking', () => {
  const { page, body, fire, unmount } = open(true);
  const handle = body.byClass('desktop-bubble-handle')[0]!;
  handle.rect = { left: 12, top: 2, width: 44, height: 44 };
  const home = { x: 34, y: 24 };
  fire(handle, 'pointerdown', home);
  fire(handle, 'pointermove', { x: 34, y: 120 });
  fire(handle, 'pointerup', home, 1, 2);
  assert.deepEqual([...page.sent], ['pull']);
  fire(handle, 'lostpointercapture', home);
  fire(handle, 'pointerup', home);
  unmount();
  assert.deepEqual([...page.sent], ['pull', 'drop']);
});
