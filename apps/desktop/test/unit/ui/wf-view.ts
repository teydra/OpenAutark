// A view in its frame, for tests of what goes between the two: the helper every dashboard gets (ui/sandbox/wf.ts) and the
// frame around it (ui/workspace/PageFrame.tsx) run for real, each in its own node:vm, and speak through a stand-in of
// postMessage. The connection is a stand-in too.
// Owns: that fixture. Never: a test, or a runtime.

import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { page: { call: async (method, params) => ({ method, params }), on: () => () => {} }, ...globalThis.connection };
    export const errorText = (cause) => cause instanceof Error || cause?.message ? cause.message : String(cause);`,
  'session.ts': 'export const can = () => true;',
  'app-tools.ts': 'export const hostContext = () => ({ theme: "light" });',
  'host.ts': 'export const theme = { value: "light" };',
  'frame-click.ts': 'export const watchFrameClicks = () => ({ clicked: () => false, stop() {} });',
};
const bundled = async (contents: string) => (await build({
  stdin: { resolveDir: UI, loader: 'ts', contents }, bundle: true, write: false, format: 'iife', globalName: 'out', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /(\/rpc|\/session|blocks\/app-tools|blocks\/host|\/frame-click)\.ts$/ }, (args) => ({ path: path.basename(args.path), namespace: 'stub' }));
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', contents: STUBS[args.path]! }));
    },
  }],
})).outputFiles[0]!.text;
const frameCode = await bundled("export { h, render } from 'preact'; export { PageFrame } from './workspace/PageFrame.tsx'; export { liveState } from './plugins/live-state.ts';");
const helperCode = await bundled("import './sandbox/wf.ts';");

export interface Wf {
  ready: Promise<unknown>;
  call(name: string, input?: unknown): Promise<unknown>;
  rpc(method: string, params?: unknown): Promise<unknown>;
  settings(): Promise<unknown>;
  state: { get(): Promise<unknown>; set(value: unknown): Promise<unknown> };
  on(event: string, fn: (data: unknown) => void): void;
}
/** The window's connection, as far as a dashboard's state needs it. */
export interface Connection {
  call(method: string, params: { id: string; state?: unknown }): Promise<unknown>;
  on(event: string, fn: (data: { id: string }) => void): () => void;
  onOpen(fn: () => void): () => void;
}
export interface ViewSetup {
  /** What the frame's owner does with wf.call. */
  call?: (name: string, input: unknown) => Promise<unknown>;
  /** And with wf.settings; absent: a page, which has none. */
  settings?: () => Promise<unknown>;
  /** The state of this plugin over this connection; absent: a page that keeps nothing. */
  live?: { id: string; connection: Connection };
}

export async function view({ call, settings, live }: ViewSetup = {}): Promise<{ wf: Wf; close(): void }> {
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
    addEventListener: app.listen, removeEventListener: () => undefined, connection: live?.connection,
  };
  outer.window = outer.self = outer;
  vm.runInNewContext(`${frameCode}\nglobalThis.out = out;`, outer);
  const { h, render, PageFrame, liveState } = outer.out as { h: (type: unknown, props: object) => unknown; render: (what: unknown, into: Node) => void; PageFrame: unknown; liveState(id: string): object };
  const root = body.appendChild(new Node('div'));
  const state = live ? liveState(live.id) : { get: () => undefined, set: () => undefined };
  render(h(PageFrame, { src: 'x', title: 'Garden', state, openLink: async () => undefined, call, settings }), root);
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
  return { wf, close: () => render(null, root) };
}

/** A value of another vm context as one of this. */
export const plain = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
