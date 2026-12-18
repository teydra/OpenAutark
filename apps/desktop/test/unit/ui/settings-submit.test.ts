// A settings form's one submit path (settings/controls.tsx useSubmit + FormFoot), checked on two real forms: "Add CalDAV
// account" (a password field) and "Use your own Microsoft app" (an inline form with Cancel). A second click while the
// first submit runs sends nothing; a rejected submit shows its error, empties the password and keeps the other fields;
// a retry goes through; Cancel closes without saving. The real calendar-sources.tsx runs here (bundled with esbuild,
// in node:vm over a small DOM stand-in); rpc and settings are stubs that record each call.
// Owns: these assertions. Never: talks to a runtime.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const REAL = /(settings[\\/](calendar-sources|controls|calendar-model)\.tsx?|lib[\\/](ui|dialog|panel)\.tsx)$/;
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { call: (method, params) => globalThis.answer(method, params) };
    export const errorText = (cause) => cause instanceof Error ? cause.message : String(cause);`,
  'store.ts': `export const settings = { value: { calendar: {} } };
    export const updateSettings = (patch) => globalThis.answer('settings', patch);`,
  'session.ts': 'export const can = () => true; export const canEditOwnerSettings = () => true; export const settingsLockNote = () => "";',
};
/** Everything else under src/ui: each name the real file exports, as a function that does nothing. */
const nothing = (file: string) => [...new Set([...readFileSync(file, 'utf8')
  .matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]))]
  .map((name) => `export const ${name} = () => undefined;`).join('\n');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact';
    export { AddCaldav, OwnMicrosoftApp } from './settings/calendar-sources.tsx';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const full = path.resolve(args.resolveDir, args.path);
        if (!full.startsWith(UI) || REAL.test(full)) return undefined;
        return { path: full, namespace: 'stub' };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', contents: STUBS[path.basename(args.path)] ?? nothing(args.path) }));
    },
  }],
});

type Listener = { type: string; run: (event: unknown) => void };

/** As much of the DOM as these renders touch, with the listeners Preact attaches. */
class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  attributes: Record<string, string> = {};
  listeners: Record<string, Listener> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  localName: string;
  data: string;
  nodeType: number;
  value?: string;
  style: Record<string, string> = {};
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
  addEventListener(type: string, run: (event: unknown) => void) { this.listeners[type.toLowerCase()] = { type, run }; }
  removeEventListener(type: string) { delete this.listeners[type.toLowerCase()]; }
  contains(other: unknown): boolean { return other === this || this.childNodes.some((child) => child.contains(other)); }
  querySelector() { return null; }
  focus() {}
  all(): Node[] { return this.childNodes.flatMap((child) => [child, ...child.all()]); }
  fire(type: string, extra: Record<string, unknown> = {}) {
    const listener = this.listeners[type];
    assert.ok(listener, `no ${type} listener on <${this.localName}>`);
    listener.run.call(this, { type: listener.type, currentTarget: this, target: this, preventDefault() {}, stopPropagation() {}, ...extra });
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** One form on its own page; `answer` decides what each rpc / settings call returns, `calls` records them. */
function page(form: 'AddCaldav' | 'OwnMicrosoftApp') {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), { body, activeElement: body,
    createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name),
    createTextNode: (data: string) => new Node('#text', data) });
  const calls: [string, unknown][] = [];
  const pending: { resolve: () => void; reject: (cause: Error) => void }[] = [];
  const context: Record<string, any> = { document, console, URL, setTimeout, clearTimeout, queueMicrotask,
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    answer: (method: string, params: unknown) => { calls.push([method, params]); return new Promise<void>((resolve, reject) => pending.push({ resolve, reject })); } };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  let added = 0;
  const { h, render } = context.page;
  render(h(context.page[form], { onAdded: () => { added += 1; } }), root);
  const field = (label: string) => root.all().find((node) => node.attributes['aria-label'] === label || node.attributes.id === label)!;
  const button = (text: string) => root.all().filter((node) => node.localName === 'button').find((node) => node.textContent.trim() === text)!;
  return {
    calls, added: () => added, field, button,
    text: () => root.textContent,
    value: (label: string) => field(label).value ?? field(label).attributes.value ?? '',
    async type(label: string, text: string) { const input = field(label); input.value = text; input.fire('input'); await settle(); },
    async click(text: string) { button(text).fire('click'); await settle(); },
    async settle(outcome: 'ok' | Error) { const next = pending.shift()!; if (outcome === 'ok') next.resolve(); else next.reject(outcome); await settle(); },
  };
}

test('Add CalDAV: one submit at a time; a rejection shows its error, empties the password, keeps the rest; a retry goes through', async () => {
  const form = page('AddCaldav');
  await form.type('CalDAV address', 'me@icloud.com');
  await form.type('App password', 'abcd-efgh-ijkl-mnop');
  await form.type('Server (optional)', 'https://caldav.icloud.com');
  const add = form.button('Add');
  add.fire('click'); add.fire('click'); // the second click lands before the first one rendered busy
  await settle();
  assert.equal(form.calls.length, 1, 'a double submit sends once');
  assert.equal(form.button('Adding…').attributes.disabled, 'true');
  await form.settle(new Error('The server refused this app password'));
  assert.match(form.text(), /The server refused this app password/);
  assert.equal(form.value('App password'), '');
  assert.equal(form.value('CalDAV address'), 'me@icloud.com');
  assert.equal(form.value('Server (optional)'), 'https://caldav.icloud.com');
  assert.equal(form.added(), 0);

  await form.type('App password', 'right-password');
  await form.click('Add');
  assert.equal(form.calls.length, 2, 'the retry is sent');
  assert.equal(JSON.stringify(form.calls[1]), JSON.stringify(['calendar.addCaldav', { address: 'me@icloud.com', password: 'right-password', server: 'https://caldav.icloud.com' }]));
  await form.settle('ok');
  assert.doesNotMatch(form.text(), /refused/);
  assert.deepEqual([form.value('CalDAV address'), form.value('App password'), form.value('Server (optional)')], ['', '', '']);
  assert.equal(form.added(), 1);
});

test('Own Microsoft app: a rejected save keeps the form and its error, Cancel closes without saving, a retry saves and closes', async () => {
  const form = page('OwnMicrosoftApp');
  const ID = '12345678-1234-1234-1234-123456789abc';
  await form.click('Set up');
  await form.type('calendar-ms-client-id', ID);
  const save = form.button('Save');
  save.fire('click'); save.fire('click');
  await settle();
  assert.equal(form.calls.length, 1, 'a double submit saves once');
  await form.settle(new Error('Settings could not be written'));
  assert.match(form.text(), /Settings could not be written/);
  assert.equal(form.value('calendar-ms-client-id'), ID, 'what was typed stays');

  await form.click('Cancel');
  assert.equal(form.field('calendar-ms-client-id'), undefined, 'Cancel closes the form');
  assert.equal(form.calls.length, 1, 'Cancel saves nothing');

  await form.click('Set up');
  assert.doesNotMatch(form.text(), /could not be written/, 'a new start forgets the old error');
  await form.type('calendar-ms-client-id', ID);
  await form.click('Save');
  assert.equal(JSON.stringify(form.calls[1]), JSON.stringify(['settings', { calendar: { microsoftClientId: ID } }]));
  await form.settle('ok');
  assert.equal(form.field('calendar-ms-client-id'), undefined, 'a saved form closes');
});
