// Settings › Plugins drawn without a browser, for the tests of the page (plugins-page.test.ts) and of the store in it
// (plugin-store-page.test.ts): the real page, its controls, the store's files and plugins/plugins.ts, bundled with esbuild, in
// node:vm over a small DOM stand-in. The connection, the session, the settings and the address are stand-ins that record each call.
// Owns: these stand-ins and what a test does to the page. Never: an assertion about it, or talks to a runtime.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { PluginDeviceList } from '../../src/shared/api/methods-plugin-devices.ts';
import type { PluginInfo } from '../../src/shared/api/methods-plugins.ts';
import type { ResultOf } from '../../src/shared/api/methods.ts';
import type { PluginChoice } from '../../src/shared/model/plugins.ts';
import type { MenuItem, MenuSection } from '../../src/ui/lib/popover.tsx';
import { Node, tinyDocument } from './dom-node.ts';
import { build } from '../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/ui');
const REAL = /(settings[\\/]((PluginsPage|PluginAdd|PluginMore|PluginCode|PluginSettings|PluginStore|PluginFromStore|PluginDevices|PluginOrders|InstallOn|store-question|controls)\.tsx|(store-words|device-words|plugin-entry|plugin-settings-draft)\.ts)|shell[\\/]nav-order\.ts|plugins[\\/](plugins|devices|device-bar|words)\.ts|lib[\\/](rpc-error|format)\.ts|lib[\\/](ui|dialog|panel)\.tsx|lib[\\/]use-load\.ts)$/;
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { call: (method, params) => globalThis.answer(method, params), on: (topic, run) => { const all = globalThis.heard[topic] ??= new Set(); all.add(run); return () => all.delete(run); }, onOpen: () => () => {} };
    export const errorText = (cause) => cause instanceof Error ? cause.message : String(cause);`,
  'store.ts': `import { signal } from '@preact/signals';
    import { merged } from '../../test/helpers/settings-merge.ts';
    export const settings = signal(globalThis.saved), route = signal({ view: 'settings' });
    const save = (patch) => { settings.value = merged(settings.value, patch); return globalThis.answer('settings.update', patch); };
    export const updateSettings = save, updatePreferences = (preferences) => save({ preferences });`,
  'session.ts': 'export const session = { value: {} }; export const can = (method) => globalThis.may(method); export const canEditOwnerSettings = () => true; export const settingsLockNote = () => ""; export const blockedNote = () => undefined;',
  'platform.ts': 'export const bridge = globalThis.shell; export const os = globalThis.system; export const isPhone = () => false; export const openExternal = (url) => globalThis.answer("openExternal", url);',
  'place.ts': "export const thePc = globalThis.shell ? 'this PC' : 'your PC';",
  'toasts.ts': 'export const NOTICE_ONLY_MS = 20_000; export const pushToast = (toast, ms) => globalThis.answer("toast", ms === undefined ? toast : { ...toast, ms }); export const toastError = () => undefined;',
  'open-file.ts': 'export const openPathHere = (path) => globalThis.answer("open", path);',
  'set-up-with-ai.ts': 'export const setUpWithAi = (text) => globalThis.answer("ai", text);',
  // a menu that a button opens: what stands in it, as buttons of their own kind
  'popover.tsx': `import { h } from 'preact';
    export const Menu = ({ label, sections, onClose }) => h('div', { role: 'menu', 'aria-label': label }, sections.flatMap((one) => one.items).map((item) =>
      h('button', { key: item.label, role: 'menuitem', 'aria-checked': item.checked === undefined ? undefined : String(item.checked), disabled: item.disabled, onClick: () => { onClose(); item.onSelect(); } }, item.label)));
    export const Popover = () => null, MenuRows = () => null, endPressHere = () => undefined, useBackStep = () => undefined;`,
  // a list to choose from, and a row's menu: what a person can choose there, without how it opens
  'select.tsx': `import { h } from 'preact';
    export const Select = ({ label, value, options, onChange }) => h('select', { 'aria-label': label, onChange: (event) => onChange(event.currentTarget.value) },
      options.map((one) => h('option', { key: one.value, value: one.value, 'aria-selected': String(one.value === value) }, one.label)));`,
  'context-menu.tsx': `export const useContextMenu = (build) => ({ onContextMenu: () => globalThis.menuOpens(build({ touch: false, at: null })) });
    export const openContextMenu = () => undefined, closeContextMenu = () => undefined, buzz = () => undefined, ContextMenuHost = () => null;`,
  'connection-line.ts': "import { signal } from '@preact/signals'; export const down = globalThis.down = signal(globalThis.offline);",
  'router.ts': `import { signal } from '@preact/signals'; export const route = signal({ view: 'settings', section: 'plugins', entry: globalThis.entry });
    export const navigate = (to) => { globalThis.went.push(to); route.value = to; };`,
};
/** Everything else under src/ui: each name the real file exports, as a function that does nothing. */
const nothing = (file: string) => [...new Set([...readFileSync(file, 'utf8')
  .matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]))]
  .map((name) => `export const ${name} = () => undefined;`).join('\n');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact';
    export { PluginsPage } from './settings/PluginsPage.tsx'; export { RpcError } from './lib/rpc-error.ts'; export { route } from './lib/router.ts';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const full = path.resolve(args.resolveDir, args.path);
        if (!full.startsWith(UI) || REAL.test(full)) return undefined;
        return { path: full, namespace: 'stub' };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', resolveDir: UI, contents: STUBS[path.basename(args.path)] ?? nothing(args.path) }));
    },
  }],
});

export const plugin = (id: string, more: Partial<PluginInfo> = {}): PluginInfo => ({
  id, title: id[0]!.toUpperCase() + id.slice(1), path: `C:\\Autark\\plugins\\${id}`, dashboard: 'index.html', paused: false, internet: false, createdAt: 1, updatedAt: 1, ...more,
});

/** Lets the page draw. In many short turns: on a busy PC one long wait can end before the chain of timers a drawing needs. */
export const settle = async (ms = 40) => { for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setTimeout(resolve, ms / 10)); };
const plain = (calls: [string, unknown][]) => JSON.parse(JSON.stringify(calls)) as [string, unknown][];

/** What the runtime refuses a call with: its code, and its words. */
export interface Refusal { code: string; message: string; details?: Record<string, unknown> }
type Found = ResultOf<'plugins.find'>;

export interface Setup {
  list?: PluginInfo[];
  saved?: Partial<PluginChoice>;
  /** What this device may not call. */
  not?: string[];
  /** The window's own folder dialog and what it answers; false: a phone or a browser, which has none. */
  picks?: string | null | false;
  /** The chosen folder has a program. */
  program?: boolean;
  /** Copying the chosen folder takes until this has ended. */
  copying?: Promise<void>;
  secure?: boolean;
  /** The PC's system; Windows unless said. */
  os?: string;
  /** What a call is refused with. */
  fails?: Record<string, string | Refusal>;
  /** plugins.allow finds other files than those shown; after it the list has these plugins. */
  moved?: PluginInfo[];
  /** The store's answer to a search. Without it this runtime has no store and the page no search. */
  store?: (query: string) => Found | Promise<Found>;
  /** The answers of plugins.install, one after another; a function runs first, as what the step changes. */
  install?: (ResultOf<'plugins.install'> | (() => ResultOf<'plugins.install'>))[];
  /** The names of the keys plugins.remove leaves behind. */
  kept?: string[];
  /** What a plugin asks for, as plugins.settings answers. */
  fields?: ResultOf<'plugins.settings'>;
  /** What plugins.devices answers, each time it is read; none unless said, as with one device. */
  devices?: PluginDeviceList;
  /** What a call changes, by its method: it runs with what was sent, and its answer is the call's. */
  does?: Record<string, (sent: unknown) => unknown>;
  /** The plugin the address names. */
  entry?: string;
  discover?: boolean;
  offline?: boolean;
  /** The typing rests when the test says so (`rest`), not when time has passed: on a busy PC two letters can be far apart. */
  restsByHand?: true;
}

export async function page(setup: Setup = {}) {
  const calls: [string, unknown][] = [];
  const went: unknown[] = [];
  const landed: string[] = [];
  /** The page's long timers while `restsByHand`; short ones belong to the drawing and run by themselves. */
  const held = new Map<number, () => void>();
  let timers = 0;
  let opened: MenuItem[] = [];
  const later = (run: () => void, ms = 0) => { if (!setup.restsByHand || ms < 200) return setTimeout(run, ms); held.set(timers += 1, run); return timers; };
  const never = (timer: number | NodeJS.Timeout | undefined) => { if (typeof timer === 'number') held.delete(timer); else clearTimeout(timer); };
  /** An element as the switch's button, a picture, the search field and the address need it. */
  const element = (name: string): Node => {
    const node = new Node(name);
    return Object.assign(node, { style: {}, closest: () => null, querySelector: (name: string) => node.all(name)[0] ?? null, focus: () => { landed.push(`focus ${node.textContent}`); }, scrollIntoView: () => { landed.push(`scroll ${node.textContent}`); } });
  };
  const body = new Node('body');
  const context: Record<string, unknown> = {
    document: Object.assign(new Node('#document'), tinyDocument, { body, activeElement: body, querySelector: () => null, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
    console, URL, setTimeout: later, clearTimeout: never, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    saved: { preferences: {}, plugins: setup.saved, ...(setup.secure ? { security: { mode: 'secure' } } : {}) }, heard: {}, system: setup.os ?? 'windows', went, offline: setup.offline ?? false, entry: setup.discover ? 'discover' : setup.entry,
    may: (method: string) => !setup.not?.includes(method) && (method !== 'plugins.find' || setup.store !== undefined),
    shell: setup.picks === false ? undefined : { files: { pickFolder: async (purpose: string) => { calls.push(['pickFolder', purpose]); return setup.picks ?? null; } } },
    answer: async (method: string, params: unknown) => {
      if (method === 'plugins.list' && !setup.fails?.[method]) return setup.list ?? new Promise(() => {});
      if (method === 'plugins.devices' && !setup.fails?.[method]) return setup.devices ?? { company: false, devices: [], asks: [], orders: [] };
      calls.push([method, params]);
      const refuse = (refusal: Refusal) => new (context.page as { RpcError: new (data: object) => Error }).RpcError({ ...refusal, retriable: false });
      if (method === 'plugins.allow' && setup.moved) {
        setup.list = setup.moved;
        throw refuse({ code: 'conflict', message: 'changed' });
      }
      const failure = setup.fails?.[method];
      if (failure) throw typeof failure === 'string' ? new Error(failure) : refuse(failure);
      if (method === 'plugins.add') await setup.copying;
      if (method === 'plugins.add') return setup.program && !(params as { program?: boolean }).program ? { program: 'plugin.ts' } : { id: 'garden' };
      if (method === 'plugins.find') return setup.store!((params as { query?: string }).query ?? '');
      if (method === 'plugins.install') {
        const next = setup.install?.shift();
        return typeof next === 'function' ? next() : next;
      }
      if (method === 'plugins.remove') return { ok: true, ...(setup.kept ? { kept: setup.kept } : {}) };
      if (method === 'plugins.settings') return setup.fields;
      return setup.does?.[method]?.(plain([[method, params]])[0]![1]);
    },
    menuOpens: (sections: MenuSection[]) => { opened = [...sections].flatMap(({ items }) => items); }, // a list of this realm, not of the page's
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  const { h, render, PluginsPage, route } = context.page as {
    h: (type: unknown, props: null) => unknown; render: (what: unknown, into: Node) => void; PluginsPage: unknown; route: { value: { view: string; section?: string; entry?: string } };
  };
  render(h(PluginsPage, null), root);
  await settle();
  const everything = (node: Node): Node[] => node.childNodes.flatMap((child) => [child, ...everything(child)]);
  const groupOf = (id: string) => everything(root).find((node) => node.attributes.id === id);
  const loading = () => everything(root).filter((node) => node.attributes.role === 'status' && node.attributes['aria-label'] === 'Loading').length;
  for (let tries = 0; setup.list && loading() && tries < 50; tries += 1) await settle(); // a busy PC
  // Until the first search is sent there is no "Looking…" and nothing of a store: it might not be open yet.
  // Wait for that call even on a slow PC and let an immediate answer draw. A test can also leave it unanswered.
  const waitForStore = async (before: number) => {
    if (!setup.store || setup.offline || setup.not?.includes('plugins.find') ) return;
    for (let tries = 0; calls.filter(([method]) => method === 'plugins.find').length === before && tries < 50; tries += 1) await settle();
    await settle();
  };
  await waitForStore(0);
  /** Until a later search has answered, a while at most. */
  const answered = async () => { for (let tries = 0; setup.store && root.textContent.includes('Looking…') && tries < 50; tries += 1) await settle(); };
  await answered();
  const nameOf = (node: Node) => node.attributes['aria-label'] ?? node.textContent.trim();
  /** Actions on the whole page or in one group, without the ⋯ and what stands in an open menu. */
  const acts = (group?: string) => (group === undefined ? root : groupOf(group))?.all('button').filter((one) => one.attributes.role !== 'menuitem' && !one.attributes.class?.includes('plugin-more')) ?? [];
  const buttons = (group?: string) => acts(group).map(nameOf);
  const find = (label: string) => {
    const button = acts().find((one) => nameOf(one) === label);
    assert.ok(button, `a button "${label}" among: ${buttons().join(', ')}`);
    return button;
  };
  const press = async (node: Node) => {
    node.fire('Click', { currentTarget: node, target: node, preventDefault() {}, stopPropagation() {} });
    await settle();
    await answered();
  };
  const named = (label: string) => root.all('button').find((one) => one.attributes['aria-label'] === label);
  /** What the ⋯ with this name offers, read and closed again, or with one of it chosen. */
  const behind = async (label: string, choice?: string) => {
    const more = named(label);
    if (!more) return [];
    await press(more);
    const items = root.all('button').filter((one) => one.attributes.role === 'menuitem');
    const names = items.map((one) => `${one.attributes['aria-checked'] === 'true' ? '> ' : ''}${nameOf(one)}`);
    const chosen = items.find((one) => nameOf(one) === choice);
    if (choice !== undefined) assert.ok(chosen, `"${choice}" among: ${names.join(', ')}`);
    await press(chosen ?? more);
    return names;
  };
  const WAYS = 'More ways and devices', FOLDER = 'Add a folder…';
  /** The menu of the row with this button or ⋯; a plugin by its name, also in a row that offers nothing. */
  const openMenu = (label: string): MenuItem[] => {
    let node = everything(root).find((one) => one.attributes['aria-label'] === label || one.attributes['aria-label'] === `More for ${label}`)
      ?? root.all('span').find((one) => one.textContent === label) ?? null;
    while (node && !node.attributes.class?.startsWith('set-row ') && node.attributes.class !== 'set-row') node = node.parentNode;
    assert.ok(node, `a row with "${label}"`);
    opened = [];
    node.fire('ContextMenu');
    return opened;
  };
  return {
    root, buttons, loading, landed,
    /** The devices the page can be about, by their names; the chosen one has "> " before it. */
    devices: async () => (await behind(WAYS)).filter((name) => name !== FOLDER),
    pick: (device: string) => behind(WAYS, device),
    /** The ⋯ beside the search, and in it the way to a plugin that is a folder. */
    more: () => behind(WAYS),
    folder: () => behind(WAYS, FOLDER),
    /** The menu of a row, by its plugin; a line that cannot be chosen has "(off)" behind it. */
    menu: (label: string) => openMenu(label).map((item) => `${String(item.label)}${item.disabled ? ' (off)' : ''}`),
    async fromMenu(label: string, choice: string) {
      const item = openMenu(label).find((one) => one.label === choice);
      assert.ok(item?.onSelect && !item.disabled, `"${choice}" in the menu`);
      item.onSelect();
      await settle();
    },
    calls: () => plain(calls),
    /** The calls of one method: what was sent with each. */
    sent: (method: string) => plain(calls).filter(([name]) => name === method).map(([, params]) => params),
    text: () => root.textContent,
    /** The text of one group of the page, by its id; empty when it is not there. */
    group: (id: string) => groupOf(id)?.textContent ?? '',
    /** The window gets narrow or wide: another frame around the page, which is drawn anew. */
    async redraw() { render(null, root); render(h(PluginsPage, null), root); await settle(); },
    /** The address changes: to this plugin's own, to the page, or to another place and back to the page. */
    async goTo(where: { entry?: string; past?: string }) {
      if (where.past !== undefined) route.value = { view: where.past };
      route.value = { view: 'settings', section: 'plugins', ...(where.entry === undefined ? {} : { entry: where.entry }) };
      await settle();
    },
    /** The switches, as their names. */
    switches: () => everything(root).filter((node) => node.attributes.role === 'switch').map((node) => node.attributes['aria-label']),
    /** Those that are on. */
    switchedOn: () => everything(root).filter((node) => node.attributes.role === 'switch' && node.attributes['aria-checked'] === 'true').map((node) => node.attributes['aria-label']),
    async flip(label: string, checked: boolean) {
      const toggle = everything(root).find((node) => node.attributes.role === 'switch' && node.attributes['aria-label'] === label);
      assert.ok(toggle, `a switch "${label}"`);
      toggle.fire(toggle.localName === 'input' ? 'Change' : 'Click', { currentTarget: { checked }, target: { checked }, preventDefault() {}, stopPropagation() {} });
      await settle();
    },
    /** Whether a button cannot be pressed now. */
    off: (label: string) => Boolean(find(label).attributes.disabled ?? (find(label) as unknown as { disabled?: boolean }).disabled),
    pressed: () => root.all('button').filter((one) => one.attributes['aria-pressed'] === 'true').map(nameOf),
    links: () => root.all('a').map((link) => [nameOf(link), link.attributes.href]),
    click: (label: string) => press(find(label)),
    async follow(name: string) {
      const link = root.all('a').find((one) => nameOf(one) === name);
      assert.ok(link, `a link "${name}"`);
      await press(link);
    },
    /** The search field at the top. */
    search: () => root.all('input').find((one) => one.attributes['aria-label'] === 'Search plugins') as (Node & { value?: string }) | undefined,
    /** Types into the search without waiting for anything. */
    type(text: string) { this.search()!.fire('input', { currentTarget: { value: text }, target: { value: text } }); },
    /** The typing rests: what waited for it goes on. */
    rest() { const runs = [...held.values()]; held.clear(); for (const run of runs) run(); },
    async tick(checked = true) {
      const box = root.all('input').find((one) => (one.attributes.type ?? (one as unknown as { type?: string }).type) === 'checkbox' && one.parentNode?.attributes.class?.includes('store-line'));
      assert.ok(box, 'a box to tick');
      box.fire('Change', { currentTarget: { checked }, target: { checked } });
      await settle();
    },
    /** The connection goes or comes back while the page is open. */
    async connected(yes: boolean) { (context.down as { value: boolean }).value = !yes; await settle(); },
    /** The only text field of a plugin's settings. */
    setting: () => root.all('form').flatMap((form) => form.all('input'))[0] as Node & { value?: string },
    /** The choices and boxes about devices, as their names; one that cannot be ticked has "(off)" behind it. */
    ways: () => root.all('input').filter((one) => ['radio', 'checkbox'].includes(one.attributes.type ?? '') && one.attributes['aria-label'])
      .map((one) => `${one.attributes['aria-label']}${one.attributes.disabled ?? (one as unknown as { disabled?: boolean }).disabled ? ' (off)' : ''}`),
    /** Chooses where a plugin goes, or ticks one device, by its name. */
    async choose(label: string, checked = true) {
      const input = root.all('input').find((one) => one.attributes['aria-label'] === label);
      assert.ok(input, `a choice "${label}" among: ${this.ways().join(', ')}`);
      input.fire('Change', { currentTarget: { checked }, target: { checked } });
      await settle();
    },
    /** An order or a report changed: the page reads the devices again. */
    async hearDevices(list: PluginDeviceList) { setup.devices = list; for (const run of [...(context.heard as Record<string, Set<(event: object) => void>>)['plugins.devices']!]) run({}); await settle(); },
    /** Where the page sent the person, in order. */
    went: () => JSON.parse(JSON.stringify(went)) as { entry?: string }[],
    /** Types into the search and lets the page draw. */
    async filter(value: string) {
      this.type(value);
      await settle();
    },
    async hear(list: PluginInfo[]) { for (const run of [...(context.heard as Record<string, Set<(event: object) => void>>)['plugins.updated']!]) run({ plugins: list }); await settle(); },
  };
}
