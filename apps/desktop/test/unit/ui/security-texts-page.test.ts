// Settings › Security's texts as the person sees them (2.1.91, owner 21.12.2026, 1.1.2 #361: every text in full, prefilled
// with its default, editable – "wie es früher war"): the real page (SecurityPage.tsx with security-fields.tsx,
// security-model.ts and controls.tsx, bundled with esbuild, in node:vm over a small DOM stand-in) on the real runtime texts
// (runtime/security/topics.ts over the shipped resources/security defaults) – each field shows its whole default, an edit
// saves on leaving the field and reaches what agents read, "Reset to default" brings the default back, and a read that
// fails says so in one plain line with no field under it – for a member's session, that only the owner sees these texts.
// 2.1.91 (22.12.2026): a text changed elsewhere – another device, a second window, its file – shows on the open page through
// securityTexts.changed; typed text is never replaced, and saving it over a text changed meanwhile is the person's decision.
// A save that is refused after the person left the page, or that fails, is said and loses no typed word (review of PR 943).
// 3.1.31: a later read that fails, a reset that fails, two saves at once and a page left as the connection goes lose no typed word either.
// Owns: these assertions. Never: the switches (security-model.test.ts), layout (the window test).

import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { SecurityTopics } from '../../../src/runtime/security/topics.ts';
import type { LogKv } from '../../../src/runtime/settings/security-log.ts';
import {
  SECURE_EXTRA_TOPICS, SECURITY_SWITCHES, TRUST_TOPICS, securityDefaults, type SecurityMode, type SecurityTopic,
} from '../../../src/shared/model/security-settings.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { clock, tempDir } from '../store/helpers.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const RESOURCES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../resources');
/** The page and what it is made of run as they are; every other module under src/ui is a stub. */
const REAL = new Set(['settings/SecurityPage.tsx', 'settings/security-fields.tsx', 'settings/security-model.ts', 'settings/controls.tsx', 'lib/rpc-error.ts']);
const STUBS: Record<string, string> = {
  'lib/rpc.ts': `export class RpcError extends Error { constructor(data) { super(data.message); this.data = data; this.code = data.code; } }
    export const rpc = {
      call: (method, params) => lab.call(method, params).catch((error) => { throw error.code ? new RpcError({ code: error.code, message: error.message, details: error.details }) : error; }),
      on: (event, listener) => lab.on(event, listener),
    };
    export const errorText = (cause) => cause instanceof Error ? cause.message : String(cause?.message ?? cause);`,
  'lib/toasts.ts': 'export const toastError = (error, title) => { lab.toasts.push(title + ": " + error.message); }; export const pushToast = () => undefined;',
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const settings = signal(lab.settings);
    export const receiveSettings = (value) => { settings.value = value; };
    export const updateSettings = async () => undefined;`,
  'lib/session.ts': `export const can = (method) => lab.can(method); export const canEditOwnerSettings = () => lab.can('security.saveTopic');
    export const settingsLockNote = () => "";`,
  'lib/devices.ts': 'export const useDevices = () => lab.devices; export const useThisPc = () => "Desk";',
  'lib/use-load.ts': `import { useEffect } from 'preact/hooks';
    export const useLoad = (effect, deps) => useEffect(effect, deps); // the connection stands from the start`,
  'lib/ui.tsx': `import { h } from 'preact';
    export const Button = (props) => h('button', { class: props.class, disabled: props.disabled, onClick: props.onClick, onMouseDown: props.onMouseDown }, props.children);
    export const Icon = () => null;`,
  'settings/place.ts': 'export const PLACE = "pc"; export const pcTitle = (pc) => pc ?? "This PC"; export const thePc = "this PC";',
  'settings/security-switches.tsx': `import { createContext, h } from 'preact';
    export const SwitchRow = (props) => h('switch', { name: props.name }); export const ScopeList = () => null; export const SaveSecurity = createContext(undefined);`,
};
/** A stub that exports each name the real file exports (declared or passed on with `export { a as b }`), as a function that does nothing. */
function nothing(file: string): string {
  const source = readFileSync(file, 'utf8');
  const declared = [...source.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]!);
  const passed = [...source.matchAll(/export\s+\{([^}]*)\}/g)].flatMap((match) => match[1]!.split(','))
    .map((part) => part.trim()).filter((part) => part && !part.startsWith('type ')).map((part) => part.split(/\s+as\s+/).pop()!.trim());
  return [...new Set([...declared, ...passed])].map((name) => `export const ${name} = () => undefined;`).join('\n');
}

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { SecurityPage } from './settings/SecurityPage.tsx';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        if (!file.startsWith(UI)) return { path: file };
        const name = path.relative(UI, file).split(path.sep).join('/');
        return REAL.has(name) ? { path: file } : { path: file, namespace: 'stub', pluginData: name };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({
        contents: STUBS[args.pluginData as string] ?? nothing(args.path), loader: 'js', resolveDir: path.dirname(args.path),
      }));
    },
  }],
});

/** Waits for the state itself, not for a time. */
async function until(what: string, holds: () => boolean, seen: () => string = () => ''): Promise<void> {
  const end = Date.now() + 3_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}${seen() ? ` – the page shows: ${seen()}` : ''}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** The shipped default of a topic as the page must show it ({{name}} filled), '' where Autark ships none. */
function shipped(mode: SecurityMode, topic: SecurityTopic): string {
  const file = path.join(RESOURCES, 'security', mode, `${topic}.md`);
  return existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').trim().replaceAll('{{name}}', 'Ada') : '';
}

/** The fields' topics in the page's order. */
const ORDER: Record<SecurityMode, readonly SecurityTopic[]> = { trust: TRUST_TOPICS, secure: [...SECURITY_SWITCHES, ...SECURE_EXTRA_TOPICS] as SecurityTopic[] };

/**
 * Settings › Security of a company in `mode` whose person is Ada, on the real topic files of a fresh data folder.
 * `refuse`: security.topics fails with this; `member`: the session is a member's, whose allowed methods hold neither read nor save;
 * `self`: this PC's flags in the devices list (a member's PC, only their seat); `companyNote`: the text for the whole company it starts with.
 */
function app(mode: SecurityMode, options: { refuse?: string; member?: boolean; deviceSetup?: boolean; self?: { member?: true; seat?: true }; companyNote?: string } = {}) {
  const temp = tempDir('wf-sec-page-');
  const store = new Map<string, unknown>();
  const kv: LogKv = { get: <T>(ns: string, key: string) => store.get(`${ns}/${key}`) as T | undefined, set: (ns, key, value) => { store.set(`${ns}/${key}`, value); } };
  let settings = { profile: { name: 'Ada', company: 'Teydra', companyNote: options.companyNote }, onboarding: { deviceSetup: options.deviceSetup }, security: securityDefaults(mode) } as unknown as Settings;
  const silent = { debug() {}, info() {}, warn() {}, error() {} } as never;
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  // cut: an event does not arrive (a phone asleep, a save in the same moment); down: a save fails as when the connection goes
  // away, 'after' once it had arrived; hold: a save is under way until this settles.
  // unread: a read fails; lost: the connection goes away under this many saves and is back for the next.
  const wire: { cut: boolean; down?: 'before' | 'after'; hold?: Promise<void>; unread?: boolean; lost?: number } = { cut: false };
  const topics = new SecurityTopics({
    dataDir: temp.dir, resourcesDir: RESOURCES, settings: { get: () => settings }, kv, clock: clock(), log: silent,
    // as securityTopics() puts it on the bus
    onChange: (changed) => { if (!wire.cut) for (const listener of listeners.get('securityTexts.changed') ?? []) listener({ mode: changed }); },
  });
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const toasts: string[] = [];
  const lab = {
    settings,
    toasts,
    devices: [{ id: 'dev_desk', name: 'Desk', kind: 'pc', status: 'online', self: true, ...options.self }],
    on: (event: string, listener: (data: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
      return () => { listeners.get(event)!.delete(listener); };
    },
    can: (method: string) => !(options.member && ['security.topics', 'security.saveTopic'].includes(method)),
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'settings.get') return settings;
      if (method === 'settings.update') {
        settings = { ...settings, profile: { ...settings.profile, ...(params.profile as Partial<Settings['profile']>) } };
        return settings;
      }
      if (method === 'security.topics') {
        if (options.refuse) throw new Error(options.refuse);
        if (wire.unread) throw new Error('The disk is busy.');
        return topics.list(params.mode as SecurityMode);
      }
      if (method === 'security.saveTopic') {
        await wire.hold;
        if (wire.lost) { wire.lost--; throw new Error('Connection to the runtime was lost.'); }
        const save = () => topics.save(params.mode as SecurityMode, params.topic as SecurityTopic, params.text as string | null, { kind: 'person', name: 'Ada' }, params.base as string | undefined);
        if (wire.down === 'after') save();
        if (wire.down) throw new Error('Connection to the runtime was lost.');
        return save();
      }
      return [];
    },
  };
  const doc = { ...tinyDocument, activeElement: null as Node | null };
  const context = vm.createContext({ lab, document: doc, setTimeout, clearTimeout, queueMicrotask, console, navigator: {}, Error }); // the page's own Error: what the wire throws is one
  vm.runInContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const { page } = context as unknown as { page: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const root = new Node('main');
  page.render(page.h(page.SecurityPage, {}), root);
  const labelled = (label: string) => root.all('textarea').find((node) => node.attributes['aria-label'] === label);
  const device = () => labelled('For you: who uses which devices');
  const company = () => labelled('For the whole company: what holds for everyone');
  const fields = () => root.all('textarea').filter((node) => node !== device() && node !== company()); // topic files only
  const value = (field: Node) => String((field as unknown as { value?: string }).value ?? field.attributes.value ?? '');
  const field = (topic: SecurityTopic) => fields()[ORDER[mode].indexOf(topic)]!;
  const seen = () => `${fields().length} fields [${fields().map((area) => value(area).slice(0, 24)).join(' | ')}] ${root.textContent.slice(0, 400)}`;
  const box = (topic: SecurityTopic): Node => { // the topic's box, whose focus leaving saves (security-fields.tsx TopicField)
    let at: Node | null = field(topic);
    while (at && !/(^|\s)sec-topic(\s|$)/.test(at.attributes.class ?? '')) at = at.parentNode;
    assert.ok(at, `the box of ${topic}`);
    return at;
  };
  return {
    root, topics, calls, toasts, wire, fields, value, field, box, seen, device, company,
    changeDevice: (deviceUse: string) => { settings = { ...settings, profile: { ...settings.profile, deviceUse } }; },
    /** What the page sent to settings.update, each as its profile part. */
    patches: () => JSON.parse(JSON.stringify(calls.filter(({ method }) => method === 'settings.update').map(({ params }) => params.profile))) as unknown,
    file: (topic: string) => path.join(temp.dir, 'security', mode, `${topic}.md`),
    /** The person clicks into a field, types (it then holds `text`), leaves it. */
    enter: (topic: SecurityTopic) => { doc.activeElement = field(topic); },
    type: async (topic: SecurityTopic, text: string) => {
      doc.activeElement = Object.assign(field(topic), { blur: () => { doc.activeElement = null; box(topic).fire('focusout', { relatedTarget: null }); } });
      field(topic).fire('Input', { currentTarget: { value: text } });
      await until('the field holds what was typed', () => value(field(topic)) === text, seen);
    },
    leave: (topic: SecurityTopic) => { doc.activeElement = null; box(topic).fire('focusout', { relatedTarget: null }); },
    button: (topic: SecurityTopic, label: string) => box(topic).all('button').find((button) => button.textContent === label),
    /** Another device's save of the same company's text (null: its reset). */
    elsewhere: (topic: SecurityTopic, text: string | null) => { topics.save(mode, topic, text, { kind: 'phone', name: 'Ada' }); },
    saves: () => calls.filter((call) => call.method === 'security.saveTopic').length,
    away: () => { page.render(null, root); }, // another settings section
    done: () => { page.render(null, root); temp.cleanup(); },
  };
}

/** Long enough for a read or a save of this page to have come and gone. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

for (const mode of ['trust', 'secure'] as const) {
  test(`${mode}: every text field shows its whole default, editable, and a text with a default is never an "(optional)" note`, async () => {
    const shown = app(mode);
    try {
      await until('the texts are read', () => shown.fields().length === ORDER[mode].length && shown.fields().some((area) => shown.value(area) !== ''), shown.seen);
      const defaults = ORDER[mode].filter((topic) => shipped(mode, topic) !== '');
      assert.ok(defaults.length >= 6, `${mode}: the defaults ship (${defaults.join(', ')})`);
      ORDER[mode].forEach((topic, at) => {
        const area = shown.fields()[at]!;
        assert.equal(shown.value(area), shipped(mode, topic), `${mode}/${topic}: the full text in its field`);
        if (!(mode === 'trust' && topic === 'money') && !(mode === 'secure' && ['money', 'accounts', 'setup', 'captcha'].includes(topic))) {
          assert.equal(area.attributes.readOnly, undefined, `${mode}/${topic}: editable at once`);
        }
        if (shipped(mode, topic)) {
          assert.doesNotMatch(area.attributes.placeholder ?? '', /optional/, `${mode}/${topic}: no notes-only field in its place`);
          assert.notEqual(area.attributes['aria-label'], 'Note for the team', `${mode}/${topic}: an agreement, not a note`);
        }
      });
      assert.equal(shown.root.all('button').filter((button) => /\bsec-reset\b/.test(button.attributes.class ?? '')).length, 0, 'nothing to reset while every text is its default');
    } finally { shown.done(); }
  });

  test(`${mode}: a read that fails says so in one plain line, with no empty field under it`, async () => {
    const shown = app(mode, { refuse: 'The runtime is not reachable.' });
    try {
      await until('the failure shows', () => shown.root.textContent.includes('Could not read the security texts'), shown.seen);
      assert.equal(shown.root.textContent.split('Could not read the security texts: The runtime is not reachable.').length, 2, 'one line, with the reason');
      assert.equal(shown.fields().length, 0, `no blank field that reads as "nothing agreed" – ${shown.seen()}`);
      assert.ok(!shown.root.textContent.includes('These are written agreements, not access controls. They do not'), 'no empty Agreements group');
      assert.ok(shown.root.all('switch').length > 0, 'the switches stand as before');
    } finally { shown.done(); }
  });

  test(`${mode}: a member's session hears in one line that only the owner sees these texts, and gets no field`, async () => {
    const shown = app(mode, { refuse: 'This device is not allowed to do that.', member: true });
    try {
      const line = 'Only the owner of the organisation sees and changes these texts.';
      await until('the owner line shows', () => shown.root.textContent.includes(line), shown.seen);
      assert.equal(shown.root.textContent.split(line).length, 2, 'once');
      assert.ok(!shown.root.textContent.includes('Could not read') && !shown.root.textContent.includes('not allowed'), 'no technical error');
      assert.deepEqual([shown.device(), shown.company()], [undefined, undefined]);
      assert.equal(shown.fields().length, 0, `no field – ${shown.seen()}`);
    } finally { shown.done(); }
  });
}

test('Trust AI: one device agreement, not the PC choice, and no default written on open', async () => {
  const shown = app('trust', { deviceSetup: true });
  try {
    await until('the pending text', () => !!shown.device() && shown.root.textContent.includes('Not settled yet.'));
    assert.equal(shown.value(shown.device()!), '', 'only the answer is editable');
    assert.doesNotMatch(shown.root.textContent, /Current setting for this PC only/);
    assert.ok(!shown.root.all('switch').some((row) => row.attributes.name === 'pcUse'));
    assert.equal(shown.calls.some(({ method }) => method === 'settings.update'), false);
    const draft = 'Desk: we share it.\nPhone: ask me first.';
    const button = (label: string) => shown.root.all('button').find((node) => node.textContent === label);
    shown.device()!.fire('Input', { currentTarget: { value: draft } });
    await until('ready to save', () => !!button('Save'));
    shown.changeDevice('Desk: personal.'); // update event lost
    button('Save')!.fire('Click');
    await until('the choice', () => !!button('Save mine'), shown.seen);
    assert.equal(shown.value(shown.device()!), draft);
    assert.equal(shown.calls.some(({ method }) => method === 'settings.update'), false);
    button('Save mine')!.fire('Click');
    await until('saved', () => !button('Save mine') && shown.value(shown.device()!) === draft);
    assert.deepEqual(shown.patches(), [{ deviceUse: draft }]);
    const written = shown.calls.findIndex(({ method }) => method === 'settings.update');
    await until('defaults reloaded after the profile save even without an event', () =>
      shown.calls.slice(written + 1).some(({ method }) => method === 'security.topics'));
  } finally { shown.done(); }
});

test('Trust AI: the text for the whole company is a field of its own and saves without touching the personal one', async () => {
  const shown = app('trust');
  const secure = app('secure', { companyNote: 'Customer files stay on the office PC.' });
  try {
    await until('both fields', () => !!shown.device() && !!shown.company(), shown.seen);
    assert.match(shown.root.textContent, /For you[\s\S]*For the whole company/, 'the personal text first');
    assert.equal(shown.value(shown.company()!), '', 'the example is no text');
    shown.company()!.fire('Input', { currentTarget: { value: 'The office PC is for the team.' } });
    const save = () => shown.root.all('button').find((node) => node.textContent === 'Save');
    await until('ready to save', () => !!save(), shown.seen);
    save()!.fire('Click');
    await until('saved', () => !save() && shown.value(shown.company()!) === 'The office PC is for the team.', shown.seen);
    assert.deepEqual(shown.patches(), [{ companyNote: 'The office PC is for the team.' }]);
    assert.equal(shown.value(shown.device()!), '', 'the personal text stays as it was');
    assert.equal(secure.company(), undefined, 'Secure shows neither');
    assert.doesNotMatch(secure.root.textContent, /Customer files/);
  } finally { shown.done(); secure.done(); }
});

test('Trust AI: on a member\'s PC the company\'s text is there to read; a member with a company of their own writes theirs', async () => {
  const companyNote = 'Customer files stay on the office PC.';
  const seat = app('trust', { self: { member: true, seat: true }, companyNote });
  const own = app('trust', { self: { member: true }, companyNote });
  try {
    await until('both pages', () => !!seat.company() && !!own.company(), seat.seen);
    assert.equal(seat.value(seat.company()!), companyNote);
    assert.equal(seat.company()!.attributes.readOnly, 'true');
    assert.match(seat.root.textContent, /Set by a CEO of the company, from their device/);
    assert.equal(seat.device()!.attributes.readOnly, undefined, 'their own text stays theirs');
    assert.equal(own.company()!.attributes.readOnly, undefined);
  } finally { seat.done(); own.done(); }
});

test('the legacy PC choice stays local and is editable only in Secure', () => {
  const trust = app('trust');
  const secure = app('secure');
  try {
    assert.equal(trust.value(trust.device()!), '');
    assert.match(trust.root.textContent, /Current setting for this PC only/);
    assert.equal(secure.device(), undefined);
    assert.ok(secure.root.all('switch').some((row) => row.attributes.name === 'pcUse'));
  } finally { trust.done(); secure.done(); }
});

test('an edit saves on leaving the field and is what agents read; "Reset to default" brings the default back without a file', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish') && shipped('trust', 'publish') !== '', shown.seen);
    await shown.type('publish', 'Ask Ada before every post.');
    shown.leave('publish');
    await until('saved', () => existsSync(shown.file('publish')), shown.seen);
    const saves = shown.calls.filter((call) => call.method === 'security.saveTopic').map((call) => call.params);
    assert.deepEqual(JSON.parse(JSON.stringify(saves)), [{ mode: 'trust', topic: 'publish', text: 'Ask Ada before every post.', base: shipped('trust', 'publish') }]); // the page's objects come from the vm's realm
    assert.equal(shown.topics.text('trust', 'publish'), 'Ask Ada before every post.', 'what agents read');
    await until('the field shows the saved text', () => shown.value(shown.field('publish')) === 'Ask Ada before every post.');

    const reset = () => shown.root.all('button').find((button) => /\bsec-reset\b/.test(button.attributes.class ?? '') && button.textContent === 'Reset to default');
    await until('"Reset to default" stands over the changed text', () => Boolean(reset()));
    reset()!.fire('Click');
    await until('the file goes', () => !existsSync(shown.file('publish')));
    await until('the default shows again', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'));
    assert.equal(shown.topics.text('trust', 'publish'), shipped('trust', 'publish'));
    assert.equal(reset(), undefined, 'no reset while the default stands');
  } finally { shown.done(); }
});

test('a text saved, reset or edited in its file elsewhere shows on the open page, also in a field the person only clicked into', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    shown.elsewhere('publish', 'Post on Fridays only.');
    await until('the other device\'s text shows', () => shown.value(shown.field('publish')) === 'Post on Fridays only.', shown.seen);
    shown.elsewhere('publish', null);
    await until('its reset shows', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    shown.elsewhere('publish', 'Post on Fridays only.');
    writeFileSync(shown.file('publish'), 'Post on Mondays only.\n'); // an agent or an editor; the data folder's watcher calls reconcile
    shown.topics.reconcile();
    await until('the edited file shows', () => shown.value(shown.field('publish')) === 'Post on Mondays only.', shown.seen);

    shown.enter('publish');
    shown.elsewhere('publish', 'Post on Sundays only.');
    await until('a field nothing was typed in follows too', () => shown.value(shown.field('publish')) === 'Post on Sundays only.', shown.seen);
    shown.leave('publish');
    await settle();
    assert.equal(shown.saves(), 0, 'leaving it writes nothing back');
    assert.equal(shown.topics.text('trust', 'publish'), 'Post on Sundays only.');
  } finally { shown.done(); }
});

for (const heard of [true, false]) {
  test(`a text changed elsewhere while the person types (${heard ? 'the page hears of it' : 'the event is lost'}): the typed text stays, saving it does not overwrite the other one, the person decides`, async () => {
    const shown = app('trust');
    const NOTE = 'This text was changed elsewhere meanwhile';
    try {
      await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
      shown.wire.cut = !heard;
      await shown.type('publish', 'Mine.');
      shown.elsewhere('publish', 'Theirs.');
      await settle();
      assert.equal(shown.value(shown.field('publish')), 'Mine.', 'never replaced under the person\'s fingers');

      shown.leave('publish');
      await until('the save came', () => shown.saves() === 1);
      await settle();
      assert.equal(shown.topics.text('trust', 'publish'), 'Theirs.', 'the other device\'s text is not overwritten');
      assert.equal(shown.value(shown.field('publish')), 'Mine.', 'and the typed one is still there');
      await until('the field says so', () => shown.box('publish').textContent.includes(NOTE), shown.seen);
      assert.deepEqual(shown.toasts, [], 'said at the field, not as a failure');

      shown.enter('publish'); // looks into it again and leaves: still nobody's decision
      shown.leave('publish');
      await settle();
      assert.equal(shown.topics.text('trust', 'publish'), 'Theirs.');

      if (heard) {
        shown.button('publish', 'Save mine')!.fire('Click');
        await until('the person\'s own text is saved', () => shown.topics.text('trust', 'publish') === 'Mine.', shown.seen);
      } else {
        shown.button('publish', 'Use the new text')!.fire('Click');
        await until('the other text stands in the field', () => shown.value(shown.field('publish')) === 'Theirs.', shown.seen);
        shown.leave('publish');
        await settle();
        assert.equal(shown.topics.text('trust', 'publish'), 'Theirs.');
      }
      await until('the note goes', () => !shown.box('publish').textContent.includes(NOTE), shown.seen);
      assert.equal(shown.value(shown.field('publish')), shown.topics.text('trust', 'publish'));
    } finally { shown.done(); }
  });
}

test('a save refused after the person went to another page is said in a toast: the words are not saved and no field shows it', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    let arrive = () => {};
    shown.wire.hold = new Promise((resolve) => { arrive = resolve; });
    await shown.type('publish', 'Mine.');
    shown.elsewhere('publish', 'Theirs.');
    shown.leave('publish'); // the click on another section takes the focus, then the page goes
    shown.away();
    arrive();
    await until('the toast', () => shown.toasts.length > 0);
    await settle();
    assert.equal(shown.toasts.length, 1, 'once');
    assert.match(shown.toasts[0]!, /^Could not save the text: This text was changed elsewhere meanwhile/);
    assert.equal(shown.topics.text('trust', 'publish'), 'Theirs.');
  } finally { shown.done(); }
});

test('a save that fails keeps the typed words in the field and says so there; "Save again" saves them, "Discard" drops them', async () => {
  const shown = app('trust');
  const NOTE = 'Your text is not saved yet.';
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    shown.wire.down = 'before';
    await shown.type('publish', 'Mine.');
    shown.leave('publish');
    await until('the field says so', () => shown.box('publish').textContent.includes(NOTE), shown.seen);
    assert.equal(shown.value(shown.field('publish')), 'Mine.');
    shown.button('publish', 'Save again')!.fire('Click');
    await until('it tried again', () => shown.saves() === 2);
    await settle();
    assert.ok(shown.box('publish').textContent.includes(NOTE) && shown.value(shown.field('publish')) === 'Mine.', shown.seen());

    shown.wire.down = undefined;
    shown.button('publish', 'Save again')!.fire('Click');
    await until('saved', () => shown.topics.text('trust', 'publish') === 'Mine.', shown.seen);
    await until('the note goes', () => !shown.box('publish').textContent.includes(NOTE), shown.seen);

    shown.wire.down = 'before';
    await shown.type('publish', 'Not this.');
    shown.leave('publish');
    await until('the field says so again', () => shown.box('publish').textContent.includes(NOTE), shown.seen);
    shown.button('publish', 'Discard')!.fire('Click');
    await until('the saved text stands again', () => shown.value(shown.field('publish')) === 'Mine.' && !shown.box('publish').textContent.includes(NOTE), shown.seen);
  } finally { shown.done(); }
});

test('a save whose answer got lost although it arrived: the change that comes back clears the note', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    shown.wire.down = 'after';
    shown.wire.cut = true; // the event was lost with the connection
    await shown.type('publish', 'Mine.');
    shown.leave('publish');
    await until('the field says so', () => shown.box('publish').textContent.includes('Your text is not saved yet.'), shown.seen);
    shown.wire.cut = false;
    shown.elsewhere('money', 'Up to 20 euros.'); // any change: the page reads the texts anew
    await until('the note goes', () => !shown.box('publish').textContent.includes('not saved yet'), shown.seen);
    assert.equal(shown.value(shown.field('publish')), 'Mine.');
  } finally { shown.done(); }
});

test('"Reset to default" on a page that missed a change does not remove the newer text; the field shows it first', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    shown.elsewhere('publish', 'First.');
    await until('the text shows', () => shown.value(shown.field('publish')) === 'First.', shown.seen);
    shown.wire.cut = true;
    shown.elsewhere('publish', 'Second.');
    shown.button('publish', 'Reset to default')!.fire('Click');
    await until('the field shows the newer text', () => shown.value(shown.field('publish')) === 'Second.', shown.seen);
    assert.equal(shown.topics.text('trust', 'publish'), 'Second.');
    assert.equal(shown.toasts.length, 1, 'the person hears why');
    await settle();
    shown.button('publish', 'Reset to default')!.fire('Click');
    await until('the second click resets the text that is shown', () => shown.topics.text('trust', 'publish') === shipped('trust', 'publish'), shown.seen);
  } finally { shown.done(); }
});

for (const mode of ['trust', 'secure'] as const) {
  test(`${mode}: a later read that fails keeps the fields and the words being typed, and says it above them`, async () => {
    const shown = app(mode);
    try {
      await until('the texts are read', () => shown.fields().length === ORDER[mode].length && shown.fields().some((area) => shown.value(area) !== ''), shown.seen);
      await shown.type('publish', 'Mine.');
      const area = shown.field('publish');
      shown.wire.unread = true;
      shown.elsewhere('message', 'Theirs.'); // any change: the page reads the texts anew
      await until('the failure shows', () => shown.root.textContent.includes('Could not read the security texts again: The disk is busy.'), shown.seen);
      assert.equal(shown.fields().length, ORDER[mode].length, 'every field stands');
      assert.equal(shown.field('publish'), area, 'the same field, not a new one');
      assert.equal(shown.value(area), 'Mine.');
      shown.wire.unread = false;
      shown.elsewhere('message', 'Theirs again.');
      await until('the line goes', () => !shown.root.textContent.includes('Could not read'), shown.seen);
      shown.leave('publish');
      await until('saved', () => shown.topics.text(mode, 'publish') === 'Mine.', shown.seen);
    } finally { shown.done(); }
  });
}

test('a reset that fails while words stand typed keeps them and says they are not saved', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    shown.elsewhere('publish', 'First.');
    await until('the text shows', () => shown.value(shown.field('publish')) === 'First.', shown.seen);
    shown.wire.down = 'before';
    shown.button('publish', 'Reset to default')!.fire('Click');
    await until('the person hears of it', () => shown.toasts.length === 1);
    await settle();
    assert.ok(!shown.box('publish').textContent.includes('not saved yet'), 'nothing typed, nothing to save');

    await shown.type('publish', 'Mine.');
    shown.button('publish', 'Reset to default')!.fire('Click');
    await until('the field says so', () => shown.box('publish').textContent.includes('Your text is not saved yet.'), shown.seen);
    assert.equal(shown.value(shown.field('publish')), 'Mine.');
    assert.equal(shown.topics.text('trust', 'publish'), 'First.');
  } finally { shown.done(); }
});

test('a save whose answer got lost: the note goes too when only a space at the end differs, and the field follows its text again', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    shown.wire.down = 'after';
    shown.wire.cut = true;
    await shown.type('publish', 'Mine. ');
    shown.leave('publish');
    await until('the field says so', () => shown.box('publish').textContent.includes('Your text is not saved yet.'), shown.seen);
    shown.wire.cut = false;
    shown.elsewhere('money', 'Up to 20 euros.');
    await until('the note goes', () => !shown.box('publish').textContent.includes('not saved yet'), shown.seen);
    shown.elsewhere('publish', 'Theirs.');
    await until('the newer text shows', () => shown.value(shown.field('publish')) === 'Theirs.', shown.seen);
  } finally { shown.done(); }
});

test('words typed on while the first save is under way are saved over it, without a note about a change elsewhere', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    let arrive = () => {};
    shown.wire.hold = new Promise((resolve) => { arrive = resolve; });
    await shown.type('publish', 'One.');
    shown.leave('publish');
    await shown.type('publish', 'One. Two.');
    shown.leave('publish');
    await settle();
    arrive();
    await until('the later words are saved', () => shown.topics.text('trust', 'publish') === 'One. Two.', shown.seen);
    await settle();
    assert.ok(!/changed elsewhere|not saved yet/.test(shown.box('publish').textContent), shown.seen());
    assert.equal(shown.value(shown.field('publish')), 'One. Two.');
    assert.deepEqual(shown.toasts, []);
  } finally { shown.done(); }
});

test('the page left as the connection goes away under the save: it is sent again and arrives', async () => {
  const shown = app('trust');
  try {
    await until('the texts are read', () => shown.value(shown.field('publish')) === shipped('trust', 'publish'), shown.seen);
    let arrive = () => {};
    shown.wire.hold = new Promise((resolve) => { arrive = resolve; });
    shown.wire.lost = 1;
    await shown.type('publish', 'Mine.');
    shown.leave('publish');
    shown.away();
    await settle(); // the page's cleanup runs after the next frame
    arrive();
    await until('it arrived', () => shown.topics.text('trust', 'publish') === 'Mine.');
    assert.equal(shown.saves(), 2);
    assert.deepEqual(shown.toasts, []);
  } finally { shown.done(); }
});
