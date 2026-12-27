// Phone check 08.12.2026: in a 1:1 the call sheet showed a "Whole system" switch and an empty radio button beside the
// one agent who could be called. A private 1:1 has nothing to pick; a group chat keeps its switch and rows.
// The real CallSheet.tsx and its model run here (bundled with esbuild, in node:vm over a small DOM stand-in); what they
// only read from – store, rpc, the audio and engine lines – is stubbed.
// Owns: these assertions. Never: lays anything out or starts a call.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/store.ts': `import { signal } from '@preact/signals';
    const agents_ = [{ id: 'ag_ada', name: 'Ada', role: 'Builder' }, { id: 'ag_bo', name: 'Bo', role: 'Tester' }];
    export const accounts = signal([]); export const activity = signal([]); export const agents = signal(agents_);
    export const isMobile = signal(false); export const settings = signal({}); export const knownAgentMap = signal(new Map(agents_.map((a) => [a.id, a])));`,
  'lib/people.ts': `import { signal } from '@preact/signals'; export const peopleMap = signal(new Map()); export const peopleRead = signal(false); export const colleagues = () => []; export const personName = () => undefined;`,
  'lib/self-identity.ts': 'export const selfIdentity = () => undefined;',
  'lib/task-map.ts': `import { signal } from '@preact/signals'; export const taskViews = signal(new Map());`,
  'lib/back-layers.ts': 'export const addBackLayer = () => () => {};',
  'lib/panel.tsx': 'export const Panel = (props) => props.children;',
  'lib/popover.tsx': 'export const Popover = (props) => props.children;',
  'lib/router.ts': 'export const navigate = () => {};',
  'lib/toasts.ts': 'export const toastError = () => {};',
  'lib/ui.tsx': 'export const Icon = () => null;',
  'calls/AudioPicker.tsx': `export const AudioPicker = () => 'mic-line';`,
  'calls/EngineLine.tsx': `export const EngineLine = () => 'voice-line';`,
  'calls/Roster.tsx': 'export const Face = () => null;',
  'calls/call-live-store.ts': `export const demo = false; export const liveInChat = () => undefined; export const loadEngines = () => new Promise(() => {});
    export const pickedEngine = () => null; export const pickEngine = () => {}; export const startScoped = async () => undefined;`,
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { CallSheet } from './calls/CallSheet.tsx';` },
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

/** As much of the DOM as Preact's first render touches. */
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
  all(): Node[] { return this.childNodes.flatMap((child) => [child, ...child.all()]); }
}

/** The sheet of `chat`, rendered. */
function sheet(chat: unknown) {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), { body, createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data), addEventListener() {}, removeEventListener() {} });
  const context: Record<string, any> = { document, console, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  context.page.render(context.page.h(context.page.CallSheet, { open: true, onClose() {}, anchor: null, chat }), root);
  const all = root.all();
  const withClass = (name: string) => all.filter((node) => (node.attributes.class ?? '').split(' ').includes(name));
  return {
    title: withClass('call-sheet-head')[0]!.childNodes[0]!.textContent,
    main: withClass('call-main')[0]!.textContent.trim(),
    switches: all.filter((node) => node.attributes.role === 'switch').length,
    picks: all.filter((node) => node.attributes.role === 'checkbox').length,
    lists: withClass('call-members').length,
    text: root.textContent,
  };
}

const member = (memberId: string, kind = 'agent') => ({ memberId, kind });
const chat = (settings: object, ...ids: string[]) => ({ id: 'c1', title: 'Team', settings, members: [member('human', 'human'), ...ids.map((id) => member(id))] });

test('a private 1:1: "Call <name>", mic, voice and the button – no Whole system, no list, no radio', () => {
  const one = sheet(chat({ direct: true }, 'ag_ada'));
  assert.deepEqual([one.title, one.main, one.switches, one.picks, one.lists], ['Call Ada', 'Call Ada', 0, 0, 0]);
  assert.match(one.text, /mic-line/);
  assert.match(one.text, /voice-line/);
});

test('a group chat keeps the Whole system switch and a row to pick for each member', () => {
  const group = sheet(chat({}, 'ag_ada', 'ag_bo'));
  assert.deepEqual([group.main, group.switches, group.picks, group.lists], ['Call everyone here', 1, 2, 1]);
});
