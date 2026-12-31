// The microphone and speaker menu of a call (ui/calls/AudioPicker.tsx) shows the choice this window goes by: a pick made here,
// also where the browser remembers nothing, and one made in another window. The real picker and the real choice
// (chat/call/audio-devices.ts) run in a tiny DOM; the menu around the rows is a plain list.
// Owns: these assertions. Never: a real device, call or layout.

import assert from 'node:assert/strict';
import path from 'node:path';
import type { TestContext } from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const stubs: Record<string, string> = {
  'lib/popover.tsx': `import { h } from 'preact';
    export const Popover = () => null;
    export const Menu = (props) => props.open ? h('ul', null, props.sections.filter((one) => one.title).flatMap((one) => one.items.map((item) =>
      h('li', { 'data-row': one.title + ': ' + item.label, 'data-on': String(!!item.checked), onClick: item.onSelect })))) : null;`,
  'lib/rpc.ts': 'export const rpc = { call: async () => ({ on: false }) };',
  'lib/router.ts': 'export const go = {};',
  'lib/toasts.ts': 'export const toastError = () => {};',
  'lib/ui.tsx': 'export const Icon = () => null;',
  'chat/call/call-view.ts': 'export const callShare = { value: undefined }; export const callShares = { value: [] }, shareReady = () => true, canShare = () => false, toggleShare = async () => {};',
  'chat/call/media-leg.ts': `import { rememberAudio } from './chat/call/audio-devices.ts';
    export const setInput = async (input) => { rememberAudio({ input }); }, setOutput = async (output) => { rememberAudio({ output }); };`,
  'calls/call-live-store.ts': 'export const runtimeNote = String;',
  'calls/phone-route.ts': 'export const phoneRoutes = { value: undefined }, askPhoneRoutes = () => {}, routeLabel = String, setPhoneRoute = () => {};',
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `import { h, render } from 'preact'; import { act } from 'preact/test-utils';
    import { AudioPicker } from './calls/AudioPicker.tsx';
    export const show = (root) => act(() => render(h(AudioPicker, {}), root));
    export const leave = (root) => act(() => render(null, root));` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const name = path.relative(UI, path.resolve(args.resolveDir, args.path)).split(path.sep).join('/');
        return name in stubs ? { path: name, namespace: 'stub' } : undefined;
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path]!, loader: 'js', resolveDir: UI }));
    },
  }],
});

interface Page { show(root: Node): Promise<void>; leave(root: Node): Promise<void> }
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done)); };

/** The picker on a computer with two microphones and a speaker; `localStorage`: what this browser remembers with. */
async function picker(t: TestContext, localStorage?: object) {
  const root = new Node('body');
  const windows = new EventTarget();
  const device = (kind: string, id: string) => ({ kind, deviceId: id, label: id });
  const navigator = { mediaDevices: { enumerateDevices: async () => [device('audioinput', 'headset'), device('audioinput', 'desk'), device('audiooutput', 'cable')] } };
  const HTMLMediaElement = class { setSinkId() { /* this browser can pick a speaker */ } };
  const document = { ...tinyDocument, createElementNS: (_: string, name: string) => Object.assign(new Node(name), { onclick: null }) };
  const context = vm.createContext({ document, navigator, HTMLMediaElement, localStorage, setTimeout, clearTimeout, queueMicrotask, console, addEventListener: windows.addEventListener.bind(windows) });
  vm.runInContext(bundle.outputFiles[0]!.text, context);
  const page = context.page as Page;
  await page.show(root);
  t.after(() => page.leave(root));
  const tap = async (node: Node) => { node.fire('click'); await settle(); };
  const rows = () => root.all('li');
  return {
    label: () => root.all('button')[0]!.textContent,
    menu: () => tap(root.all('button')[0]!),
    pick: (row: string) => tap(rows().find((one) => one.attributes['data-row'] === row)!),
    checked: () => rows().filter((one) => one.attributes['data-on'] === 'true').map((one) => one.attributes['data-row']),
    told: async () => { windows.dispatchEvent(Object.assign(new Event('storage'), { key: 'autark.callAudio' })); await settle(); },
  };
}

test('the picker shows what was picked here, also where the browser remembers nothing', async (t) => {
  const s = await picker(t);
  await s.menu();
  assert.deepEqual(s.checked(), ['Speaker: Default', 'Microphone: Default']);
  await s.pick('Microphone: desk');
  assert.equal(s.label(), 'Speaker: Default · Mic: desk');
  await s.menu();
  assert.deepEqual(s.checked(), ['Speaker: Default', 'Microphone: desk']);
});

test('the picker shows what another window picked: when it opens, and while it is open', async (t) => {
  const kept = new Map<string, string>();
  const elsewhere = (choice: object) => { kept.set('autark.callAudio', JSON.stringify(choice)); };
  const s = await picker(t, { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
  elsewhere({ input: 'headset' });
  await s.menu();
  assert.deepEqual(s.checked(), ['Speaker: Default', 'Microphone: headset']);
  elsewhere({ input: 'desk', output: 'cable' });
  await s.told();
  assert.deepEqual(s.checked(), ['Speaker: cable', 'Microphone: desk']);
  assert.equal(s.label(), 'Speaker: cable · Mic: desk');
});
