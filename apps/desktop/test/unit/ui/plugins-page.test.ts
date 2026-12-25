// Settings › Plugins (ui/settings/PluginsPage.tsx), drawn for real: what the page says is what holds – which dashboard shows,
// what is paused, what may use the internet, what needs a fix –, the switch leads to the ways to get a dashboard instead of
// to an error, each action sends exactly its one call, and a device without the rights sees the list and no control. The real
// page, its controls and plugins/plugins.ts run here (bundled with esbuild, in node:vm over a small DOM stand-in); the
// connection, the session and the settings are stand-ins that record each call.
// Owns: these assertions. Never: talks to a runtime.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { PAGES_MAY } from '../../../src/runtime/security/page-calls.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { build, test } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const REAL = /(settings[\\/](PluginsPage|controls)\.tsx|plugins[\\/](plugins\.ts|words\.ts)|lib[\\/](ui|dialog|panel)\.tsx|lib[\\/]use-load\.ts)$/;
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { call: (method, params) => globalThis.answer(method, params), on: (topic, run) => { globalThis.heard[topic] = run; return () => {}; }, onOpen: () => () => {} };
    export const errorText = (cause) => cause instanceof Error ? cause.message : String(cause);`,
  'store.ts': `import { signal } from '@preact/signals';
    export const settings = signal(globalThis.saved);
    const save = (patch) => { settings.value = { ...settings.value, plugins: { ...settings.value.plugins, ...patch.plugins } }; return globalThis.answer('settings.update', patch); };
    export const updateSettings = save, updatePreferences = (preferences) => save({ preferences });`,
  'session.ts': 'export const can = (method) => globalThis.may(method); export const canEditOwnerSettings = () => true; export const settingsLockNote = () => "";',
  'platform.ts': 'export const bridge = globalThis.shell; export const isPhone = () => false;',
  'place.ts': "export const thePc = globalThis.shell ? 'this PC' : 'your PC';",
  'open-file.ts': 'export const openPathHere = (path) => globalThis.answer("open", path);',
  'set-up-with-ai.ts': 'export const setUpWithAi = (text) => globalThis.answer("ai", text);',
};
/** Everything else under src/ui: each name the real file exports, as a function that does nothing. */
const nothing = (file: string) => [...new Set([...readFileSync(file, 'utf8')
  .matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]))]
  .map((name) => `export const ${name} = () => undefined;`).join('\n');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact';
    export { PluginsPage } from './settings/PluginsPage.tsx';` },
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

const plugin = (id: string, more: Partial<PluginInfo> = {}): PluginInfo => ({
  id, title: id[0]!.toUpperCase() + id.slice(1), path: `C:\\Autark\\plugins\\${id}`, dashboard: 'index.html', paused: false, internet: false, createdAt: 1, updatedAt: 1, ...more,
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
/** An element as the switch's button and a picture need it: with a style to write to. */
const element = (name: string) => Object.assign(new Node(name), { style: {} });
const plain = (calls: [string, unknown][]) => JSON.parse(JSON.stringify(calls)) as [string, unknown][];

interface Setup {
  list?: PluginInfo[];
  saved?: { showDashboard?: boolean; dashboard?: string; paused?: string[] };
  /** What this device may not call. */
  not?: string[];
  /** The window's own folder dialog and what it answers; false: a phone or a browser, which has none. */
  picks?: string | null | false;
  /** What a call is refused with. */
  fails?: Record<string, string>;
}

async function page(setup: Setup = {}) {
  const calls: [string, unknown][] = [];
  const body = new Node('body');
  const context: Record<string, unknown> = {
    document: Object.assign(new Node('#document'), tinyDocument, { body, activeElement: body, querySelector: () => null, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
    console, URL, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    saved: { preferences: {}, plugins: setup.saved }, heard: {},
    may: (method: string) => !setup.not?.includes(method),
    shell: setup.picks === false ? undefined : { files: { pickFolder: async (purpose: string) => { calls.push(['pickFolder', purpose]); return setup.picks ?? null; } } },
    answer: async (method: string, params: unknown) => {
      if (method === 'plugins.list' && !setup.fails?.[method]) return setup.list ?? new Promise(() => {});
      calls.push([method, params]);
      if (setup.fails?.[method]) throw new Error(setup.fails[method]);
      return undefined;
    },
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  const { h, render, PluginsPage } = context.page as { h: (type: unknown, props: null) => unknown; render: (what: unknown, into: Node) => void; PluginsPage: unknown };
  render(h(PluginsPage, null), root);
  await settle();
  for (let tries = 0; setup.list && root.textContent.includes('Loading…') && tries < 50; tries += 1) await settle(); // a busy PC
  const everything = (node: Node): Node[] => node.childNodes.flatMap((child) => [child, ...everything(child)]);
  const buttons = () => root.all('button').map((button) => button.attributes['aria-label'] ?? button.textContent.trim());
  return {
    root, buttons,
    calls: () => plain(calls),
    text: () => root.textContent,
    toggle: () => everything(root).find((node) => node.attributes.role === 'switch'),
    async click(label: string) {
      const button = root.all('button').find((one) => (one.attributes['aria-label'] ?? one.textContent.trim()) === label);
      assert.ok(button, `a button "${label}" among: ${buttons().join(', ')}`);
      button.fire('Click', { currentTarget: button, target: button, preventDefault() {}, stopPropagation() {} });
      await settle();
    },
    async hear(list: PluginInfo[]) { (context.heard as Record<string, (event: object) => void>)['plugins.updated']!({ plugins: list }); await settle(); },
  };
}

test('nothing there yet: the switch is on, the ways to get a dashboard stand under it, and there is no error', async () => {
  const at = await page({ list: [] });
  assert.match(at.text(), /You have none yet\. The first one you add shows by itself/);
  assert.match(at.text(), /No plugins yet/);
  assert.deepEqual(at.buttons().filter((name) => name !== 'Show a dashboard'), ['Build', 'Choose…'], 'each way once');
  await at.click('Build');
  assert.deepEqual(at.calls(), [['ai', 'Build me my own dashboard in Autark. I want it to show: ']]);
});

test('before the list is here the page says so and offers no way that may be wrong a moment later', async () => {
  const at = await page();
  assert.match(at.text(), /Loading…/);
  assert.doesNotMatch(at.text(), /none yet|No plugins yet/);
});

test('each row says what is true of its plugin now, and a change reaches the open page', async () => {
  const garden = plugin('garden', { about: 'Beds and watering', internet: true });
  const at = await page({ list: [
    garden, plugin('weather', { internet: true, internetHeld: true, createdAt: 2 }), plugin('old', { paused: true, createdAt: 3 }),
    plugin('broken', { dashboard: undefined, problem: 'It has no index.html', createdAt: 4 }),
  ] });
  assert.match(at.text(), /Garden shows now/);
  assert.match(at.text(), /GardenBeds and wateringShows now · Can use the internet/);
  assert.match(at.text(), /WeatherNot shown · Secure mode keeps it off the internet/);
  assert.match(at.text(), /OldPaused on this PC/);
  assert.match(at.text(), /BrokenNo dashboardNeeds a fix: It has no index\.html/);
  assert.ok(!at.buttons().includes('Show Garden'), 'what shows already has no Show');
  assert.ok(at.buttons().includes('Show Weather'));
  for (const name of ['Old', 'Broken']) assert.ok(!at.buttons().includes(`Show ${name}`), `${name} cannot show, so it is not offered`);
  assert.ok(!at.buttons().includes('Pause Broken'), 'nothing to pause without a dashboard');
  await at.hear([garden]);
  assert.doesNotMatch(at.text(), /Weather/);
});

test('the switch: off says so and keeps the list; on without a dashboard leads to the ways, on with one shows it', async () => {
  const off = await page({ list: [], saved: { showDashboard: false } });
  assert.match(off.text(), /No dashboard shows/);
  assert.ok(off.buttons().includes('Build one with AI') && off.buttons().includes('Add a folder…'), 'the ways stay at the list');
  const toggle = off.toggle()!;
  toggle.fire(toggle.localName === 'input' ? 'Change' : 'Click', { currentTarget: { checked: true }, target: { checked: true }, preventDefault() {}, stopPropagation() {} });
  await settle();
  assert.deepEqual(off.calls(), [['settings.update', { plugins: { showDashboard: true } }]]);
  assert.match(off.text(), /You have none yet/);
  assert.ok(off.buttons().includes('Build') && off.buttons().includes('Choose…'));

  const paused = await page({ list: [plugin('garden', { paused: true })], saved: { paused: ['garden'] } });
  assert.match(paused.text(), /Paused\. Resume one in the list below, or get a new one/);
  assert.ok(paused.buttons().includes('Resume Garden'));
});

test('Show, Pause, Resume and Open folder each send their one call', async () => {
  const at = await page({ list: [plugin('garden'), plugin('weather', { createdAt: 2 }), plugin('old', { paused: true, createdAt: 3 })], saved: { showDashboard: true, dashboard: 'garden', paused: ['old'] } });
  await at.click('Show Weather');
  await at.click('Pause Garden');
  await at.click('Resume Old');
  await at.click('Open folder Garden');
  assert.deepEqual(at.calls(), [
    ['settings.update', { plugins: { dashboard: 'weather', showDashboard: true } }],
    ['settings.update', { plugins: { paused: ['old', 'garden'] } }],
    ['settings.update', { plugins: { paused: ['garden'] } }],
    ['open', 'C:\\Autark\\plugins\\garden'],
  ]);
});

test('Remove asks in the row and names the Recycle Bin; a refusal stands in the row', async () => {
  const at = await page({ list: [plugin('garden')], fails: { 'plugins.remove': 'A file in it is open in another app' } });
  await at.click('Remove Garden');
  assert.match(at.text(), /Remove Garden\?/);
  assert.match(at.text(), /Its folder goes to the Recycle Bin\./);
  assert.deepEqual(at.calls(), [], 'nothing before the answer');
  await at.click('Remove');
  assert.deepEqual(at.calls(), [['plugins.remove', { id: 'garden' }]]);
  assert.match(at.text(), /A file in it is open in another app/);
  const browser = await page({ list: [plugin('garden')], picks: false });
  await browser.click('Remove Garden');
  assert.match(browser.text(), /Recycle Bin, or to plugins\/\.removed on a computer without one\./);
});

test('Add a folder: the window\'s own dialog, then one call; a closed dialog adds nothing; no dialog, no button', async () => {
  const at = await page({ list: [], picks: 'D:\\garden' });
  await at.click('Choose…');
  assert.deepEqual(at.calls(), [['pickFolder', 'plugin'], ['plugins.add', { path: 'D:\\garden' }]]);
  const closed = await page({ list: [plugin('garden')], picks: null });
  await closed.click('Add a folder…');
  assert.deepEqual(closed.calls(), [['pickFolder', 'plugin']]);
  const phone = await page({ list: [], picks: false });
  assert.ok(phone.buttons().includes('Build') && !phone.buttons().includes('Choose…'));
});

test('the choice and the pause count on one PC, and the page says so from where one stands', async () => {
  const list = [plugin('garden', { paused: true })];
  assert.match((await page({ list })).text(), /What you show or pause here counts for this company on this PC, not on other PCs\./);
  const phone = (await page({ list, picks: false })).text();
  assert.match(phone, /counts for this company on your PC, not on other PCs\./);
  assert.match(phone, /GardenPaused on your PC/);
  assert.doesNotMatch((await page({ list, not: ['settings.update'] })).text(), /What you show or pause/, 'nothing to choose there');
});

test('a list that cannot be read says why and offers to try again, never an endless Loading', async () => {
  const at = await page({ fails: { 'plugins.list': 'The folder is locked' } });
  assert.match(at.text(), /Your plugins could not be read/);
  assert.match(at.text(), /The folder is locked/);
  assert.doesNotMatch(at.text(), /Loading…|none yet/);
  await at.click('Try again');
  assert.equal(at.calls().length, 2, 'read once more');
});

test('a device without the rights sees the list and what is true, and no control', async () => {
  const not = ['settings.update', 'plugins.remove', 'plugins.add', 'files.listPath', 'chats.direct'];
  const at = await page({ list: [plugin('garden')], not });
  assert.match(at.text(), /Garden shows now/);
  assert.deepEqual(at.buttons(), []);
  assert.equal(at.toggle(), undefined);
  assert.match((await page({ list: [], not })).text(), /There is none yet/);
});

test('what the page says a dashboard can read and cannot do is what its connection gives it (page-calls.ts)', async () => {
  const text = (await page({ list: [] })).text();
  assert.match(text, /can read what is in Autark: every chat with its messages and files, tasks, calendar, team and notes\. It can't change any of it or write as you\./);
  const may = [...PAGES_MAY] as string[];
  for (const method of ['messages.list', 'tasks.list', 'calendar.list', 'agents.list', 'knowledge.list', 'files.read']) assert.ok(may.includes(method), method);
  const writes = may.filter((method) => /\.(send|create|add|update|save|set|remove|delete|move|write\w*|rename|answer|start|stop)$/.test(method));
  assert.deepEqual(writes, [], 'none of its calls changes or sends anything');
});
