// wf.call, the whole way inside the window: the helper every dashboard gets (ui/sandbox/wf.ts) and the frame around it
// (ui/workspace/PageFrame.tsx) run for real, each in its own node:vm, and speak through a stand-in of postMessage. The way
// is the same in the PC's window, a browser and the phone app: all three put this helper into the document and this frame
// around it. What the frame's owner does with a call is in plugins-dashboard.test.ts.
// Owns: these assertions. Never: a runtime, or a plugin's code.

import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { build, test } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { page: { call: async (method, params) => ({ method, params }), on: () => () => {} } };
    export const errorText = (cause) => cause instanceof Error || cause?.message ? cause.message : String(cause);`,
  'app-tools.ts': 'export const hostContext = () => ({ theme: "light" });',
  'host.ts': 'export const theme = { value: "light" };',
  'frame-click.ts': 'export const watchFrameClicks = () => ({ clicked: () => false, stop() {} });',
};
const bundled = async (contents: string) => (await build({
  stdin: { resolveDir: UI, loader: 'ts', contents }, bundle: true, write: false, format: 'iife', globalName: 'out', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /(lib\/rpc|blocks\/app-tools|blocks\/host|\/frame-click)\.ts$/ }, (args) => ({ path: path.basename(args.path), namespace: 'stub' }));
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', contents: STUBS[args.path]! }));
    },
  }],
})).outputFiles[0]!.text;
const frameCode = await bundled("export { h, render } from 'preact'; export { PageFrame } from './workspace/PageFrame.tsx';");
const helperCode = await bundled("import './sandbox/wf.ts';");

interface Wf { ready: Promise<unknown>; call(name: string, input?: unknown): Promise<unknown>; rpc(method: string, params?: unknown): Promise<unknown> }

/** A view in its frame; `call`: what the frame's owner does with wf.call. */
async function view(call?: (name: string, input: unknown) => Promise<unknown>): Promise<Wf> {
  type Heard = (event: { source: unknown; data: unknown }) => void;
  const side = () => { const heard = new Set<Heard>(); return { heard, listen: (type: string, run: Heard) => { if (type === 'message') heard.add(run); } }; };
  const [app, inner] = [side(), side()];
  /** What postMessage does: a copy, later. */
  const pass = (to: Set<Heard>, source: () => unknown) => (data: unknown) => { const copy = structuredClone(JSON.parse(JSON.stringify(data))); setTimeout(() => { for (const run of to) run({ source: source(), data: copy }); }, 0); };
  interface End { postMessage(data: unknown): void }
  const frameWindow: End = { postMessage: pass(inner.heard, () => parent) };
  const parent: End = { postMessage: pass(app.heard, () => frameWindow) };

  const body = new Node('body');
  const element = (name: string) => Object.assign(new Node(name), { style: {}, ...(name === 'iframe' ? { contentWindow: frameWindow } : {}) });
  const outer: Record<string, unknown> = {
    document: Object.assign(new Node('#document'), tinyDocument, { body, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
    console, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    addEventListener: app.listen, removeEventListener: () => undefined,
  };
  outer.window = outer.self = outer;
  vm.runInNewContext(`${frameCode}\nglobalThis.out = out;`, outer);
  const { h, render, PageFrame } = outer.out as { h: (type: unknown, props: object) => unknown; render: (what: unknown, into: Node) => void; PageFrame: unknown };
  render(h(PageFrame, { src: 'x', title: 'Garden', state: { get: () => undefined, set: () => undefined }, openLink: async () => undefined, call }), body.appendChild(new Node('div')));
  await new Promise((resolve) => setTimeout(resolve, 60)); // its effects ran: it listens

  const rootElement = { style: { setProperty() {} }, dataset: {}, clientWidth: 300, getBoundingClientRect: () => ({ height: 10 }) };
  const inside: Record<string, unknown> = {
    document: { documentElement: rootElement, body: rootElement }, console, location: { href: 'about:srcdoc' }, parent,
    addEventListener: inner.listen, getComputedStyle: () => ({ overflowX: 'visible' }), ResizeObserver: class { observe() {} },
  };
  inside.window = inside;
  vm.runInNewContext(helperCode, inside);
  const { wf } = inside as unknown as { wf: Wf };
  await wf.ready;
  return wf;
}
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test('wf.call hands over the name and the input, and gives back the value as it is', async () => {
  const asked: unknown[][] = [];
  const wf = await view(async (...args) => { asked.push(args); return args[0] === 'nothing' ? null : { rain: [1, 0, 3] }; });
  assert.deepEqual(plain(await wf.call('rain', { days: 3 })), { rain: [1, 0, 3] });
  assert.equal(await wf.call('nothing'), null);
  assert.deepEqual(plain(asked), [['rain', { days: 3 }], ['nothing', null]], 'the view names no plugin');
});

test('a refusal reaches the view as an Error with the text the runtime gave', async () => {
  const wf = await view(() => Promise.reject(new Error('plugin.ts, line 12: days is not defined')));
  await assert.rejects(wf.call('rain'), { message: 'plugin.ts, line 12: days is not defined' });
});

test('a page has no code: wf.call says so and what has some, and wf.rpc goes on working', async () => {
  const wf = await view();
  await assert.rejects(wf.call('rain'), { message: "wf.call runs a method of a plugin's own code, and a page has none. A plugin with a dashboard and a plugin.ts has both." });
  assert.deepEqual(plain(await wf.rpc('tasks.list')), { method: 'tasks.list' });
});
