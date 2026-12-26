// What a person sees first of plugins, drawn for real: the bar's button (the dashboard's icon, the plus once, or nothing), the
// explanation with its ways, and the dashboard's page as its list changes under it. The real plugins/* and the app's controls
// run here (bundled with esbuild, in node:vm over a small DOM stand-in); the connection, the session, the settings and the
// frame are stand-ins. The frame itself runs in test/ui/plugins-window.test.mjs.
// Owns: these assertions. Never: talks to a runtime.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { build, test } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const REAL = /(plugins[\\/][\w-]+\.tsx?|lib[\\/](ui|dialog|panel)\.tsx|lib[\\/](use-load|router)\.ts)$/;
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { call: (method, params) => globalThis.answer(method, params), on: (topic, run) => { globalThis.heard[topic] = run; return () => {}; }, onOpen: () => () => {} };
    export const errorText = (cause) => cause instanceof Error ? cause.message : String(cause);`,
  'store.ts': `import { signal } from '@preact/signals';
    export const settings = signal(globalThis.saved);
    export const route = signal({ view: 'tasks' });
    export const updateSettings = (patch) => { settings.value = { ...settings.value, plugins: { ...settings.value.plugins, ...patch.plugins } }; return globalThis.answer('settings.update', patch); };
    export const updatePreferences = (patch) => { settings.value = { ...settings.value, preferences: { ...settings.value.preferences, ...patch } }; return globalThis.answer('preferences', patch); };`,
  'session.ts': 'export const can = (method) => globalThis.may(method);',
  'platform.ts': `export const bridge = globalThis.shell; export const platform = 'desktop';`,
  'place.ts': `export const thePc = 'this PC';`,
  'set-up-with-ai.ts': 'export const setUpWithAi = (text) => globalThis.answer("ai", text);',
  'toasts.ts': 'export const pushToast = (toast) => globalThis.answer("toast", toast.title); export const toastError = (error, title) => globalThis.answer("toast", title);',
  'Rail.tsx': 'export const destinations = { tasks: { open: () => globalThis.answer("open", "tasks") } };',
  'rail-order.ts': `export const navOrder = { value: ['tasks'] };`,
  'first-run.ts': 'export const firstRunActive = () => globalThis.settingUp;',
  'PageFrame.tsx': `import { useState } from 'preact/hooks';
    export const PageFrame = (props) => { useState(() => { globalThis.loads += 1; }); globalThis.frames.push(props); return null; };`,
  'page-links.ts': 'export const openFromPage = (url) => globalThis.answer("website", url);',
};
/** Everything else under src/ui: each name the real file exports, as a function that does nothing. */
const nothing = (file: string) => [...new Set([...readFileSync(file, 'utf8')
  .matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]))]
  .map((name) => `export const ${name} = () => undefined;`).join('\n');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact';
    export { RailDashboard, TabDashboard, barTabs } from './plugins/BarIcon.tsx';
    export { DashboardView, dashboardTitle } from './plugins/DashboardView.tsx';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const full = path.resolve(args.resolveDir, args.path);
        return !full.startsWith(UI) || REAL.test(full) ? undefined : { path: full, namespace: 'stub' };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', resolveDir: UI, contents: STUBS[path.basename(args.path)] ?? nothing(args.path) }));
    },
  }],
});

const plugin = (id: string, more: Partial<PluginInfo> = {}): PluginInfo => ({
  id, title: id[0]!.toUpperCase() + id.slice(1), path: `C:\\Autark\\plugins\\${id}`, dashboard: 'index.html', paused: false, internet: false, createdAt: 1, updatedAt: 1, ...more,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const element = (name: string) => Object.assign(new Node(name), { style: {} });

interface Frame { src: string; title: string; call(name: string, input: unknown): Promise<unknown>; openLink(url: string, clicked: boolean): Promise<void>; onError(text: string): void; onReady(): void }
interface Setup {
  /** Absent: no answer yet. */
  list?: PluginInfo[];
  /** Why the list cannot be read. */
  broken?: string;
  saved?: { showDashboard?: boolean; dashboard?: string; paused?: string[] };
  seen?: boolean;
  not?: string[];
  phone?: boolean;
  settingUp?: boolean;
  /** The chosen folder has a program. */
  program?: boolean;
  secure?: boolean;
}

async function open(setup: Setup = {}) {
  const calls: [string, unknown][] = [];
  const frames: Frame[] = [];
  const body = new Node('body');
  const context: Record<string, unknown> = {
    document: Object.assign(new Node('#document'), tinyDocument, { body, activeElement: body, querySelector: () => null, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
    console, URL, URLSearchParams, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    navigator: {}, Image: class {},
    location: { hash: '', href: 'http://localhost/', origin: 'http://localhost' },
    saved: { preferences: { pluginsIntroSeen: setup.seen }, plugins: setup.saved, ...(setup.secure ? { security: { mode: 'secure' } } : {}) }, heard: {}, frames, loads: 0, settingUp: setup.settingUp === true,
    may: (method: string) => !setup.not?.includes(method),
    shell: setup.phone ? undefined : { files: { pickFolder: async () => 'D:\\given' } },
    answer: async (method: string, params: unknown) => {
      if (method === 'plugins.list') {
        if (setup.broken) throw new Error(setup.broken);
        return setup.list ?? new Promise(() => {});
      }
      calls.push([method, params]);
      if (method === 'plugins.add' && setup.program && !(params as { program?: boolean }).program) return { program: 'plugin.ts' };
      if (method === 'plugins.add') { setup.list = [...setup.list!, plugin('given', { createdAt: 5 })]; return { id: 'given' }; }
      return method === 'plugins.call' ? { value: 4 } : undefined;
    },
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const { h, render, RailDashboard, TabDashboard, DashboardView, barTabs, dashboardTitle } = context.page as {
    h: (type: unknown, props: null) => unknown; render: (what: unknown, into: Node) => void; barTabs(): number; dashboardTitle(): string;
  } & Record<'RailDashboard' | 'TabDashboard' | 'DashboardView', unknown>;
  const [rail, tab, view] = [RailDashboard, TabDashboard, DashboardView].map((part) => {
    const root = body.appendChild(new Node('div'));
    render(h(part, null), root);
    return root;
  }) as [Node, Node, Node];
  const heard = context.heard as Record<string, (event: object) => void>;
  for (let tries = 0; !heard['plugins.updated'] && tries < 100; tries += 1) await settle(); // a busy PC
  await settle();
  const names = (root: Node) => root.all('button').map((button) => button.attributes['aria-label'] ?? button.textContent.trim());
  return {
    calls: () => JSON.parse(JSON.stringify(calls)) as unknown, frames, loads: () => context.loads, barTabs, title: dashboardTitle,
    bar: () => ({ rail: names(rail), tab: names(tab) }), tabText: () => tab.textContent,
    text: () => view.textContent, buttons: () => names(view),
    async click(label: string) {
      const button = view.all('button').find((one) => one.textContent.trim().startsWith(label));
      assert.ok(button, `a button "${label}" among: ${names(view).join(', ')}`);
      button.fire('Click', { currentTarget: button, target: button, preventDefault() {}, stopPropagation() {} });
      await settle();
    },
    async hear(list: PluginInfo[]) { heard['plugins.updated']!({ plugins: list }); await settle(); },
  };
}

test('the bar: a plus once, the dashboard with its name, and nothing before the answers are here', async () => {
  const plus = ['Your own dashboard'];
  assert.deepEqual((await open()).bar(), { rail: [], tab: [] }, 'no plus that is gone a moment later');
  const fresh = await open({ list: [] });
  assert.deepEqual(fresh.bar(), { rail: plus, tab: plus });
  assert.equal(fresh.barTabs(), 1);
  assert.equal(fresh.tabText(), '', 'a tab without a visible name');
  assert.deepEqual((await open({ list: [], settingUp: true })).bar(), { rail: [], tab: [] }, 'not while Autark is being set up');
  assert.deepEqual((await open({ list: [], not: ['settings.update'] })).bar(), { rail: [], tab: [] }, 'nobody who could not use it');
  const seen = await open({ list: [], seen: true });
  assert.deepEqual(seen.bar(), { rail: [], tab: [] });
  assert.equal(seen.barTabs(), 0);
  await seen.hear([plugin('garden')]);
  assert.deepEqual(seen.bar(), { rail: ['Garden'], tab: ['Garden'] });
  await seen.hear([plugin('garden', { paused: true })]);
  assert.deepEqual(seen.bar(), { rail: [], tab: [] });
});

test('behind the plus: what this can be, the ways to one, and OK, which ends it and says where plugins are', async () => {
  const at = await open({ list: [] });
  assert.match(at.text(), /Make Autark your own/);
  assert.match(at.text(), /every chat you can see, with its messages and files/, 'what a dashboard can read stands here before somebody adds one');
  assert.doesNotMatch(at.text(), /URL|error|missing/i);
  assert.equal(at.buttons().length, 3);
  await at.click('Build one with AI');
  await at.click('OK');
  assert.deepEqual(at.calls(), [
    ['ai', 'Build me my own dashboard in Autark. I want it to show: '],
    ['preferences', { pluginsIntroSeen: true }], ['open', 'tasks'], ['toast', 'You find plugins in Settings › Plugins'],
  ]);
  assert.deepEqual(at.bar(), { rail: [], tab: [] });
  assert.ok(!at.buttons().includes('OK'), 'whoever comes back sees the ways without it');
});

test('a folder that is added shows at once; a phone, which has no folder dialog, says where to add one', async () => {
  const at = await open({ list: [], seen: true });
  await at.click('Add a folder');
  assert.deepEqual(at.calls(), [['plugins.add', { path: 'D:\\given' }], ['settings.update', { plugins: { dashboard: 'given', showDashboard: true } }]]);
  assert.equal(at.frames.at(-1)?.src, 'wf-sandbox://plugin/given');
  const phone = await open({ list: [], seen: true, phone: true });
  assert.ok(!phone.buttons().some((name) => name.startsWith('Add a folder')));
  assert.match(phone.text(), /Add it in Autark on the PC/);
});

test('a folder with a program: what that can do is read first, and only the second click copies it', async () => {
  const at = await open({ list: [], seen: true, program: true });
  await at.click('Add a folder');
  const asked = ['plugins.add', { path: 'D:\\given' }];
  assert.deepEqual(at.calls(), [asked], 'the runtime copied nothing');
  assert.match(at.text(), /Add given\?It has a program of its own, and that can do everything on this PC that you can: .* in every company on this PC, and send it out\. .* It starts as soon as you add it\./);
  assert.deepEqual(at.buttons(), ['Cancel', 'Add and start it']);
  await at.click('Cancel');
  assert.match(at.text(), /Make Autark your own/);
  assert.deepEqual(at.calls(), [asked]);
  await at.click('Add a folder');
  await at.click('Add and start it');
  assert.deepEqual(at.calls(), [asked, asked, ['plugins.add', { path: 'D:\\given', program: true }], ['settings.update', { plugins: { dashboard: 'given', showDashboard: true } }]]);
  assert.equal(at.frames.at(-1)?.src, 'wf-sandbox://plugin/given');
});

test('a folder with a program in Secure mode: adding starts nothing, and the words say so', async () => {
  const at = await open({ list: [], seen: true, program: true, secure: true });
  await at.click('Add a folder');
  assert.match(at.text(), /It starts only after your yes in Settings › Plugins\./);
  assert.deepEqual(at.buttons(), ['Cancel', 'Add it']);
});

test('a paused one always says that it is paused and that its program starts again; its own text is marked as its words', async () => {
  const code = { file: 'plugin.ts', status: 'off', mark: 'one' } as const;
  const list = [plugin('garden', { paused: true, about: 'Beds and watering' }), plugin('dice', { paused: true, about: 'Rolls', code, createdAt: 2 }), plugin('old', { createdAt: 3, about: 'Ready' })];
  const saved = { paused: ['garden', 'dice'], showDashboard: false };
  const at = await open({ list, saved, seen: true });
  assert.match(at.text(), /Show GardenIt is paused\. This starts it again\. It says about itself: “Beds and watering”/);
  assert.match(at.text(), /Show DiceIt is paused\. This starts it again, and its program too\. It says about itself: “Rolls”/);
  assert.match(at.text(), /Show OldIt says about itself: “Ready”/);
  const secure = await open({ list, saved, seen: true, secure: true });
  assert.match(secure.text(), /Show DiceIt is paused\. This starts it again, and its program too once it has your yes\./);
});

test('a paused dashboard or one that is switched off is offered, and picking it brings it back', async () => {
  const at = await open({ list: [plugin('garden', { paused: true })], saved: { paused: ['garden'], showDashboard: false }, seen: true });
  await at.click('Show Garden');
  assert.deepEqual(at.calls(), [['settings.update', { plugins: { paused: [] } }], ['settings.update', { plugins: { dashboard: 'garden', showDashboard: true } }]]);
});

test('the dashboard: it opens at its address, a change loads it again, and without it the page goes on', async () => {
  const at = await open({ list: [plugin('my garden')], seen: true });
  assert.equal(at.title(), 'My garden');
  assert.equal(at.frames.at(-1)?.src, 'wf-sandbox://plugin/my%20garden');
  const first = at.frames.at(-1)!;
  first.onError('ReferenceError: x is not defined');
  await settle();
  assert.deepEqual(at.calls(), [['plugins.failed', { id: 'my garden', error: 'ReferenceError: x is not defined' }]]);
  assert.equal(at.loads(), 1);
  await at.hear([plugin('my garden', { title: 'Garden' })]);
  assert.equal(at.loads(), 1, 'a new name is no reason to load the page again');
  await at.hear([plugin('my garden', { updatedAt: 2, internet: true })]);
  assert.equal(at.loads(), 2);
  await at.hear([plugin('my garden', { updatedAt: 2, internet: true, internetHeld: true })]);
  assert.equal(at.loads(), 3, 'Secure mode was switched on: the page loads again, now without the internet');
  await at.hear([plugin('other', { createdAt: 3 })]);
  assert.equal(at.frames.at(-1)?.src, 'wf-sandbox://plugin/other', 'removed: the next one');
  await at.hear([]);
  assert.match(at.text(), /Make Autark your own/);
  assert.equal(at.title(), 'Dashboard');
});

test("a website from a dashboard without internet waits for the person's click", async () => {
  const quiet = await open({ list: [plugin('garden')], seen: true });
  await assert.rejects(() => quiet.frames[0]!.openLink('https://example.com/', false), /only right after the person clicked in it/);
  await quiet.frames[0]!.openLink('#/tasks', false);
  assert.deepEqual(quiet.calls(), [['website', '#/tasks']]);
  const clicked = await open({ list: [plugin('garden')], seen: true });
  await clicked.frames[0]!.openLink('https://example.com/', true);
  assert.deepEqual(clicked.calls(), [['website', 'https://example.com/']]);
});

test('a list that cannot be read says why, with a way on', async () => {
  const at = await open({ broken: 'The folder is locked' });
  assert.match(at.text(), /Your plugins could not be read.*The folder is locked/);
  assert.deepEqual(at.buttons(), ['Try again', 'Settings › Plugins']);
});

test('wf.call: the window adds the plugin it shows, and the view gets the bare value', async () => {
  const at = await open({ list: [plugin('garden')], seen: true });
  assert.equal(await at.frames.at(-1)!.call('roll', { sides: 6 }), 4);
  assert.deepEqual(at.calls(), [['plugins.call', { id: 'garden', name: 'roll', input: { sides: 6 } }]]);
});
