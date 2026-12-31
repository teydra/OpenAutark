// 24.12.2026 "In the devices is for the company": the companies on the person's other devices stand in one place, the tiles of
// the profile menu (src/ui/shell/CompanyTiles.tsx), and no longer in Settings › Devices. All a person did in the old fold they
// do at the tiles: see what is there or why nothing is, add, read each step, try again, and open the added one.
// The real CompanyTiles.tsx and company-offers.ts run here, on the PC's side and on the phone's (bundled with esbuild, in
// node:vm over a small DOM stand-in); the RPC, the app's port and the clock's interval are stand-ins.
// Owns: these assertions. Never: the menu around the tiles, a look or a layout (test/ui/profile-menu.test.mjs), or a real code.

import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { asksToAddPerson, searchSections } from '../../../src/ui/settings/sections.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/platform.ts': 'export const platform = globalThis.PLATFORM;',
  'lib/rpc.ts': `import { signal } from '@preact/signals'; export const desktopPort = globalThis.PLATFORM === 'desktop' ? signal(Symbol()) : undefined;
    export const rpc = { call: (method, params) => globalThis.answer(method, params), on: () => () => {}, status: signal('open') }; export const errorText = (error) => error.message;`,
  'lib/session.ts': 'export const can = () => true;',
  'lib/store.ts': `import { signal } from '@preact/signals'; export const settings = signal({ profile: { name: 'Sam' } });`,
  'lib/devices.ts': `import { signal } from '@preact/signals'; export const deviceList = { items: signal([]) };`,
  'lib/ui.tsx': `import { h } from 'preact'; export const Button = ({ variant, ...props }) => h('button', props); export const Spinner = () => h('i', { class: 'spinner' });`,
  'settings/controls.tsx': 'export const act = (run) => run();',
  'shell/LocalProfile.tsx': 'export const Badge = () => null;',
  'pwa/native-port.ts': `const on = {}; export const nativeCan = () => true; export const askNative = async (type, ask) => ({ id: ask.id, result: await globalThis.app(ask) }); export const consumeNative = () => {}; export const onNative = (kind, run) => { on[kind] = run; };
    export const sendNative = (message) => { globalThis.sent.push(message); return true; }; export const say = (message) => on[message.t](message);`,
  'pwa/phone-companies.ts': `import { signal } from '@preact/signals'; export const phoneStatus = signal({}); export const picture = () => undefined;
    export const switchCompany = (id) => globalThis.sent.push({ t: 'switch', id });`,
};

/** The page as it is built; `on`: with My ID switched on. */
const bundle = async (on: boolean): Promise<string> => (await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `import { h, render } from 'preact'; import { CompanyTiles } from './shell/CompanyTiles.tsx'; import { offerRows, useOffers } from './settings/company-offers.ts';
      export { say } from './pwa/native-port.ts'; export { myId } from './shell/my-id/state.ts';
      const Menu = () => { useOffers(true); return h(CompanyTiles, { rows: offerRows.value, close: () => globalThis.sent.push({ t: 'closed' }) }); };
      export const show = (root) => render(h(Menu, {}), root); export const hide = (root) => render(null, root);`,
  },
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
      esbuild.onLoad({ filter: /[\\/]shared[\\/]model[\\/]my-id\.ts$/ }, ({ path: file }) => {
        const parts = readFileSync(file, 'utf8').split(SWITCH);
        assert.equal(parts.length, 2, 'the switch stands there once');
        return { contents: parts.join(`export const MY_ID_ON: boolean = ${on};`), loader: 'ts' };
      });
    },
  }],
})).outputFiles[0]!.text;
const SWITCH = /export const MY_ID_ON: boolean = (?:true|false);/;
const OFF = await bundle(false);
const ON = await bundle(true);

/** As much of the DOM as Preact and the tiles touch. */
class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  handlers = new Map<string, (event: unknown) => void>();
  attributes: Record<string, string> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  nodeType: number;
  localName: string;
  data: string;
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
  addEventListener(type: string, run: (event: unknown) => void) { this.handlers.set(type, run); }
  removeEventListener(type: string) { this.handlers.delete(type); }
  closest() { return null; }
  focus() {}
  /** Every element below this one that `wanted` says yes to. */
  all(wanted: (node: Node) => boolean): Node[] { return this.childNodes.flatMap((child) => [...(wanted(child) ? [child] : []), ...child.all(wanted)]); }
}
Object.defineProperty(Node.prototype, 'onclick', { value: null, writable: true }); // Preact takes an event's lower-case name when the element knows it

type Call = { method: string; params?: unknown };
/** A page with the menu's tiles in it. `answers`: what each RPC method gives; `sent`: the messages to the app and the menu's closing; `myId`: this device's My ID, with the switch on; `app`: what the phone app answers to a My ID call. */
function open(platform: 'desktop' | 'pwa', answers: Record<string, () => unknown> = {}, myId?: unknown, app?: (ask: { call: string; params?: { key: string } }) => unknown) {
  const calls: Call[] = [];
  const sent: Record<string, unknown>[] = [];
  const timers = new Map<number, () => void>();
  const root = new Node('div');
  const context: Record<string, unknown> = {
    PLATFORM: platform, sent: { push: (message: Record<string, unknown>) => sent.push(structuredClone(message)) }, console, setTimeout, clearTimeout, queueMicrotask, crypto, atob, btoa, TextEncoder, TextDecoder,
    answer: async (method: string, params: unknown) => { calls.push({ method, ...(params ? { params: structuredClone(params) } : {}) }); return answers[method]!(); },
    navigator: { userAgent: platform === 'pwa' ? 'AutarkAndroid/1' : '' },
    app: async (ask: { call: string; params?: { key: string } }) => { if (!app) throw new Error('nobody asks the app here'); return app(structuredClone(ask)); },
    setInterval: (run: () => void) => { timers.set(timers.size + 1, run); return timers.size; }, clearInterval: (id: number) => { timers.set(id, () => {}); },
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    document: { visibilityState: 'visible', createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data) },
  };
  context.window = context.self = context;
  vm.runInNewContext(`${myId ? ON : OFF}\nglobalThis.page = page;`, context);
  const page = context.page as { show(root: Node): void; hide(root: Node): void; say(message: unknown): void; myId: { value: unknown } };
  if (myId) page.myId.value = myId;
  page.show(root);

  /** Waits until the page says it, for a page that draws a moment later. */
  const says = async (text: string) => {
    for (let i = 0; i < 200 && !root.textContent.includes(text); i++) await new Promise((done) => setTimeout(done, 5));
    assert.ok(root.textContent.includes(text), `"${text}" in "${root.textContent}"`);
  };
  const tiles = () => root.all((node) => node.attributes.class === 'company-tile');
  const button = (label: string) => root.all((node) => node.localName === 'button' && node.textContent === label && node.attributes.class !== 'company-tile')[0];
  const press = (node: Node | undefined) => { assert.ok(node, 'there to press'); node.handlers.get('click')!.call(node, { type: 'click', detail: 0 }); };
  const settled = () => new Promise((done) => setTimeout(done, 40));
  return { root, calls, sent, says, tiles, button, press, settled, show: () => page.show(root), tick: () => { for (const run of [...timers.values()]) run(); }, say: page.say, end: () => page.hide(root) };
}
const TITLE = 'On your other devices';
const ADD = 'Add to this device';

test('Settings › Devices has no companies: the profile menu and the menu of a user without a company show them, and a search for them does not lead there', () => {
  const users: string[] = [];
  for (const file of readdirSync(UI, { recursive: true }) as string[]) {
    if (/\.tsx?$/.test(file) && /\b(useOffers|offerRows)\b/.test(readFileSync(path.join(UI, file), 'utf8'))) users.push(file.split(path.sep).join('/'));
  }
  assert.deepEqual(users.sort(), ['onboarding/HomeMenu.tsx', 'onboarding/PhoneHomeMenu.tsx', 'settings/company-offers.ts', 'shell/ProfileMenu.tsx']);
  assert.doesNotMatch(readFileSync(path.join(UI, 'settings/DevicesGroup.tsx'), 'utf8'), /Compan(y|ies)Field|settings-companies/);
  const leadsTo = (section: string, words: string) => searchSections(words).some(({ id }) => id === section);
  assert.ok(leadsTo('team', 'company id') && !leadsTo('devices', 'company id'), 'the Company ID stands under Team, at its +');
  assert.ok(leadsTo('team', 'add a colleague') && !leadsTo('devices', 'add a colleague'), 'and so does adding a colleague');
  for (const words of ['company id', 'id company', 'add a colleague']) assert.ok(asksToAddPerson(words), `Team keeps "Add a person" for "${words}"`);
  assert.ok(!asksToAddPerson('Test Orchard') && !asksToAddPerson('company folder'));
  assert.ok(!leadsTo('devices', 'companies'));
});

test('nothing to add: the line says that it looks, why a look failed, that it found none – and the next look takes its place', async () => {
  let failed: string | undefined = 'This PC is starting. Try again in a moment.';
  let offers: unknown[] = [];
  const page = open('desktop', { 'companies.offers': () => { if (failed) throw new Error(failed); return { offers }; } });
  assert.equal(page.root.textContent, `${TITLE} Looking on your other devices`);
  await page.says('This PC is starting. Try again in a moment.');
  assert.equal(page.root.all((node) => node.attributes.role === 'status').length, 1);
  assert.equal(page.tiles().length, 0);
  await page.settled(); // the effects that set the timer
  failed = undefined;
  page.tick();
  await page.says('No other companies found.');
  assert.equal(page.root.textContent, `${TITLE}No other companies found.`);
  offers = [{ key: 'star', name: 'North Star', on: 'Kitchen PC' }];
  page.tick();
  await page.says('North Star');
  assert.equal(page.root.textContent, `${TITLE}North Star`, 'the line is gone');
  page.end();
});

test('the PC: a tile adds its company; the refusal stands there with the button again; then it is in and opens', async () => {
  let refusal: string | undefined = 'North Star did not answer.';
  let arrive = () => {};
  let added = false;
  const page = open('desktop', {
    'companies.offers': () => ({ offers: [...(added ? [] : [{ key: 'star', name: 'North Star', on: 'Kitchen PC' }]), { key: 'shop', name: 'Side Shop', on: 'Office PC', off: true }] }),
    'companies.addHere': () => { if (refusal) throw new Error(refusal); return new Promise((done) => { arrive = () => { added = true; done({ ok: true, id: 'c-star' }); }; }); },
    'companies.open': () => ({ ok: true }),
  });
  await page.says('Side Shop');
  page.press(page.tiles()[1]);
  await page.says('to add Side Shop.');
  assert.equal(page.button(ADD), undefined, 'its device is off: nothing to press');
  page.press(page.tiles()[0]);
  await page.says('On Kitchen PC');
  page.press(page.button(ADD));
  await page.says('North Star did not answer.');
  refusal = undefined;
  page.press(page.button(ADD));
  await page.says('Adding it to this device…');
  assert.equal(page.button(ADD), undefined, 'on its way');
  arrive();
  await page.says('Added to this device');
  assert.deepEqual(page.calls.filter(({ method }) => method === 'companies.addHere'), [{ method: 'companies.addHere', params: { key: 'star' } }, { method: 'companies.addHere', params: { key: 'star' } }]);
  page.press(page.button('Open'));
  await page.settled();
  assert.deepEqual(page.calls.filter(({ method }) => method === 'companies.open'), [{ method: 'companies.open', params: { id: 'c-star' } }]);
  assert.deepEqual(page.sent, [{ t: 'closed' }], 'the menu closed first');
  page.end();
});

test('the PC: the menu closes while a company is on its way and it fails: the next opening has the reason in sight with the button, the one after does not', async () => {
  let fail = (_error: Error) => {};
  const page = open('desktop', {
    'companies.offers': () => ({ offers: [{ key: 'shop', name: 'Side Shop', on: 'Office PC' }, { key: 'star', name: 'North Star', on: 'Kitchen PC' }] }),
    'companies.addHere': () => new Promise((_done, reject) => { fail = reject; }),
  });
  await page.says('North Star');
  await page.settled();
  page.press(page.tiles()[1]);
  await page.says('On Kitchen PC');
  page.press(page.button(ADD));
  await page.says('Adding it to this device…');
  page.end();
  fail(new Error('North Star did not answer.'));
  await page.settled();
  page.show();
  await page.says('North Star did not answer.');
  await new Promise((done) => setTimeout(done, 150)); // the opening's own effects ran
  assert.match(page.root.textContent, /North Star did not answer\./);
  assert.ok(page.button(ADD), 'to try again');
  page.end();
  page.show();
  await new Promise((done) => setTimeout(done, 150));
  assert.doesNotMatch(page.root.textContent, /did not answer/);
  assert.equal(page.button(ADD), undefined, 'no strip stands open');
  page.end();
});

test('the PC: a company this device was removed from says that it shows a code, asks through the join, and can be asked anew', async () => {
  const page = open('desktop', {
    'companies.offers': () => ({ offers: [{ key: 'wine', name: 'Winery', on: 'Kitchen PC', ask: true }] }),
    'companies.addHere': () => ({ ask: true, code: '000000000' }),
    'companies.list': () => ({ companies: [] }),
    'profiles.createCompany': () => ({ ok: true }),
  });
  await page.says('Winery');
  page.press(page.tiles()[0]);
  await page.says('This device was removed from Winery. Adding it again shows a code: type it on a device that is in the company.');
  const joins = () => page.calls.filter(({ method }) => method === 'profiles.createCompany').map(({ params }) => params);
  page.press(page.button(ADD));
  await page.says('Go on in the window that just opened.');
  const join = { start: 'join', code: '000000000', own: true, name: 'Sam' };
  assert.deepEqual(joins(), [join]);
  assert.doesNotMatch(page.root.textContent, /000000000/, 'the code is shown nowhere');
  await page.settled();
  page.press(page.button(ADD));
  await page.settled();
  assert.deepEqual(joins(), [join, join], 'that window may be closed: it asks anew');
  page.end();
});

test('the PC with My ID on: a refusal leaves "Ask to join", another window "Show", and a device with an older Autark needs its Accept', async () => {
  let answer: unknown = { reason: 'rights', on: 'Office PC', code: '000000000' };
  const old = Buffer.alloc(32, 7).toString('base64url');
  const page = open('desktop', {
    'myId.companies': () => [{ key: 'star', name: 'North Star', on: 'Office PC' }],
    'myId.loads': () => ({ loads: [], waiting: [], older: ['Kitchen PC', 'Laptop'] }),
    'myId.load': () => answer,
    'companies.offers': () => ({ offers: [{ key: 'star', name: 'North Star', on: 'Attic PC' }, { key: old, name: 'Winery', on: 'Kitchen PC' }] }),
    'companies.list': () => ({ companies: [] }),
    'profiles.createCompany': () => ({ ok: true }),
    'companies.open': () => ({ ok: true }),
  }, { is: 'in', devices: [] });
  assert.equal(page.root.textContent, `${TITLE} Looking on your other devices`);
  await page.says('Laptop has an older Autark. Update it to see its companies here.');
  await page.says('Winery');
  assert.deepEqual(page.tiles().map((tile) => tile.attributes.title), ['North Star', 'Winery'], 'one tile for the company both ways offer');
  assert.doesNotMatch(page.root.textContent, /Kitchen PC has an older/, 'its own company says it');
  const joins = () => page.calls.filter(({ method }) => method === 'profiles.createCompany').map(({ params }) => params as { code: string });

  page.press(page.tiles()[0]);
  await page.says('On Office PC');
  page.press(page.button(ADD));
  await page.says('Office PC may not add devices to North Star.');
  assert.equal(page.button(ADD), undefined, 'a second tap would change nothing');
  assert.deepEqual(joins(), [], 'nobody is asked by itself');
  page.press(page.button('Ask to join'));
  await page.says('Go on in the window that just opened.');
  assert.deepEqual(joins(), [{ start: 'join', code: '000000000', own: true, name: 'Sam' }]);
  assert.equal(page.button('Ask to join'), undefined);

  answer = { reason: 'window', company: null };
  page.press(page.button(ADD));
  await page.says('Another window of Autark on this PC holds your My ID. Open it there.');
  assert.equal(page.button(ADD), undefined);
  page.press(page.button('Show'));
  await page.settled();
  assert.deepEqual(page.calls.filter(({ method }) => method === 'companies.open'), [{ method: 'companies.open', params: { id: null } }]);
  assert.deepEqual(page.sent, [{ t: 'closed' }], 'the menu closed first');

  page.press(page.tiles()[1]);
  await page.says('Update Autark on Kitchen PC to add Winery with one tap.');
  assert.equal(page.button(ADD), undefined, 'one tap is not promised');
  page.press(page.button('Add with Accept'));
  await page.says('Type it on Kitchen PC, in Settings › Devices, and press Accept.');
  assert.equal(joins().length, 2);
  assert.ok(joins()[1]!.code.includes(old), 'the code names the company');
  assert.ok(!page.calls.some(({ method }) => method === 'companies.addHere'), 'never added without that Accept');
  assert.equal(page.calls.filter(({ method }) => method === 'myId.load').length, 2);
  page.end();
});

test('the phone: the app adds one at a time; the code to type on the other device, a device that is off, a failure with its button, and Open', async () => {
  const page = open('pwa');
  assert.equal(page.root.textContent, `${TITLE} Looking on your other devices`);
  await page.settled();
  assert.deepEqual(page.sent, [{ t: 'offers' }], 'the app is asked');
  page.say({ t: 'offers', list: [] });
  await page.says('No other companies found.');
  page.say({ t: 'offers', list: [{ key: 'wine', name: 'Winery', on: 'Kitchen PC', ask: true }, { key: 'star', name: 'North Star', on: 'Laptop', again: true }] });
  await page.says('North Star');
  page.press(page.tiles()[0]);
  await page.says('shows a code');
  page.press(page.button(ADD));
  await page.says('Adding it to this device…');
  page.press(page.tiles()[1]);
  await page.says('On Laptop');
  assert.equal(page.button(ADD)?.attributes.disabled, 'true', 'the other one waits');
  page.say({ t: 'offerAdded', key: 'wine', asking: true, digits: '0472' });
  page.press(page.tiles()[0]);
  await page.says('Type 0472 on one of your devices that is in Winery.');
  assert.equal(page.button(ADD), undefined, 'waiting: only the line');

  page.press(page.tiles()[1]);
  await page.says('On Laptop');
  page.press(page.button(ADD));
  await page.says('Adding it to this device…');
  page.say({ t: 'offerAdded', key: 'star', error: 'Laptop did not answer.' });
  await page.says('Laptop did not answer.');
  page.press(page.button(ADD));
  await page.says('Adding it to this device…');
  page.say({ t: 'offerAdded', key: 'star', off: true, on: 'Laptop' });
  await page.says('to add North Star.');
  assert.equal(page.button(ADD), undefined);
  page.say({ t: 'offers', list: [{ key: 'star', name: 'North Star', on: 'Laptop' }] });
  await page.says('On Laptop');
  page.press(page.button(ADD));
  await page.says('Adding it to this device…');
  page.say({ t: 'offerAdded', key: 'star', ok: true, id: 'c-star' });
  await page.says('Added to this device');
  page.press(page.button('Open'));
  await page.settled();
  assert.deepEqual(page.sent.filter(({ t }) => t !== 'offers'), [...['wine', 'star', 'star', 'star'].map((key) => ({ t: 'offerAdd', key })), { t: 'closed' }, { t: 'switch', id: 'c-star' }]);
  page.end();
});

test('the phone with My ID on: one tap adds a company of another own device; one already on its way is followed to its end; the others need not wait', async () => {
  const calls: string[] = [];
  const ends = new Map<string, (end: unknown) => void>();
  const rows: unknown[] = [{ key: 'star', name: 'North Star', on: 'Office PC' }, { key: 'shop', name: 'Side Shop', on: 'Kitchen PC', adding: 25_000 }];
  const page = open('pwa', {}, { is: 'in', devices: [] }, ({ call, params }) => {
    calls.push(params ? `${call} ${params.key}` : call);
    if (call === 'companies') return { rows, older: ['Laptop'], loads: [] };
    if (call === 'load') return { going: true };
    return new Promise((done) => ends.set(params!.key, done));
  });
  await page.says('Laptop has an older Autark. Update it to see its companies here.');
  await page.says('Side Shop');
  page.press(page.tiles()[1]);
  await page.says('Still adding it. Kitchen PC is opening Side Shop. This can take a few minutes.');
  assert.equal(page.button(ADD), undefined, 'begun before this page was here: no second tap');
  page.press(page.tiles()[0]);
  await page.says('On Office PC');
  assert.notEqual(page.button(ADD)?.attributes.disabled, 'true', 'one on its way holds up no other');
  page.press(page.button(ADD));
  await page.says('Adding it to this device…');
  assert.equal(page.button(ADD), undefined, 'on its way');
  await page.settled();
  ends.get('star')!({ ok: true, id: 'c-star' });
  await page.says('North Star is on this device now.');
  ends.get('shop')!({ reason: 'gone', on: 'Kitchen PC' });
  page.press(page.tiles()[1]);
  await page.says('Kitchen PC does not have Side Shop any more.');
  page.press(page.tiles()[0]);
  await page.says('North Star is on this device now.');
  page.press(page.button('Open'));
  await page.settled();
  assert.deepEqual(calls.filter((call) => call !== 'companies').sort(), ['load star', 'loading shop', 'loading star'], 'each waited for once');
  assert.deepEqual(page.sent.filter(({ t }) => t !== 'offers'), [{ t: 'closed' }, { t: 'switch', id: 'c-star' }], 'no request a person would have to accept');
  page.end();
});

test('the phone with My ID on: a refusal leaves "Ask to join", and an Accept is asked for at once; the app asks and its code stands here', async () => {
  const key = 'k'.repeat(43);
  let end: unknown = { reason: 'rights', on: 'Office PC', code: '000000000' };
  const page = open('pwa', {}, { is: 'in', devices: [] }, ({ call }) => call === 'companies'
    ? { rows: [{ key, name: 'North Star', on: 'Office PC' }], older: [], loads: [] } : end);
  const joins = () => page.sent.filter(({ t }) => t === 'offerAdd');
  await page.says('North Star');
  page.press(page.tiles()[0]);
  await page.says('On Office PC');
  page.press(page.button(ADD));
  await page.says('Office PC may not add devices to North Star.');
  assert.deepEqual(joins(), [], 'nobody is asked by itself');
  page.press(page.button('Ask to join'));
  await page.settled();
  assert.deepEqual(joins(), [{ t: 'offerAdd', key, join: 'North Star' }]);
  page.say({ t: 'offerAdded', key, error: 'Office PC did not answer.' });
  await page.says('Office PC did not answer.');

  end = { reason: 'accept', on: 'Office PC', code: '000000000' };
  page.press(page.button(ADD));
  await page.settled();
  assert.deepEqual(joins().at(-1), { t: 'offerAdd', key, join: 'North Star' });
  assert.equal(joins().length, 2);
  page.say({ t: 'offerAdded', key, asking: true, digits: '0472' });
  await page.says('Type 0472 on one of your devices that is in North Star.');
  assert.equal(page.button(ADD), undefined, 'waiting: only the line');
  page.say({ t: 'offerAdded', key, ok: true, id: 'c-star' });
  await page.says('North Star is on this device now.');
  page.end();
});

test('the phone with My ID on: a tap My ID could not finish goes on over the PC this phone is linked to, by itself', async () => {
  const ends: (() => unknown)[] = [() => { throw new Error('My ID did not load it.'); }, () => ({ reason: 'late' }), () => ({ reason: 'busy' }), () => ({ reason: 'accept', on: 'Office PC' })];
  for (const end of ends) {
    const page = open('pwa', {}, { is: 'in', devices: [] }, ({ call }) => call === 'companies'
      ? { rows: [{ key: 'star', name: 'North Star', on: 'Office PC', shifted: true }], older: [], loads: [] } : end());
    const taps = () => page.sent.filter(({ t }) => t === 'offerAdd');
    await page.says('North Star');
    page.press(page.tiles()[0]);
    await page.says('On Office PC');
    page.press(page.button(ADD));
    await page.settled();
    assert.deepEqual(taps(), [{ t: 'offerAdd', key: 'star', shifted: true }], 'one tap of the person, both ways');
    await page.says('Adding it to this device…');
    assert.equal(page.button(ADD), undefined, 'still on its way');
    page.say({ t: 'offerAdded', key: 'star', ok: true, id: 'c-star' });
    await page.says('North Star is on this device now.');
    page.press(page.button('Open'));
    await page.settled();
    assert.deepEqual(page.sent.at(-1), { t: 'switch', id: 'c-star' });
    page.end();
  }
});

test('the phone with My ID on: when the second way fails too, the line and the button stand there; nothing goes round by itself', async () => {
  const page = open('pwa', {}, { is: 'in', devices: [] }, ({ call }) => call === 'companies'
    ? { rows: [{ key: 'star', name: 'North Star', on: 'Office PC' }], older: [], loads: [] } : { reason: 'late' });
  const taps = () => page.sent.filter(({ t }) => t === 'offerAdd').length;
  await page.says('North Star');
  page.press(page.tiles()[0]);
  await page.says('On Office PC');
  page.press(page.button(ADD));
  await page.settled();
  page.say({ t: 'offerAdded', key: 'star', off: true, on: 'Office PC' });
  await page.says('This company could not be added now. Try again in a moment.');
  page.tick();
  await page.settled();
  assert.equal(taps(), 1);
  page.press(page.button(ADD));
  await page.settled();
  assert.equal(taps(), 2, 'a new tap begins anew');
  page.say({ t: 'offerAdded', key: 'star', error: 'Office PC did not answer.' });
  await page.says('Office PC did not answer.');
  assert.ok(page.button(ADD));
  page.end();
});

test('the phone with My ID on: a company My ID sees offline has its button while the linked PC can add it', async () => {
  const page = open('pwa', {}, { is: 'in', devices: [] }, ({ call }) => {
    if (call !== 'companies') throw new Error('My ID reaches nobody who has it');
    return { rows: [{ key: 'star', name: 'North Star', on: 'Laptop', off: true }, { key: 'shop', name: 'Side Shop', on: 'Laptop', off: true }], older: [], loads: [] };
  });
  await page.says('Side Shop');
  page.say({ t: 'offers', list: [{ key: 'star', name: 'North Star', on: 'Office PC' }, { key: 'shop', name: 'Side Shop', on: 'Office PC', off: true }] });
  await page.settled();
  assert.equal(page.tiles().length, 2, 'one tile each');
  const tile = (name: string) => page.tiles().find(({ attributes }) => attributes.title === name);
  page.press(tile('Side Shop'));
  await page.says('Laptop is offline. Turn it on to add Side Shop.');
  assert.equal(page.button(ADD), undefined);
  page.press(tile('North Star'));
  await page.says('On Office PC');
  page.press(page.button(ADD));
  await page.settled();
  assert.deepEqual(page.sent.filter(({ t }) => t === 'offerAdd'), [{ t: 'offerAdd', key: 'star' }]);
  page.say({ t: 'offerAdded', key: 'star', ok: true, id: 'c-star' });
  await page.says('Added to this device');
  page.end();
});
