// What a person sees first of plugins, drawn for real: the dashboards in the bar (each with its own icon, the plus once, or
// nothing) with the menu that ticks and orders them, the explanation with its ways, and the dashboard's page as its list
// changes under it. The real plugins/*, addresses and controls run here (bundled with esbuild, in node:vm over a small DOM
// stand-in); the connection, the session, the settings and the frame are stand-ins. The frame itself runs in
// test/ui/plugins-window.test.mjs, the bar's scrolling and swiping in test/ui/plugins-bar-window.test.mjs.
// Owns: these assertions. Never: talks to a runtime.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import type { PluginChoice } from '../../../src/shared/model/plugins.ts';
import type { PluginBar } from '../../../src/shared/model/system.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const REAL = /(plugins[\\/][\w-]+\.tsx?|shell[\\/](arrange|nav-order|quota-stack)\.ts|lib[\\/](ui|dialog|panel)\.tsx|lib[\\/](use-load|router)\.ts)$/;
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { call: (method, params) => globalThis.answer(method, params), on: (topic, run) => { globalThis.heard[topic] = run; return () => {}; }, onOpen: () => () => {} };
    export const errorText = (cause) => cause instanceof Error ? cause.message : String(cause);`,
  'store.ts': `import { signal } from '@preact/signals';
    import { merged } from '../../test/helpers/settings-merge.ts';
    export { route } from './lib/router.ts';
    export const settings = signal(globalThis.saved);
    export const updateSettings = (patch) => { settings.value = merged(settings.value, patch); return globalThis.answer('settings.update', patch); };
    export const updatePreferences = (preferences) => { settings.value = merged(settings.value, { preferences }); return globalThis.answer('preferences', preferences); };`,
  'session.ts': 'export const session = { value: { device: globalThis.device } }; export const can = (method) => globalThis.may(method);',
  'context-menu.tsx': 'export const useContextMenu = (build) => ({ onContextMenu: () => { globalThis.menu = build(); } });',
  'platform.ts': `export const bridge = globalThis.shell; export const platform = 'desktop'; export const os = 'windows';`,
  'place.ts': `export const thePc = 'this PC';`,
  'set-up-with-ai.ts': 'export const setUpWithAi = (text) => globalThis.answer("ai", text);',
  'toasts.ts': 'export const pushToast = (toast) => globalThis.answer("toast", toast.title); export const toastError = (error, title) => globalThis.answer("toast", title);',
  'Rail.tsx': 'export const destinations = { tasks: { open: () => globalThis.answer("open", "tasks") } };',
  'rail-order.ts': `export const navOrder = { value: ['tasks'], peek: () => ['tasks'] };`,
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
    export { RailDashboards, TabDashboards } from './plugins/BarIcon.tsx';
    export { DashboardView, dashboardHeading, dashboardTitle } from './plugins/DashboardView.tsx';` },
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
/** An element as the bar's stretch needs it: a style to write to, and nothing in view to scroll to. */
const element = (name: string) => Object.assign(new Node(name), { style: { setProperty() {} }, querySelector: () => null });
const picture = (name: string) => `data:image/svg+xml,${name}`;
/** The text as it is read aloud: without what is hidden from that, such as the letter that stands where an icon is missing. */
const spoken = (node: Node): string => (node.attributes['aria-hidden'] === 'true' ? '' : node.nodeType === 3 ? node.textContent : node.childNodes.map(spoken).join(''));

interface MenuEntry { label: string; checked?: boolean; disabled?: boolean; onSelect(): void }
interface Section { title?: string; items: MenuEntry[] }
/** A menu as its sections of lines. */
const linesOf = (sections: Section[]) => Array.from(sections, ({ items }) => Array.from(items, (item) => `${item.checked === undefined ? '' : item.checked ? '[x] ' : '[ ] '}${item.label}${item.disabled ? ' (off)' : ''}`));
interface Frame { src: string; title: string; call(name: string, input: unknown): Promise<unknown>; openLink(url: string, clicked: boolean): Promise<void>; onError(text: string): void; onReady(): void }
interface Setup {
  /** Absent: no answer yet. */
  list?: PluginInfo[];
  /** Why the list cannot be read. */
  broken?: string;
  saved?: Partial<PluginChoice>;
  /** This window's row in devices.list; none is the PC's own window. */
  device?: string;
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
  const location = { hash: '', href: 'http://localhost/', origin: 'http://localhost' };
  const at = (_state: unknown, _title: string, hash: string) => { location.hash = hash; };
  const context: Record<string, unknown> = {
    document: Object.assign(new Node('#document'), tinyDocument, { body, activeElement: body, querySelector: () => null, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
    console, URL, URLSearchParams, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    navigator: {}, Image: class {}, CSS: { escape: (text: string) => text },
    location, history: { state: null, pushState: at, replaceState: at }, device: setup.device,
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
  const { h, render, RailDashboards, TabDashboards, DashboardView, dashboardHeading, dashboardTitle } = context.page as {
    h: (type: unknown, props: null) => unknown; render: (what: unknown, into: Node) => void; dashboardTitle(): string;
    dashboardHeading(sideways: boolean): string | { props: { name: string; sections(): Section[] } };
  } & Record<'RailDashboards' | 'TabDashboards' | 'DashboardView', unknown>;
  const [rail, tab, view] = [RailDashboards, TabDashboards, DashboardView].map((part) => {
    const root = body.appendChild(new Node('div'));
    render(h(part, null), root);
    return root;
  }) as [Node, Node, Node];
  const heard = context.heard as Record<string, (event: object) => void>;
  for (let tries = 0; !heard['plugins.updated'] && tries < 100; tries += 1) await settle(); // a busy PC
  await settle();
  const names = (root: Node) => root.all('button').map((button) => button.attributes['aria-label'] ?? spoken(button).trim());
  /** A button of the bar; the menu opens on the entry around it on the PC, and on the button itself on the phone. */
  const entry = (root: Node, label: string) => {
    const button = root.all('button')[names(root).indexOf(label)];
    assert.ok(button, `"${label}" in the bar: ${names(root).join(', ')}`);
    return button;
  };
  return {
    calls: () => JSON.parse(JSON.stringify(calls)) as unknown, frames, loads: () => context.loads, title: dashboardTitle, address: () => location.hash,
    bar: () => ({ rail: names(rail), tab: names(tab) }), tabText: () => spoken(tab),
    icons: () => [rail, tab].map((root) => root.all('img').map((icon) => icon.attributes.src)),
    /** The ones marked as open, on the PC and on the phone. */
    current: () => [rail, tab].map((root) => names(root).filter((_, index) => root.all('button')[index]!.attributes['aria-current'] === 'page')),
    async press(label: string) { entry(rail, label).fire('Click'); await settle(); },
    async key(label: string, key: string) { entry(rail, label).fire('KeyDown', { key, altKey: true, preventDefault() {} }); await settle(); },
    /** The menu of an entry, as its sections of lines; picking one is `pick`. */
    menu(label: string, phone = false) {
      const button = entry(phone ? tab : rail, label);
      context.menu = undefined;
      (phone ? button : button.parentNode!).fire('ContextMenu');
      const sections = (context.menu as Section[] | undefined) ?? [];
      return {
        lines: linesOf(sections), titles: Array.from(sections, ({ title }) => title ?? ''),
        async pick(name: string) { sections.flatMap(({ items }) => items).find((item) => item.label === name)!.onSelect(); await settle(); },
      };
    },
    /** The name above the page and the menu it opens; a text alone opens none. */
    heading(phone = false) {
      const heading = dashboardHeading(phone);
      return typeof heading === 'string' ? heading : { name: heading.props.name, lines: linesOf(heading.props.sections()) };
    },
    text: () => view.textContent, buttons: () => names(view),
    async click(label: string) {
      const button = view.all('button').find((one) => spoken(one).trim().startsWith(label));
      assert.ok(button, `a button "${label}" among: ${names(view).join(', ')}`);
      button.fire('Click', { currentTarget: button, target: button, preventDefault() {}, stopPropagation() {} });
      await settle();
    },
    async hear(list: PluginInfo[]) { heard['plugins.updated']!({ plugins: list }); await settle(); },
  };
}

/** What the bar's menu and Settings save for this window. */
const saves = (bar: PluginBar, device = 'self') => ['settings.update', { plugins: { bars: { [device]: bar } } }];
const THREE = ['garden', 'weather', 'sales'].map((id, at) => plugin(id, { createdAt: at + 1, icon: picture(id) }));

test('the bar: a plus once, the dashboard with its name, and nothing before the answers are here', async () => {
  const plus = ['Your own dashboard'];
  assert.deepEqual((await open()).bar(), { rail: [], tab: [] }, 'no plus that is gone a moment later');
  const fresh = await open({ list: [] });
  assert.deepEqual(fresh.bar(), { rail: plus, tab: plus });
  assert.equal(fresh.tabText(), '', 'a plus without a visible name');
  assert.deepEqual((await open({ list: [], settingUp: true })).bar(), { rail: [], tab: [] }, 'not while Autark is being set up');
  assert.deepEqual((await open({ list: [], not: ['settings.update'] })).bar(), { rail: [], tab: [] }, 'nobody who could not use it');
  const seen = await open({ list: [], seen: true });
  assert.deepEqual(seen.bar(), { rail: [], tab: [] });
  await seen.hear([plugin('garden')]);
  assert.deepEqual(seen.bar(), { rail: ['Garden'], tab: ['Garden'] });
  assert.equal(seen.tabText(), 'Garden', 'on the phone the name stands under the icon');
  await seen.hear([plugin('garden', { paused: true })]);
  assert.deepEqual(seen.bar(), { rail: [], tab: [] });
});

test('several dashboards stand side by side, each with its own icon and never the plus; each opens its own', async () => {
  const at = await open({ list: THREE });
  const all = ['Garden', 'Weather', 'Sales'];
  assert.deepEqual(at.bar(), { rail: all, tab: all });
  const icons = ['garden', 'weather', 'sales'].map(picture);
  assert.deepEqual(at.icons(), [icons, icons]);
  await at.press('Weather');
  assert.equal(at.address(), '#/dashboard/weather');
  assert.equal(at.title(), 'Weather');
  assert.equal(at.frames.at(-1)?.src, 'wf-sandbox://plugin/weather');
  assert.deepEqual(at.current(), [['Weather'], ['Weather']]);
  await at.hear([...THREE, plugin('notes', { createdAt: 9 })]);
  assert.deepEqual(at.bar().rail, [...all, 'Notes'], 'a new one comes beside the others');
  assert.equal(at.title(), 'Weather', 'and what is open stays open');
  await at.hear(THREE.map((entry) => (entry.id === 'weather' ? { ...entry, paused: true } : entry)));
  assert.deepEqual(at.bar(), { rail: ['Garden', 'Sales'], tab: ['Garden', 'Sales'] }, 'paused: out of the bar at once');
  assert.equal(at.title(), 'Garden', 'and the first one takes its place on the page');
});

test('the menu of an entry ticks each dashboard on and off; the one that is open makes room for the next', async () => {
  const at = await open({ list: THREE });
  await at.press('Garden');
  assert.deepEqual(at.menu('Garden').lines, [['Move up (off)', 'Move down'], ['[x] Garden', '[x] Weather', '[x] Sales'], ['More dashboards…']]);
  assert.deepEqual(at.menu('Garden').titles, ['Garden', 'Tick what you want in the bar', ''], 'whose moves these are, and what a click below does');
  await at.menu('Garden').pick('Garden');
  assert.deepEqual(at.calls(), [saves({ off: ['garden'] })]);
  assert.deepEqual(at.bar(), { rail: ['Weather', 'Sales'], tab: ['Weather', 'Sales'] });
  assert.equal(at.address(), '#/dashboard/weather');
  assert.deepEqual(at.menu('Sales', true).lines, [['Move left', 'Move right (off)'], ['[ ] Garden', '[x] Weather', '[x] Sales'], ['More dashboards…']]);
  await at.menu('Weather').pick('Garden');
  assert.deepEqual(at.bar().rail, ['Garden', 'Weather', 'Sales'], 'ticked again it is back at its place');
  assert.equal(at.address(), '#/dashboard/weather', 'a tick opens nothing');
  for (const name of ['Garden', 'Weather']) await at.menu('Sales').pick(name);
  assert.deepEqual(at.menu('Sales').lines, [['[ ] Garden', '[ ] Weather', '[x] Sales'], ['More dashboards…']], 'one alone has nowhere to move');
  await at.menu('Sales').pick('Sales');
  assert.deepEqual(at.bar(), { rail: [], tab: [] }, 'all of them out, and no plus comes back');
  assert.equal(at.address(), '#/tasks');
  assert.match(at.text(), /Show Garden/, 'the page of dashboards offers them');
});

test('the name above an open dashboard opens the same menu, so nobody has to find a right click or a long press', async () => {
  const at = await open({ list: THREE, saved: { bars: { self: { off: ['weather'] } } } });
  await at.press('Garden');
  const ticks = ['[x] Garden', '[ ] Weather', '[x] Sales'];
  assert.deepEqual(at.heading(), { name: 'Garden', lines: [['Move up (off)', 'Move down'], ticks, ['More dashboards…']] });
  assert.deepEqual(at.heading(true), { name: 'Garden', lines: [['Move left (off)', 'Move right'], ticks, ['More dashboards…']] });
  assert.equal((await open({ list: [] })).heading(), 'Dashboard', 'none is open: a title and no menu');
});

test('the order: a step in the menu or with the keyboard, saved for this device alone', async () => {
  const at = await open({ list: THREE, device: '1.4', saved: { bars: { self: { off: ['garden'] } } } });
  assert.deepEqual(at.bar().rail, ['Garden', 'Weather', 'Sales'], 'what the PC\'s own window hides counts there');
  await at.menu('Garden').pick('Move down');
  await at.key('Sales', 'ArrowUp');
  await at.key('Weather', 'ArrowUp'); // it is the first already
  assert.deepEqual(at.calls(), [saves({ order: ['weather', 'garden', 'sales'] }, '1.4'), saves({ order: ['weather', 'sales', 'garden'] }, '1.4')]);
  assert.deepEqual(at.bar(), { rail: ['Weather', 'Sales', 'Garden'], tab: ['Weather', 'Sales', 'Garden'] });
});

test('a device without the right to change the bar sees its dashboards without a menu', async () => {
  const at = await open({ list: THREE, not: ['settings.update'] });
  assert.equal(at.bar().rail.length, 3);
  assert.deepEqual(at.menu('Garden').lines, [], 'PC: no menu');
  assert.deepEqual(at.menu('Garden', true).lines, [], 'phone: no menu');
  await at.press('Garden');
  assert.equal(at.heading(), 'Garden', 'the dashboard opens, with a plain title rather than an empty menu button');
  assert.equal(at.heading(true), 'Garden');
  await at.key('Garden', 'ArrowDown');
  assert.deepEqual(at.calls(), []);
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
  assert.deepEqual(at.calls(), [['plugins.add', { path: 'D:\\given' }], saves({ off: [] })]);
  assert.equal(at.frames.at(-1)?.src, 'wf-sandbox://plugin/given');
  assert.equal(at.address(), '#/dashboard/given');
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
  assert.deepEqual(at.calls(), [asked, asked, ['plugins.add', { path: 'D:\\given', program: true }], saves({ off: [] })]);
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
  const saved = { paused: ['garden', 'dice'], bars: { self: { off: ['old'] } } };
  const at = await open({ list, saved, seen: true });
  assert.match(at.text(), /Show GardenIt is paused\. This starts it again\. It says about itself: “Beds and watering”/);
  assert.match(at.text(), /Show DiceIt is paused\. This starts it again, and its program too\. It says about itself: “Rolls”/);
  assert.match(at.text(), /Show OldIt says about itself: “Ready”/);
  const secure = await open({ list, saved, seen: true, secure: true });
  assert.match(secure.text(), /Show DiceIt is paused\. This starts it again, and its program too once it has your yes\./);
});

test('a paused dashboard or one that is switched off is offered, and picking it brings it back', async () => {
  const at = await open({ list: [plugin('garden', { paused: true }), plugin('old', { createdAt: 2 })], saved: { paused: ['garden'], bars: { self: { off: ['garden', 'old'] } } }, seen: true });
  assert.deepEqual(at.bar().rail, []);
  await at.click('Show Garden');
  assert.deepEqual(at.calls(), [['settings.update', { plugins: { paused: [] } }], saves({ off: ['old'] })]);
  assert.equal(at.address(), '#/dashboard/garden');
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
