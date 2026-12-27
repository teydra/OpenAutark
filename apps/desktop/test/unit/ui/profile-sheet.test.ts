// FCMX3SKZ (30.11.2026, SM-S918B: "wenn ich auf das Profilicon klicke … unten nochmal dieses Ding … wenn ich das
// versuche wegzuklicken … geht's alles wieder weg"): one tap on the profile button opens one sheet; a plan's details
// open by a tap on its badge alone; closing them leaves the profile sheet, so Settings stays reachable.
// The real ProfileMenu.tsx, AccountView.tsx, QuotaRail.tsx and popover.tsx run here (bundled with esbuild, in node:vm over a small DOM
// stand-in); what they only read from – store, rpc, the app's port – is stubbed.
// Owns: these assertions. Never: lays anything out, or knows what a phone's WebView sends on a tap.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from '../../helpers/esbuild-gate.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/ui.tsx': `import { h } from 'preact'; export { Popover, Menu } from './popover.tsx';
    export const HumanAvatar = () => null; export const IconButton = (props) => h('button', { class: 'icon-button', 'aria-label': props.label, onClick: props.onClick }); export const paletteIndex = () => 0;
    export const Button = () => null; export const Spinner = () => null;`, // both for My ID's views, which show nothing while it is off
  'lib/icons.tsx': 'export const Icon = () => null;',
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const isMobile = signal(true); export const settings = signal({ profile: { name: 'Sam' } }); export const usage = signal([]);
    export const agents = signal([]); export const knownAgentMap = signal(new Map());`,
  'lib/router.ts': `export const went = []; export const go = { settings: (section) => went.push(section ?? 'settings') };`,
  'lib/hotkeys.ts': `export const comboLabel = () => ''; export const shortcutHint = () => undefined;`,
  'lib/platform.ts': `export const bridge = host.bridge; export const platform = bridge ? 'desktop' : 'pwa'; export const isMobile = { value: true };`,
  'lib/rpc.ts': `import { signal } from '@preact/signals';
    export const rpc = { call: () => new Promise(() => {}), on: () => () => {}, onOpen: () => () => {}, status: signal('closed') };
    export const errorText = (error) => String(error); export class RpcError extends Error { data = {}; }`,
  'lib/toasts.ts': 'export const toastError = () => {}; export const notices = []; export const pushToast = (toast) => notices.push(toast);',
  'lib/session.ts': `import { signal } from '@preact/signals'; export const can = () => false; export const canEditOwnerSettings = () => true; export const session = signal(null);`,
  'lib/limits.ts': `const none = () => undefined; export const countdown = () => ''; export const fiveHourOf = none; export const leftOf = none; export const NO_RESET = ''; export const planReset = none;
    export const nextCredit = none; export const quotaLabel = none; export const resetCount = none; export const resetsAvailableText = () => '';
    export const shortWait = () => ''; export const windowLabel = (name) => name;`,
  'lib/usage-refresh.ts': 'export const USAGE_REFRESH_MS = 60000; export const refreshUsage = () => {};',
  'feedback/popover-state.ts': 'export const openFeedback = () => {};',
  'settings/controls.tsx': `export const act = async () => undefined;
    export const TextField = () => null; export const useInline = () => ({});
    export const Row = () => null; export const useSubmit = () => ({ busy: false, error: '', submit: async () => {}, clear() {} });`,
  'settings/ProfilePage.tsx': 'export const pictureSteps = () => ({}); export const renameOwn = () => {};',
  'settings/DevicesGroup.tsx': 'export const useDevices = () => ({}); export const canRemove = () => false; export const deviceIcon = () => ""; export const removeQuestion = () => ({});',
  'lib/devices.ts': 'export const deviceList = { use() {} };',
  'settings/company-offers.ts': `import { signal } from '@preact/signals'; export const offerRows = signal(undefined); export const offerSteps = signal(new Map());
    export const offersHere = () => false; export const useOffers = () => {};`,
  'shell/CompanyTiles.tsx': 'export const CompanyTiles = () => null;', // the tiles: test/ui/profile-menu.test.mjs
  'settings/company-actions.ts': `export const companyLine = () => ''; export const companyMenu = () => []; export const plural = () => '';
    export const deleteQuestion = () => ({ title: '', message: '', options: [] }); export const phoneDeleteQuestion = () => ({ title: '', message: '', options: [] });
    export const removeHereQuestion = () => ({ title: '', body: '', yes: '' });`,
  'pwa/native.ts': 'export const inNativeApp = () => !!host.native; export const isAndroidApp = inNativeApp; export const isPhoneApp = inNativeApp;',
  'pwa/phone-companies.ts': `import { signal } from '@preact/signals';
    export const phoneCompanies = signal([{ id: 'one', name: 'Teydra Lab', current: true }]); export const phoneStatus = signal(null);
    export const asked = []; export const addCompany = () => asked.push('add'); export const switchCompany = (id) => asked.push(id);`,
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `export { h, render } from 'preact'; export { act } from 'preact/test-utils';
      export { JoinProfileForm, otherProfiles, ProfileForm } from './shell/LocalProfile.tsx'; export { rpc, RpcError } from './lib/rpc.ts';
      export { ProfileButton } from './shell/ProfileMenu.tsx'; export { QuotaRail } from './shell/QuotaRail.tsx';
      export { myIdOn } from './shell/my-id/door.ts'; export { myId } from './shell/my-id/state.ts'; export { notices } from './lib/toasts.ts';
      export { closeBackLayer, backLayerOpen } from './lib/back-layers.ts';
      export { went } from './lib/router.ts'; export { isMobile, usage } from './lib/store.ts'; export { asked, phoneCompanies } from './pwa/phone-companies.ts';`,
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
    },
  }],
});

interface Fired { currentTarget: Node; type: string; target: Node; key?: string; pointerType?: string; stopped?: boolean; preventDefault(): void; stopPropagation(): void }
type Handler = { type: string; run: (event: Fired) => void; capture: boolean };

/** As much of the DOM as Preact and these three components touch. */
class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  handlers: Handler[] = [];
  attributes: Record<string, string> = {};
  style = { setProperty() {} };
  data: string;
  localName: string;
  nodeType: number;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  scrollTop = 0; clientHeight = 0; scrollHeight = 0; offsetWidth = 0; offsetHeight = 0;
  constructor(localName: string, data = '') { this.localName = localName; this.data = data; this.nodeType = localName === '#text' ? 3 : 1; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get isConnected(): boolean { return this.localName === 'body' || (this.parentNode?.isConnected ?? false); }
  get parentElement() { return this.parentNode; }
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
  contains(other: Node | null): boolean { return !!other && (other === this || this.contains(other.parentNode)); }
  setAttribute(name: string, value: unknown) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener(type: string, run: Handler['run'], capture?: unknown) { this.handlers.push({ type, run, capture: capture === true }); }
  removeEventListener(type: string, run: Handler['run'], capture?: unknown) {
    const at = this.handlers.findIndex((h) => h.type === type && h.run === run && h.capture === (capture === true));
    if (at >= 0) this.handlers.splice(at, 1);
  }
  closest(selector: string): Node | null {
    const names = selector.split(',').map((part) => part.trim().slice(1));
    const has = (this.attributes.class ?? '').split(' ').some((name) => names.includes(name));
    return has ? this : this.parentNode?.closest(selector) ?? null;
  }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() {}
  /** Every element below this one that carries `name` among its classes. */
  byClass(name: string): Node[] {
    return this.childNodes.flatMap((child) => [...((child.attributes.class ?? '').split(' ').includes(name) ? [child] : []), ...child.byClass(name)]);
  }
}
// Preact takes an event's lower-case name when the element knows it.
for (const type of ['submit', 'change', 'input', 'click', 'mouseenter', 'mouseleave', 'focus', 'blur', 'focusin', 'focusout', 'keydown', 'pointerdown']) {
  Object.defineProperty(Node.prototype, `on${type}`, { value: null, writable: true });
}

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fresh page with the bundle in it. */
function open(mobile: boolean, host: { native?: boolean; bridge?: { showLocalUsers?: () => Promise<void> } } = { native: true }) {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), {
    body, activeElement: body, visibilityState: 'visible',
    createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data),
  });
  body.parentNode = document;
  const context: Record<string, any> = {
    document, host, innerWidth: 384, innerHeight: 742, console, setTimeout, clearTimeout, queueMicrotask,
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    addEventListener() {}, removeEventListener() {},
    TextEncoder, TextDecoder, crypto, // every browser has them; shared/bytes.ts, which My ID's views bring in, reads them as it loads
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const page = context.page;
  page.isMobile.value = mobile;
  // five plans as on the reporting phone
  page.usage.value = ['work', 'home', 'hello', 'fritz1', 'fritz2'].map((name, i) => ({ accountId: name, provider: 'claude', label: name, name, active: i === 0, weeklyRemainingPercent: 80 - i * 10 }));
  const root = body.appendChild(new Node('div'));

  const fire = (target: Node, type: string, init: { key?: string; pointerType?: string } = {}) => {
    const event: Fired = { type, target, currentTarget: target, ...init, preventDefault() {}, stopPropagation() { event.stopped = true; } };
    const up: Node[] = [];
    for (let node: Node | null = target; node; node = node.parentNode) up.push(node);
    const bubbles = type !== 'mouseenter' && type !== 'mouseleave';
    page.act(() => {
      for (const [nodes, capture] of [[[...up].reverse(), true], [bubbles ? up : [target], false]] as const) {
        for (const node of nodes) {
          if (event.stopped) return;
          for (const handler of node.handlers.filter((h) => h.type === type && h.capture === capture)) handler.run.call(node, event);
        }
      }
    });
  };
  /** What a finger's tap sends: the press, the emulated mouse and focus events, the click. */
  const tap = (target: Node) => { for (const type of ['pointerdown', 'mouseenter', 'focusin', 'click']) fire(target, type); };
  const sheets = () => body.byClass('popover').map((sheet) => sheet.attributes['aria-label']);
  const sheet = (label: string) => body.byClass('popover').find((one) => one.attributes['aria-label'] === label)!;
  const badge = (name: string) => body.byClass('usage-badge').find((one) => one.textContent.includes(name))!;
  const mount = (component: unknown) => page.act(() => page.render(page.h(component, {}), root));
  return { page, body, root, document, fire, tap, sheets, sheet, badge, mount };
}

const usersLabel = 'Users on this device';

function accountOn(host: Parameters<typeof open>[1], myId: boolean) {
  const { page, mount, tap, root, body, sheet, sheets } = open(!!host?.native, host);
  page.myIdOn.value = myId;
  if (myId) page.myId.value = { is: 'in', devices: [], news: [] };
  mount(page.ProfileButton);
  tap(root.byClass('profile-button')[0]!);
  assert.doesNotMatch(sheet('Profile').textContent, /Users on this device/);
  tap(body.byClass('icon-button').find((one) => one.attributes['aria-label'] === 'Your account')!);
  const rows = sheet('Your account').byClass('menu-item');
  return { page, tap, sheets, rows: rows.map((row) => row.textContent), users: rows.find((row) => row.textContent === usersLabel) };
}

for (const myId of [false, true]) {
  test(`PC gear, My ID ${myId ? 'on' : 'off'}: the user list opens separately, without waiting for company data`, async () => {
    const calls: unknown[][] = [];
    const { tap, sheets, rows, users } = accountOn({ bridge: { showLocalUsers: async (...args) => { calls.push(args); } } }, myId);
    assert.deepEqual(rows.slice(0, 2), ['Back', usersLabel]);
    assert.equal(rows.includes('Use another My ID'), myId, 'the independent My ID view still renders');
    assert.equal(calls.length, 0);
    tap(users!);
    await settle();
    assert.deepEqual(calls, [[]], 'opens once, without the host company or a user');
    assert.deepEqual(sheets(), []);
  });
}

test('no local users entry on the web, on the phone or without the PC capability (old bridge, test root, switch off)', () => {
  assert.equal(accountOn({}, false).users, undefined);
  assert.equal(accountOn({ native: true, bridge: { showLocalUsers: async () => {} } }, false).users, undefined);
  assert.equal(accountOn({ bridge: {} }, true).users, undefined);
});

test('a refused users window shows only a neutral message in the company window', async () => {
  const { page, tap, users } = accountOn({ bridge: { showLocalUsers: async () => { throw new Error('private detail'); } } }, false);
  tap(users!);
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(page.notices)), [{ tone: 'error', title: 'Could not open the list of users' }]);
});

/** The phone with the profile sheet open. */
function profileOpen() {
  const phone = open(true);
  phone.mount(phone.page.ProfileButton);
  phone.tap(phone.root.byClass('profile-button')[0]!);
  return phone;
}

test('phone: one tap on the profile button opens one sheet – a pointer or the focus on a badge opens no second one', async () => {
  const { sheets, badge, fire } = profileOpen();
  await settle(5);
  assert.deepEqual(sheets(), ['Profile']);
  fire(badge('fritz1'), 'mouseenter');
  assert.deepEqual(sheets(), ['Profile'], 'a mouse event without a tap');
  fire(badge('fritz1'), 'focusin');
  assert.deepEqual(sheets(), ['Profile'], 'the focus without a tap');
});

// Stanislaus 23.12.2026: the gear shows the account settings in the place of the companies, in the same sheet.
for (const [device, mobile] of [['phone', true], ['PC', false]] as const) {
  test(`${device}: the gear shows the account view in the place of the companies; Back, Escape and the gear lead back, a press outside closes`, async () => {
    const { page, sheets, sheet, tap, fire, root, body, document, mount } = open(mobile);
    const behind = body.appendChild(new Node('div'));
    mount(page.ProfileButton);
    const press = async (node: Node) => { tap(node); await settle(5); };
    const gear = () => body.byClass('icon-button').find((one) => one.attributes['aria-label'] === 'Your account')!;
    const rows = () => sheet(sheets()[0]!).byClass('menu-item').map((item) => item.textContent);
    await press(root.byClass('profile-button')[0]!);
    const companies = rows();
    assert.match(companies[0]!, /Teydra Lab/);
    const account = async () => { await press(gear()); assert.deepEqual([sheets(), rows()], [['Your account'], ['Back']]); };
    const list = () => assert.deepEqual([sheets(), rows()], [['Profile'], companies]);

    await account();
    await press(sheet('Your account').byClass('menu-item')[0]!);
    list();
    await account();
    fire(document, 'keydown', { key: 'Escape' });
    list();
    await account();
    page.act(() => page.closeBackLayer());
    list();
    await account();
    await press(gear());
    list();

    await account();
    fire(behind, 'pointerdown');
    assert.deepEqual(sheets(), [], 'a press outside closes the whole');
    await settle(5);
    await press(root.byClass('profile-button')[0]!);
    list(); // the next opening starts with the companies
    page.act(() => page.closeBackLayer());
    assert.deepEqual(sheets(), [], 'from the companies Back closes it');
  });
}

test('phone: the "+" in the bar\'s line closes the sheet and opens the app\'s scanner, also with no company in the list', async () => {
  const { page, sheets, body, root, tap } = profileOpen();
  const plus = () => body.byClass('icon-button').find((one) => one.attributes['aria-label'] === 'Add a company')!;
  await settle(5);
  tap(plus());
  assert.deepEqual([[...page.asked], sheets()], [['add'], []]);
  page.act(() => { page.phoneCompanies.value = []; });
  tap(root.byClass('profile-button')[0]!);
  await settle(5);
  tap(plus());
  assert.deepEqual([...page.asked], ['add', 'add']);
});
test('phone: a badge\'s details open by a tap on it; every way of closing them leaves the profile sheet', async () => {
  const { page, sheets, sheet, badge, tap, fire, root, document, body } = profileOpen();
  const behind = body.appendChild(new Node('div'));
  const details = async () => { tap(badge('fritz1')); await settle(5); assert.deepEqual(sheets(), ['Profile', 'fritz1']); };

  await details();
  fire(sheet('fritz1').byClass('usage-card')[0]!, 'pointerdown');
  assert.deepEqual(sheets(), ['Profile', 'fritz1'], 'a press on the details keeps both');
  fire(sheet('Profile').byClass('profile-head-row')[0]!, 'pointerdown');
  assert.deepEqual(sheets(), ['Profile'], 'a press on the profile sheet closes the details');
  await details();
  fire(behind, 'pointerdown');
  assert.deepEqual(sheets(), ['Profile'], 'a press on the dimmed page closes the details alone');
  await details();
  page.act(() => page.closeBackLayer());
  assert.deepEqual(sheets(), ['Profile'], 'Back closes the details alone');
  await details();
  fire(document, 'keydown', { key: 'Escape' });
  assert.deepEqual(sheets(), ['Profile'], 'Escape closes the details alone');
  await details();
  tap(badge('fritz1'));
  assert.deepEqual(sheets(), ['Profile'], 'a second tap on the badge closes them');

  await settle(5);
  page.act(() => page.closeBackLayer());
  assert.deepEqual(sheets(), [], 'the next Back closes the profile sheet');
  assert.equal(page.backLayerOpen(), false);
  tap(root.byClass('profile-button')[0]!);
  await settle(5);
  fire(behind, 'pointerdown');
  assert.deepEqual(sheets(), [], 'without details a press outside closes it as before');
});

test('phone: "Settings" opens the settings, also after a badge\'s details were open', async () => {
  const { page, sheets, sheet, badge, tap, fire, body } = profileOpen();
  await settle(5);
  tap(badge('work'));
  await settle(5);
  fire(body.appendChild(new Node('div')), 'pointerdown');
  await settle(5);
  const settings = sheet('Profile').byClass('menu-item').find((item) => item.textContent.startsWith('Settings'))!;
  tap(settings);
  assert.deepEqual([...page.went], ['settings']);
  assert.deepEqual(sheets(), []);
});

// task_saz6j2ds: a tap beside an open sheet switched the company or opened the chat beneath it.
/** A row beneath the sheets that records what reaches it, and a finger's whole tap (press, emulated mouse, click). */
function beneath(body: Node, fire: ReturnType<typeof open>['fire']) {
  const row = body.appendChild(new Node('div'));
  const got: string[] = [];
  for (const type of ['mousedown', 'click']) row.addEventListener(type, () => got.push(type));
  const tapWith = (pointerType: string) => () => { for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) fire(row, type, { pointerType }); };
  return { node: row, got, finger: tapWith('touch'), mouse: tapWith('mouse') };
}

test('phone: a tap beside the open sheet only closes it – the row beneath gets nothing; the next tap reaches it', async () => {
  const { sheets, fire, body } = profileOpen();
  await settle(5);
  const row = beneath(body, fire);
  row.finger();
  assert.deepEqual(sheets(), []);
  assert.deepEqual(row.got, [], 'the tap ended at the sheet');
  row.finger();
  assert.deepEqual(row.got, ['mousedown', 'click'], 'the next tap reaches the row');
});

test('phone: with the details over the profile sheet each tap beside closes only the top one', async () => {
  const { sheets, badge, tap, fire, body } = profileOpen();
  await settle(5);
  tap(badge('fritz1'));
  await settle(5);
  assert.deepEqual(sheets(), ['Profile', 'fritz1']);
  const row = beneath(body, fire);
  row.finger();
  assert.deepEqual([sheets(), row.got], [['Profile'], []], 'first tap: the details go');
  await settle(5);
  row.finger();
  assert.deepEqual([sheets(), row.got], [[], []], 'second tap: the profile sheet goes');
  row.finger();
  assert.deepEqual(row.got, ['mousedown', 'click'], 'third tap: the row');
});

test('phone: a press that never becomes a click (a scroll) leaves no trap – the tap after it works', async () => {
  const { sheets, fire, body } = profileOpen();
  await settle(5);
  const row = beneath(body, fire);
  fire(row.node, 'pointerdown', { pointerType: 'touch' }); // the finger scrolls: no click follows
  assert.deepEqual(sheets(), []);
  row.finger();
  assert.deepEqual(row.got, ['mousedown', 'click']);
});

test('PC with a mouse: a click beside the open menu closes it and still reaches what it was on', async () => {
  const { page, sheets, fire, body, root, tap, mount } = open(false);
  mount(page.ProfileButton);
  tap(root.byClass('profile-button')[0]!);
  await settle(5);
  assert.equal(sheets().length, 1);
  const row = beneath(body, fire);
  row.mouse();
  assert.deepEqual(sheets(), []);
  assert.deepEqual(row.got, ['mousedown', 'click'], 'as before on the PC');
});

test('PC with a mouse: a rail badge\u2019s details open on a click only, in the fixed area; a second click closes them', async () => {
  const { page, body, badge, fire, mount } = open(false);
  mount(page.QuotaRail);
  const shown = () => body.byClass('panel-view').map((panel) => panel.attributes['aria-label']);
  fire(badge('home'), 'mouseenter');
  fire(badge('home'), 'focusin');
  await settle(5);
  assert.deepEqual(shown(), []);
  fire(badge('home'), 'click');
  await settle(5);
  assert.deepEqual(shown(), ['home']);
  fire(badge('home'), 'click');
  await settle(5);
  assert.deepEqual(shown(), []);
});

/** "+" › Connect to an existing company, open; `find`: how the search for the typed code ends. */
function connectForm(find: (page: any) => Promise<unknown>) {
  const { page, root, fire } = open(false);
  const calls: unknown[][] = [];
  let closed = 0;
  page.rpc.call = (method: string, params: unknown) => {
    if (/^remote\.find$|^profiles\./.test(method)) calls.push([method, params]);
    return method === 'remote.find' ? find(page) : Promise.resolve({ ok: true, id: 'company-5' });
  };
  const entries = ['own', 'other', 'other'].map((id) => ({ current: id === 'own', profile: { id, name: id, username: id } }));
  const close = () => { closed++; page.act(() => page.render(null, root)); };
  page.act(() => page.render(page.h(page.ProfileForm, { mode: 'join', entries, close }), root));
  const form = root.byClass('local-profile')[0]!;
  const [code, user] = form.byClass('input') as [Node, Node];
  return {
    form, code, user, fire, closed: () => closed, made: () => JSON.parse(JSON.stringify(calls)) as unknown[][],
    type: (node: Node, value: string) => fire(Object.assign(node, { value }), 'input'),
    button: (text: string) => root.byClass('button').find((node) => node.textContent === text)!,
  };
}

test('Connect to an existing company asks for the other side\'s code and looks for it before a company is made here', async () => {
  for (const choice of ['other', '']) {
    const it = connectForm(() => Promise.resolve({ ok: true }));
    assert.match(it.form.textContent, /Company ID or My ID/);
    assert.doesNotMatch(it.form.textContent, /Company name|Your name/);
    assert.equal(it.form.byClass('user-pick-row').length, 2, 'the two distinct users are shown as rows, no dropdown');
    if (choice) it.fire(it.form.byClass('user-pick-row')[1]!, 'click');
    else it.type(it.user, 'Robin');
    it.fire(it.form, 'submit');
    it.type(it.code, '482913070');
    assert.match(it.form.textContent, /A digit is off/);
    it.fire(it.form, 'submit');
    await settle(5);
    assert.deepEqual(it.made(), [], 'no code, or one with a typo: nothing is asked or made');
    it.type(it.code, 'https://openautark.com/pair/#482913076');
    it.fire(it.form, 'submit');
    await settle(5);
    assert.deepEqual(it.made(), [['remote.find', { code: '482913076' }], ['profiles.createCompany', choice
      ? { start: 'join', code: '482913076', profileId: 'other' } : { start: 'join', code: '482913076', name: 'Robin' }]]);
    assert.equal(it.closed(), 1);
  }
});

test('Connect to an existing company: nobody answers the code – the reason shows, the code stays, nothing is made here', async () => {
  const it = connectForm((page) => Promise.reject(new page.RpcError('No device with this code is online.')));
  it.type(it.code, '482 913 076');
  it.fire(it.form, 'submit');
  await settle(5);
  assert.match(it.form.textContent, /No device with this code is online/);
  assert.deepEqual(it.made().map(([method]) => method), ['remote.find']);
  assert.equal(it.closed(), 0);
  it.fire(it.form, 'submit');
  await settle(5);
  assert.equal(it.made().length, 2, 'Connect again asks again');
});

test('Connect to an existing company: what it says is scrolled into view, below however many profiles', async () => {
  const seen: string[] = [];
  const scrolls = Node.prototype as unknown as { scrollIntoView?: () => void };
  let own: Node | undefined; // the pages share Node: what the test before still scrolls on a slow PC does not count here
  scrolls.scrollIntoView = function (this: Node) { if (own?.contains(this)) seen.push(this.textContent); };
  try {
    let refuse = () => {};
    const it = connectForm((page) => new Promise((_, reject) => { refuse = () => reject(new page.RpcError('No device with this code is online.')); }));
    const shown = async (text: RegExp) => {
      for (const end = Date.now() + 3_000; !seen.some((one) => text.test(one));) {
        assert.ok(Date.now() < end, `never in view: ${text}`);
        await settle(5);
      }
    };
    own = it.form;
    it.type(it.code, '482913076');
    await settle(50);
    assert.deepEqual(seen, [], 'typing moves nothing');
    it.fire(it.form, 'submit');
    await shown(/^\s*Looking for the company/); // the moving mark stands before the words
    refuse();
    await shown(/^No device with this code is online\.$/);
  } finally { delete scrolls.scrollIntoView; }
});

test('Connect to an existing company: Cancel while it looks – an answer that comes later makes nothing', async () => {
  let answer = (_found: unknown) => {};
  const it = connectForm(() => new Promise((resolve) => { answer = resolve; }));
  it.type(it.code, '482913076');
  assert.doesNotMatch(it.form.textContent, /Looking for the company/);
  it.fire(it.form, 'submit');
  await settle(5);
  assert.match(it.form.textContent, /Looking for the company/);
  it.fire(it.button('Cancel'), 'click');
  assert.equal(it.closed(), 1);
  answer({ ok: true });
  await settle(5);
  assert.deepEqual(it.made().map(([method]) => method), ['remote.find']);
});

test('profiles of one name are told apart by their companies, never by an id', () => {
  const { page, body, root } = open(false);
  const entry = (label: string, id: string, current = false) => ({ id: label, label, folder: label.toLowerCase(), current, profile: { id, name: 'Alex Lane', username: 'alex.lane' } });
  const entries = [entry('Bakery', 'own', true), entry('Studio', 'e1abb6-two'), entry('Garden', 'e1abb6-two'), entry('Garage', '77aa01-three')];
  page.act(() => page.render(page.h(page.JoinProfileForm, { entries, close() {} }), root));
  const rows = body.byClass('user-pick-row').map((row) => row.textContent);
  assert.equal(rows.length, 2);
  assert.match(rows[0]!, /Studio, Garden/);
  assert.match(rows[1]!, /Garage/);
  assert.doesNotMatch(rows.join(), /e1abb6|77aa01/);
});

test('Join another profile: only the others here are offered, and one is joined by choosing it and saving', async () => {
  const dialog = (ids: string[], added: string[] = []) => {
    const { page, body, root, fire } = open(false);
    const calls: unknown[] = [];
    let closed = 0;
    page.rpc.call = (...args: unknown[]) => { calls.push(args); return Promise.resolve({}); };
    const entries = ids.map((id) => ({ current: id === 'own', profile: { id, name: id, username: id }, ...(added.includes(id) ? { userAdded: true } : {}) }));
    page.act(() => page.render(page.h(page.JoinProfileForm, { entries, close: () => { closed++; } }), root));
    return { offered: page.otherProfiles(entries).map((one: { id: string }) => one.id).join(), form: body.byClass('local-profile')[0]!, rows: () => body.byClass('user-pick-row'), fire,
      joined: () => JSON.parse(JSON.stringify(calls)).filter(([method]: [string]) => method === 'profiles.join'), closed: () => closed };
  };
  assert.equal(dialog(['own', 'own']).offered, '', 'with one profile there is no such choice');
  assert.equal(dialog(['stranger']).offered, '', 'nor while this company\'s own is unknown');
  assert.equal(dialog(['own', 'older', 'kim'], ['kim']).offered, 'older', 'a user added on this PC is another person');
  assert.equal(dialog(['own', 'older', 'kim'], ['own', 'kim']).offered, '', 'and one who was added is offered nobody');

  const two = dialog(['other', 'own', 'other']);
  assert.equal(two.offered, 'other');
  assert.deepEqual(two.rows().map((row) => row.attributes['aria-checked']), ['false'], 'nothing is chosen for the person');
  assert.match(two.form.textContent, /only if that profile is yours too/);
  two.fire(two.form, 'submit');
  two.fire(two.rows()[0]!, 'click');
  assert.deepEqual(two.joined(), [], 'saving without a choice, or choosing alone, joins nothing');
  two.fire(two.form, 'submit');
  await settle(5);
  assert.deepEqual(two.joined(), [['profiles.join', { profileId: 'other' }]]);
  assert.equal(two.closed(), 1);
});

test('New company by a user with a name asks only the company name and takes that user (CEO 20.12.2026)', async () => {
  const { page, root, fire } = open(false);
  const calls: unknown[][] = [];
  page.rpc.call = (method: string, params: unknown) => { if (/^profiles\./.test(method)) calls.push([method, params]); return Promise.resolve({ ok: true, id: 'company-5' }); };
  const entries = ['own', 'other'].map((id) => ({ current: id === 'own', profile: { id, name: id, username: id } }));
  page.act(() => page.render(page.h(page.ProfileForm, { mode: 'new', entries, close() {} }), root));
  const form = root.byClass('local-profile')[0]!;
  assert.equal(form.byClass('user-pick-row').length, 0, 'no user to pick again');
  assert.doesNotMatch(form.textContent, /New user/);
  const inputs = form.byClass('input');
  assert.equal(inputs.length, 1, 'only the company name');
  fire(Object.assign(inputs[0]!, { value: 'Acme' }), 'input');
  fire(form, 'submit');
  await settle(5);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['profiles.createCompany', { company: 'Acme', profileId: 'own' }]]);
});

test('New company takes the only named user on this PC even when this company\'s own has no name; none named: it asks (CEO 20.12.2026)', async () => {
  const form = (entries: unknown[]) => {
    const { page, root, fire } = open(false);
    const calls: unknown[][] = [];
    page.rpc.call = (method: string, params: unknown) => { if (/^profiles\./.test(method)) calls.push([method, params]); return Promise.resolve({ ok: true, id: 'company-5' }); };
    page.act(() => page.render(page.h(page.ProfileForm, { mode: 'new', entries, close() {} }), root));
    return { form: root.byClass('local-profile')[0]!, fire, made: () => JSON.parse(JSON.stringify(calls)) };
  };
  const one = form([{ current: true, profile: { id: 'own', name: '', username: 'own' } }, { profile: { id: 'sam', name: 'Sam', username: 'sam' } }]);
  assert.equal(one.form.byClass('user-pick-row').length, 0, 'no user to pick');
  assert.doesNotMatch(one.form.textContent, /New user/);
  one.fire(Object.assign(one.form.byClass('input')[0]!, { value: 'Acme' }), 'input');
  one.fire(one.form, 'submit');
  await settle(5);
  assert.deepEqual(one.made(), [['profiles.createCompany', { company: 'Acme', profileId: 'sam', own: true }]], 'nobody was offered: for the user who is here');

  const first = form([{ current: true, profile: { id: 'own', name: '', username: 'own' } }]);
  assert.match(first.form.textContent, /New user/, 'nobody named yet: the first user is asked');
  const [company, name] = first.form.byClass('input');
  first.fire(Object.assign(company!, { value: 'Acme' }), 'input');
  first.fire(Object.assign(name!, { value: 'Robin' }), 'input');
  first.fire(first.form, 'submit');
  await settle(5);
  assert.deepEqual(first.made(), [['profiles.createCompany', { company: 'Acme', name: 'Robin', own: true }]], 'the name is of the person who is here');

  for (const choice of ['b', '']) {
    const two = form([{ current: true }, { profile: { id: 'a', name: 'Alex', username: 'a' } }, { profile: { id: 'b', name: 'Robin', username: 'b' } }]);
    assert.equal(two.form.byClass('user-pick-row').length, 2, 'two other people here: the person says which one');
    const [place, user] = two.form.byClass('input');
    two.fire(Object.assign(place!, { value: 'Acme' }), 'input');
    if (choice) two.fire(two.form.byClass('user-pick-row')[1]!, 'click');
    else two.fire(Object.assign(user!, { value: 'Kim' }), 'input');
    two.fire(two.form, 'submit');
    await settle(5);
    assert.deepEqual(two.made(), [['profiles.createCompany', { company: 'Acme', ...(choice ? { profileId: choice } : { name: 'Kim' }) }]], 'whoever they chose, or one more');
  }
});
