// The form for a plugin's settings (ui/settings/PluginSettings.tsx), drawn for real: what is missing is said at a glance, Save
// sends what changed and nothing else, a key goes in and is never shown again, and what is typed outlives an error, a lost
// connection and a change from elsewhere. The real form, its rules and the page's controls run here over a small DOM stand-in; the connection and the
// session are stand-ins that record each call, and the list of a choice is a plain <select>.
// Owns: these stand-ins and assertions. Never: talks to a runtime, or tests which values the runtime takes.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { PluginField, PluginValue } from '../../../src/shared/api/methods-plugin-settings.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const REAL = /(settings[\\/](PluginSettings\.tsx|controls\.tsx|plugin-settings-draft\.ts)|lib[\\/]((ui|dialog|panel)\.tsx|use-load\.ts))$/;
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { call: (method, params) => globalThis.answer(method, params), on: (topic, run) => { globalThis.heard[topic] = run; return () => { delete globalThis.heard[topic]; }; }, onOpen: () => () => {} };
    export const errorText = (cause) => cause.message;`,
  'session.ts': 'export const can = () => !globalThis.blocked; export const blockedNote = () => globalThis.blocked; export const session = { value: {} };',
  'connection-line.ts': 'export const down = { get value() { return globalThis.offline; } };',
  'place.ts': "export const thePc = 'this PC';",
  'select.tsx': `import { h } from 'preact';
    export const Select = (props) => h('select', { 'aria-label': props.label, value: props.value, disabled: props.disabled, onChange: (event) => props.onChange(event.currentTarget.value) },
      props.options.map((option) => h('option', { value: option.value }, option.label)));`,
};
/** Everything else under src/ui: each name the real file exports, as a function that does nothing. */
const nothing = (file: string) => [...new Set([...readFileSync(file, 'utf8')
  .matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]))]
  .map((name) => `export const ${name} = () => undefined;`).join('\n');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact';
    export { PluginSettings, useSettingsOpen } from './settings/PluginSettings.tsx';` },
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

const KEPT = "Autark keeps the key encrypted, here and on your other linked PCs, and hands it to this plugin's program. The program can use it and send it anywhere.";
const field = (name: string, type: PluginField['type'], more: Partial<PluginField> = {}): PluginField => ({ name, type, label: name, optional: false, set: more.value !== undefined, ...more });
const TOWN = field('town', 'string', { label: 'your town' });
const UNIT = field('unit', 'choice', { choices: ['C', 'F'], value: 'C' });
const TOKEN = field('token', 'key', { label: 'from your account at example.com' });

const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setTimeout(resolve, 4)); };
type Values = Record<string, PluginValue | null>;
interface Setup {
  fields: PluginField[];
  instead?: boolean;
  /** Its plugin has no program of its own. */
  pageOnly?: boolean;
  /** The names of keys that stay in the catalog when they are taken out. */
  kept?: string[];
  blocked?: string;
  /** What plugins.settings is refused with. */
  unread?: string;
  /** The connection is gone before the form is opened. */
  offline?: boolean;
}

/** The form over a runtime that keeps what it is given, as the real one does. */
async function form(setup: Setup) {
  const at = { fields: setup.fields, unread: setup.unread, refuse: '', hold: undefined as Promise<void> | undefined };
  const sent: Values[] = [];
  const focused: string[] = [];
  let reads = 0;
  const answer = () => ({ fields: structuredClone(at.fields), needs: [] });
  const element = (name: string) => {
    const node = new Node(name);
    return Object.assign(node, {
      style: {}, focus: () => { focused.push(node.attributes['aria-label'] ?? node.attributes.type ?? name); active = node; },
      querySelector: (tag: string) => node.all(tag)[0] ?? null,
    });
  };
  const body = new Node('body');
  let active: Node = body;
  const context: Record<string, unknown> = {
    document: Object.defineProperty(Object.assign(new Node('#document'), tinyDocument, { body, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
      'activeElement', { get: () => (body.contains(active) ? active : body) }), // as in a browser: what is taken away has no focus
    console, setTimeout, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    heard: {}, blocked: setup.blocked, offline: setup.offline === true,
    answer: async (method: string, params: { id: string; values: Values }) => {
      assert.equal(params.id, 'weather');
      if (method === 'plugins.settings') {
        reads += 1;
        if (at.unread) throw new Error(at.unread);
        const now = answer();
        await at.hold;
        return now;
      }
      assert.equal(method, 'plugins.set');
      sent.push(JSON.parse(JSON.stringify(params.values)) as Values);
      if (at.refuse) throw new Error(at.refuse);
      at.fields = at.fields.map((one) => {
        const value = params.values[one.name];
        if (value === undefined) return one;
        const { value: _, from: __, ...rest } = one;
        return value === null ? { ...rest, set: false } : { ...rest, set: true, ...(one.type === 'key' ? {} : { value }) };
      });
      return { ...answer(), ...(setup.kept && Object.values(params.values).includes(null) ? { kept: setup.kept } : {}) };
    },
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  const { h, render, PluginSettings } = context.page as { h: (type: unknown, props: object) => unknown; render: (what: unknown, into: Node) => void; PluginSettings: unknown };
  const draw = async () => {
    render(h(PluginSettings, { plugin: { id: 'weather', title: 'Weather', ...(setup.pageOnly ? {} : { code: { status: 'running' } }) }, instead: setup.instead }), root);
    await settle();
  };
  await draw();
  const nameOf = (node: Node) => node.attributes['aria-label'] ?? node.textContent.trim();
  const buttons = () => root.all('button').filter((one) => one.attributes.role !== 'switch').map(nameOf);
  const named = (tag: string, name: string): Node => {
    const node = root.all(tag).find((one) => nameOf(one) === name);
    assert.ok(node, `a ${tag} "${name}" among: ${root.all(tag).map(nameOf).join(', ')}`);
    return node;
  };
  const input = (label: string): Node => {
    const id = root.all('label').find((one) => one.textContent.startsWith(label))?.attributes.for;
    const node = id === undefined ? undefined : root.all('input').find((one) => one.attributes.id === id);
    assert.ok(node, `a field "${label}"`);
    return node;
  };
  const fire = (node: Node, type: string, target: object = node, more: object = {}) => {
    const event = { currentTarget: target, target, preventDefault() {}, stopPropagation() {}, ...more };
    node.fire(type, event);
    node.fire(type.toLowerCase(), event);
  };
  const enter = async () => { fire(root.all('form')[0]!, 'Submit'); await settle(); };
  return {
    at, sent, focused, root, buttons, enter,
    /** The connection goes or comes back, as the app says it. */
    async connected(yes: boolean) { context.offline = !yes; await draw(); },
    /** Draws a row that opens the form as the page does, and says whether it is open. */
    async row(missing: boolean) {
      const { useSettingsOpen } = context.page as { useSettingsOpen: (missing: boolean) => [boolean, () => void] };
      const into = body.appendChild(new Node('div'));
      const now = { open: false, toggle: () => {} };
      const Row = (props: { missing: boolean }) => { [now.open, now.toggle] = useSettingsOpen(props.missing); return null; };
      const draw = async (next: boolean) => { render(h(Row, { missing: next }), into); await settle(); return now.open; };
      await draw(missing);
      return { draw, open: () => now.open, async toggle() { now.toggle(); await settle(); return now.open; } };
    },
    reads: () => reads,
    text: () => root.textContent,
    html: () => { const all = (node: Node): string => `${JSON.stringify(node.attributes)}${node.nodeType === 3 ? node.data : ''}${node.childNodes.map(all).join('')}`; return all(root); },
    alerts: () => ['span', 'div'].flatMap((tag) => root.all(tag)).filter((one) => one.attributes.role === 'alert').map((one) => one.textContent),
    input, choice: (label: string) => named('select', label),
    has: (tag: string) => root.all(tag).length,
    off: (name: string) => named('button', name).attributes.disabled !== undefined,
    /** `fingers`: how often a mouse or finger clicked; 0 is the keyboard. */
    async click(name: string, fingers = 1) {
      const button = named('button', name);
      active = button;
      assert.equal(button.attributes.disabled, undefined, `"${name}" can be pressed`);
      if (button.attributes.type === 'submit') return enter();
      fire(button, 'Click', button, { detail: fingers });
      return settle();
    },
    async pressEnter(label: string) { active = input(label); fire(active, 'KeyDown', active, { key: 'Enter' }); await enter(); },
    async type(label: string, value: string) { fire(input(label), 'Input', { value }); await settle(); },
    async pick(label: string, option: string) {
      const list = named('select', label);
      const value = list.all('option').find((one) => one.textContent === option)?.attributes.value;
      assert.ok(value !== undefined, `an option "${option}"`);
      fire(list, 'Change', { value });
      await settle();
    },
    async hear(fields: PluginField[]) { at.fields = fields; (context.heard as Record<string, (event: object) => void>)['plugins.updated']!({}); await settle(); },
  };
}

test('what is missing is said in one sentence and marked at its field; what is there shows its value', async () => {
  const at = await form({ fields: [TOWN, UNIT, TOKEN, field('note', 'string', { optional: true })] });
  assert.match(at.text(), /Weather needs this before it can work: your town, a key \(from your account at example\.com\)/);
  assert.match(at.text(), /Your town Missing/);
  assert.match(at.text(), /Key: from your account at example\.com Missing/);
  assert.match(at.text(), /Note \(optional\)/);
  assert.equal(at.text().split('Missing').length, 3, 'the choice has a value, the note may stay empty');
  assert.equal(at.choice('Unit').attributes.value, '"C"');
  assert.ok(at.off('Save'), 'nothing to save yet');
});

test('Save sends what changed and nothing else, and says so until the next letter', async () => {
  const at = await form({ fields: [TOWN, UNIT, field('days', 'integer', { value: 3 })] });
  await at.type('Your town', ' Graz ');
  await at.type('Days', '3');
  await at.click('Save');
  assert.deepEqual(at.sent, [{ town: 'Graz' }]);
  assert.equal(at.input('Your town').attributes.value, 'Graz');
  assert.doesNotMatch(at.text(), /Missing|needs this/);
  assert.match(at.text(), /Saved/);
  assert.ok(at.off('Save'));
  await at.type('Your town', 'Linz');
  assert.doesNotMatch(at.text(), /Saved/);
  await at.enter();
  assert.deepEqual(at.sent[1], { town: 'Linz' }, 'Enter saves too');
});

test('an emptied field takes its value out; an empty one that was empty is no change', async () => {
  const at = await form({ fields: [field('town', 'string', { value: 'Graz', optional: true }), field('note', 'string', { optional: true })] });
  await at.type('Note', '  ');
  assert.ok(at.off('Save'));
  await at.type('Town', '');
  await at.click('Save');
  assert.deepEqual(at.sent, [{ town: null }]);
});

test('numbers go out as numbers, with a comma too; what is none is said at its field and nothing is sent', async () => {
  const at = await form({ fields: [field('limit', 'number'), field('days', 'integer')] });
  await at.type('Limit', 'ten');
  await at.type('Days', '1.5');
  assert.deepEqual(at.alerts(), [], 'not while typing');
  await at.click('Save');
  assert.deepEqual(at.alerts(), ['Enter a number', 'Enter a whole number']);
  const problem = at.root.all('span').find((one) => one.attributes.id === at.input('Limit').attributes['aria-describedby']);
  assert.equal(problem?.textContent, 'Enter a number', 'a screen reader says it with the field');
  assert.deepEqual(at.sent, []);
  await at.type('Limit', '2,5');
  await at.type('Days', '7');
  assert.deepEqual(at.alerts(), []);
  await at.click('Save');
  assert.deepEqual(at.sent, [{ limit: 2.5, days: 7 }]);
});

test('a choice sends the very entry, so 1 stays a number; an optional one can be taken back', async () => {
  const at = await form({ fields: [field('size', 'choice', { choices: [1, '1', 2] }), field('unit', 'choice', { choices: ['C', 'F'], value: 'C', optional: true })] });
  await at.pick('Size', '2');
  await at.pick('Unit', 'Not set');
  await at.click('Save');
  assert.deepEqual(at.sent, [{ size: 2, unit: null }]);
});

test('a switch nobody touched yet is saved as the "off" it shows; an optional one is left alone', async () => {
  const at = await form({ fields: [field('alerts', 'boolean'), field('sound', 'boolean', { optional: true })] });
  await at.click('Save');
  assert.deepEqual(at.sent, [{ alerts: false }]);
  await at.click('Alerts');
  await at.click('Save');
  assert.deepEqual(at.sent[1], { alerts: true });
});

test('a key is typed into a password field, goes out once and is nowhere in the window afterwards', async () => {
  const at = await form({ fields: [TOKEN] });
  assert.equal(at.input('Key: from').attributes.type, 'password');
  assert.equal(at.text().split(KEPT).length, 2, 'the sentence on what happens to it, once');
  await at.type('Key: from', ' abc-123 ');
  await at.click('Save');
  assert.deepEqual(at.sent, [{ token: 'abc-123' }]);
  assert.equal(at.has('input'), 0);
  assert.doesNotMatch(at.html(), /abc-123/);
  assert.equal(at.text().split(KEPT).length, 2);
  await at.click('Replace: Key: from your account at example.com');
  assert.equal(at.input('Key: from').attributes.value, '', 'the typed key left the state');
  assert.deepEqual(at.focused, ['password']);
});

test('a saved key: Cancel leaves it, Replace sends the new one, Remove asks first', async () => {
  const at = await form({ fields: [field('token', 'key', { label: 'API key', set: true })] });
  assert.deepEqual(at.buttons(), ['Replace: API key', 'Remove: API key', 'Save']);
  await at.click('Replace: API key');
  await at.type('API key', 'half');
  await at.click('Cancel: API key');
  assert.ok(at.off('Save'), 'the half typed one is forgotten');
  await at.click('Replace: API key');
  await at.type('API key', 'new-one');
  await at.click('Save');
  assert.deepEqual(at.sent, [{ token: 'new-one' }]);
  assert.equal(at.has('input'), 0, 'it shows as saved again');
  await at.click('Remove: API key');
  assert.match(at.text(), /Remove this key\? The plugin then waits until it has another one\./);
  assert.equal(at.sent.length, 1, 'only asked so far');
  await at.click('Remove key: API key');
  assert.deepEqual(at.sent[1], { token: null });
  assert.equal(at.input('API key').attributes.type, 'password');
  assert.match(at.text(), /Removed/);
  assert.doesNotMatch(at.text(), /Saved/);
});

test('a removed key that stays in the catalog is named, and offered again in the same words', async () => {
  const from = [{ id: 'sec_1', label: 'Weather: API key' }];
  const at = await form({ fields: [field('token', 'key', { label: 'API key', set: true, optional: true })], kept: ['Weather: API key'] });
  await at.click('Remove: API key');
  await at.click('Remove key: API key');
  assert.match(at.text(), /Weather: API key stays in Settings › Secrets: something else may still use it\./);
  assert.doesNotMatch(at.text(), /Removed|Saved/);
  await at.hear([field('token', 'key', { label: 'API key', optional: true, from })]);
  assert.match(at.text(), /Saved in Settings › Secrets for this plugin: Weather: API key/);
  await at.click('Use it: Weather: API key');
  assert.equal(at.text().split('Saved').length, 2, 'the field says it, and nothing says it twice');
});

test('with the keyboard the focus goes on to what took the place of the pressed button; a finger moves none', async () => {
  const at = await form({ fields: [field('token', 'key', { label: 'API key', set: true })] });
  await at.click('Remove: API key', 0);
  await at.click('Cancel: API key', 0);
  assert.deepEqual(at.focused, ['Cancel: API key', 'Replace: API key'], 'the safe one first');
  await at.click('Replace: API key', 0);
  await at.type('API key', 'new-one');
  await at.pressEnter('API key');
  assert.deepEqual(at.sent, [{ token: 'new-one' }]);
  assert.deepEqual(at.focused.slice(2), ['password', 'Replace: API key']);
  await at.click('Remove: API key', 0);
  await at.click('Remove key: API key', 0);
  assert.deepEqual(at.focused.slice(4), ['Cancel: API key', 'password']);

  const touched = await form({ fields: [field('token', 'key', { label: 'API key', set: true })] });
  await touched.click('Remove: API key');
  await touched.click('Remove key: API key');
  assert.deepEqual(touched.focused, [], 'no keyboard opens over the page on a phone');
});

test('a plugin without a program is handed no key, and the field does not say so', async () => {
  const at = await form({ fields: [TOKEN], pageOnly: true });
  assert.match(at.text(), /Autark keeps the key encrypted, here and on your other linked PCs\./);
  assert.doesNotMatch(at.text(), /program/);
});

test('a key the form of this plugin once saved is used with one click, and what is typed elsewhere stays', async () => {
  const at = await form({ fields: [TOWN, { ...TOKEN, from: [{ id: 'sec_1', label: 'Weather key' }] }] });
  assert.match(at.text(), /Saved in Settings › Secrets for this plugin: Weather key/);
  await at.type('Your town', 'Gra');
  await at.click('Use it: Weather key');
  assert.deepEqual(at.sent, [{ token: 'secret://sec_1' }]);
  assert.equal(at.input('Your town').attributes.value, 'Gra');
  assert.doesNotMatch(at.text(), /Use it/);
});

test('an error stands at the form in its own words, and everything typed is still there to try again', async () => {
  const at = await form({ fields: [TOWN, TOKEN] });
  at.at.refuse = 'The town is longer than 200 characters';
  await at.type('Your town', 'Graz');
  await at.type('Key: from', 'abc-123');
  await at.click('Save');
  assert.deepEqual(at.alerts(), ['The town is longer than 200 characters']);
  assert.equal(at.input('Your town').attributes.value, 'Graz');
  assert.equal(at.input('Key: from').attributes.value, 'abc-123');
  at.at.refuse = '';
  await at.click('Save');
  assert.deepEqual(at.sent[1], { town: 'Graz', token: 'abc-123' });
  assert.deepEqual(at.alerts(), []);
});

test('a change from elsewhere reaches the other fields; the one being typed in keeps its text', async () => {
  const at = await form({ fields: [TOWN, UNIT] });
  await at.type('Your town', 'Gra');
  await at.hear([{ ...TOWN, set: true, value: 'Wien' }, { ...UNIT, value: 'F' }]);
  assert.equal(at.input('Your town').attributes.value, 'Gra');
  assert.equal(at.choice('Unit').attributes.value, '"F"');
});

test('a typed key does not become readable when the author turns the field into a plain one', async () => {
  const at = await form({ fields: [TOKEN] });
  await at.type('Key: from', 'abc-123');
  await at.hear([field('token', 'string')]);
  assert.equal(at.input('Token').attributes.value, '');
  assert.doesNotMatch(at.html(), /abc-123/);
});

test('a slow read that began before the save does not put the old value back', async () => {
  const at = await form({ fields: [TOWN] });
  let go = () => {};
  at.at.hold = new Promise((resolve) => { go = resolve; });
  await at.hear([TOWN]);
  at.at.hold = undefined;
  await at.type('Your town', 'Graz');
  await at.click('Save');
  go();
  await settle();
  assert.equal(at.input('Your town').attributes.value, 'Graz');
  assert.equal(at.reads(), 3, 'it asked once more instead');
});

test('the author\'s words are text, never markup', async () => {
  const at = await form({ fields: [field('town', 'string', { label: '<b>your</b> **town** <img src=x>' })] });
  assert.match(at.text(), /<b>your<\/b> \*\*town\*\* <img src=x>/);
  assert.equal(at.has('b') + at.has('img') + at.has('strong'), 0);
});

test('without a connection what is typed stays and nothing is sent, not later either; back again, one Save sends it', async () => {
  const at = await form({ fields: [TOWN, field('token', 'key', { set: true }), field('second', 'key', { from: [{ id: 'k1', label: 'Weather key' }] })] });
  await at.type('Your town', 'Graz');
  await at.click('Remove: Token');
  await at.connected(false);
  assert.equal(at.input('Your town').attributes.value, 'Graz');
  assert.match(at.text(), /Not connected to this PC\. What you typed stays; you can save it once the connection is back\./);
  assert.deepEqual(['Save', 'Remove key: Token', 'Use it: Weather key', 'Cancel: Token'].map(at.off), [true, true, true, false]);
  await at.type('Your town', 'Graz West');
  await at.enter();
  assert.deepEqual(at.sent, []);
  await at.connected(true);
  assert.deepEqual(at.sent, [], 'coming back sends nothing by itself');
  assert.doesNotMatch(at.text(), /Not connected/);
  await at.click('Save');
  assert.deepEqual(at.sent, [{ town: 'Graz West' }]);
});

test('opened without a connection it says so instead of turning for ever', async () => {
  const at = await form({ fields: [TOWN], unread: 'The connection was lost', offline: true });
  assert.match(at.text(), /Not connected to this PC\. The settings show here once this device is connected again\./);
  assert.deepEqual(at.buttons(), []);
});

test('a device that may not change it sees the state, why, and nothing to press', async () => {
  const at = await form({ fields: [TOWN, field('token', 'key', { set: true })], blocked: 'Open the HTTPS address to do this' });
  assert.match(at.text(), /Open the HTTPS address to do this/);
  assert.deepEqual(at.buttons(), []);
  assert.notEqual(at.input('Your town').attributes.disabled, undefined);
});

test('in place of the dashboard it has the plugin\'s title and says why it stands there', async () => {
  const at = await form({ fields: [TOWN], instead: true });
  assert.deepEqual(at.root.all('h3').map((one) => one.textContent), ['Weather']);
  assert.match(at.text(), /It needs this before its dashboard can open: your town/);
});

test('under a row it is open while something is missing and stays when the last value is saved; else as the person left it', async () => {
  const at = await form({ fields: [] });
  const waiting = await at.row(true);
  assert.equal(waiting.open(), true);
  assert.equal(await waiting.draw(false), true, 'it does not close under the hand that saved');
  assert.equal(await waiting.toggle(), false);
  assert.equal(await waiting.draw(true), true, 'something is missing again');
  const complete = await at.row(false);
  assert.equal(complete.open(), false);
  assert.equal(await complete.toggle(), true);
});

test('a plugin that asks for nothing draws nothing; one that cannot be read says why and can be tried again', async () => {
  assert.equal((await form({ fields: [] })).text(), '');
  const at = await form({ fields: [TOWN], unread: 'The connection was lost' });
  assert.match(at.text(), /The connection was lost/);
  at.at.unread = undefined;
  await at.click('Try again');
  assert.equal(at.input('Your town').attributes.value, '');
});
