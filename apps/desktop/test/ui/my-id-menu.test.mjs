// My ID in the profile menu (23.12.2026): the real menu and its real styles in a real renderer, with a stand-in that plays
// shared/model/my-id.ts – over the RPC in the PC's window, over the app's port on the phone. What it holds: the number, the
// QR view, the devices and their removal, the first question, joining and being asked work with mouse, keyboard and a screen
// reader's names; nothing a request sent stands on the screen; what the key signs is offered only in the window that speaks
// for it; a phone's page never asks a PC for My ID; with My ID off nothing of that is there, and the open company's own code for
// this person stands under the name (company-code.tsx), never the code of the person whose PC serves the page; a tap on "A new device of yours"
// opens the request from every screen of the real phone frame (MobileShell.tsx). Made-up names and numbers.
// SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import QRCode from 'qrcode';
import { validRemoteId } from '../../src/shared/model/remote.ts';
import { qrText } from '../../src/shared/link/find/links.ts';
import { isPersonNumber } from '../../src/shared/person/proof.ts';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const numberFrom = (eight, is = isPersonNumber) => [...'0123456789'].map((last) => eight + last).find(is);
const grouped = (digits) => digits.replace(/(\d{3})(?=\d)/g, '$1 ');
/** The same number in the digits of another script, named by its zero. */
const inScript = (digits, zero) => [...digits].map((digit) => String.fromCodePoint(zero.codePointAt(0) + Number(digit))).join('');
const MINE = numberFrom('48291307');
const OTHER = numberFrom('73150264');
const COMPANY = numberFrom('73150264', validRemoteId); // the same digits as a Company ID, with that one's check digit
/** The one button of My ID in the menu's first view, with its QR code and without. */
const SMALL = `My ID ${grouped(MINE)}. Show the QR code large`;
const PLAIN = `My ID ${grouped(MINE)}. Show My ID large`;
/** What "Copy the link as text" gives, with a made-up key and value. */
const LINK = qrText({ want: 'person', fingerprint: new Uint8Array(32).fill(7), value: new Uint8Array(16).fill(9), at: ['192.0.2.7:48123'] });
const DAY = 86_400_000;
const AT = Date.now();
/** What a stranger's request could carry if a runtime ever let it through: none of it may reach the screen. */
const STRANGER = 'PC, code 48';

/** What MobileShell.tsx draws beside the profile menu, as stand-ins: a chat is a pushed screen, every other route a tab. */
const FRAME = {
  './views.ts': `import { h } from 'preact';
    export const phoneView = (at) => ({ key: at.view, pushed: at.view === 'chat', title: at.view === 'chat' ? '' : 'A tab', body: h('p', {}, at.view === 'chat' ? 'Words of a chat' : 'Words of a tab') });`,
  './Rail.tsx': `export const destinations = new Proxy({}, { get: () => ({ icon: 'x', views: [], open() {} }) }); export const navBadge = () => 0;`,
  './StatusLine.tsx': 'export const StatusLine = () => null;',
  './UpdateButton.tsx': 'export const UpdateButton = () => null;',
  '../feedback/cell.tsx': `export const feedbackCells = () => [{ id: 'feedback', placeholder: true }];`,
  '../workspace/attention.ts': 'export const workspaceAttention = { value: false };',
  '../workspace/phone-swipe.ts': 'export const chatSwipe = () => undefined; export const watchChatSwipe = () => undefined;',
  '../workspace/phone-tabs.ts': 'export const phonePane = () => false;',
  '../workspace/WorkspacePane.tsx': 'export const WorkspacePane = () => null;',
  '../onboarding/TermsCard.tsx': 'export const TermsCard = () => null; export const termsAsked = { value: false };',
  '../calls/calls-list-store.ts': 'export const watchCalls = () => undefined;',
  '../calls/CallPill.tsx': 'export const CallPillRow = () => null;',
  '../plugins/BarIcon.tsx': 'export const TabDashboards = () => null;',
  '../chat/message-tools.ts': 'export const canReply = () => false; export const reply = () => false;',
};
const frame = {
  name: 'frame',
  setup(esbuild) {
    // The test page runs on http, not the Electron app origin. Supply a claimed port only to the My ID door.
    esbuild.onResolve({ filter: /\/lib\/rpc\.ts$/ }, ({ importer }) => importer.endsWith('my-id/door.ts') || importer.endsWith('my-id\\door.ts')
      ? { path: 'port', namespace: 'my-id' } : undefined);
    esbuild.onLoad({ filter: /^port$/, namespace: 'my-id' }, () => ({ resolveDir: root, contents: `
      import { signal } from '@preact/signals';
      export { rpc } from './src/ui/lib/rpc.ts';
      export const desktopPort = window.phoneTest ? undefined : (window.testPort = signal(Symbol()));
    ` }));
    esbuild.onResolve({ filter: /^\.\.?\// }, ({ path: at, importer }) => (importer.endsWith('MobileShell.tsx') && FRAME[at] ? { path: at, namespace: 'frame' } : undefined));
    esbuild.onLoad({ filter: /.*/, namespace: 'frame' }, ({ path: at }) => ({ contents: FRAME[at], loader: 'js', resolveDir: root }));
  },
};

/** Runs in the page before the app's script: a drawn picture, the bridge of the PC window, and the stand-in for My ID. */
function setUp({ phone, users }) {
  const drawn = (paint) => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 96; paint(canvas.getContext('2d')); return canvas.toDataURL('image/jpeg', 0.85); };
  const disc = (c, color, x, y, r) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
  window.portrait = (back, shirt, hair) => drawn((c) => { c.fillStyle = back; c.fillRect(0, 0, 96, 96); disc(c, shirt, 48, 104, 38); disc(c, hair, 48, 38, 23); disc(c, '#e8b796', 48, 45, 18); });
  window.logo = (back, front) => drawn((c) => { c.fillStyle = back; c.fillRect(0, 0, 96, 96); c.fillStyle = front; c.fillRect(24, 26, 48, 10); c.fillRect(43, 26, 10, 46); });
  if (!phone) window.workforce = { connect() {}, platform: 'win32', files: { pickFolder: async () => undefined } };
  window.phoneTest = phone;
  window.pcUsers = users ? [{ id: 'p-me', name: 'Alex Berger' }, { id: 'p1', name: 'Alex Berger' }] : undefined;

  window.myIdCalls = [];
  window.noCode = {}; // 'small' and 'large' may fail independently, by absence or by error
  window.qrReplies = [];
  window.holds = {}; // method → a promise its answer waits for
  window.answers = {}; // method → what it says instead, one after the other: {error} | {result, state}
  const keep = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  window.playMyId = async (method, params) => {
    const loads = window.loads ?? [];
    if (method === 'myId.companies') return phone ? { rows: [], older: [], loads } : []; // the menu looks for both every two seconds: no company elsewhere, no news
    if (method === 'myId.loads') return { loads, waiting: window.waiting ?? [] };
    window.myIdCalls.push({ method, params: keep(params) });
    const { made } = window;
    const picture = method === 'myId.qr' && { number: window.mine.number, failure: window.noCode[params.size] };
    await window.holds[method];
    const said = window.answers[method]?.shift();
    if (said?.state) window.mine = { ...window.mine, ...said.state };
    if (said?.error) throw new Error(said.error);
    if (said && 'result' in said) return keep(said.result);
    const mine = window.mine;
    switch (method) {
      case 'myId.qr':
        window.qrReplies.push({ size: params.size, result: picture.failure ?? 'ok' });
        if (picture.failure === 'error') throw new Error('No connection');
        return picture.number && !picture.failure ? { number: picture.number, url: made.url, qrDataUrl: made.qr } : null;
      case 'myId.qrClosed': return { ok: true };
      case 'myId.first': window.mine = { is: 'in', number: made.number, companies: mine.companies, devices: [{ key: 'k-here', name: 'Alex’s PC', kind: 'pc', here: true }], news: [] }; break;
      case 'myId.connect': window.mine = { ...mine, joining: { digits: '48', until: Date.now() + 300_000 } }; break;
      case 'myId.scan': window.mine = { ...mine, joining: { digits: '35', until: Date.now() + 300_000, scanned: true } }; break;
      case 'myId.again': window.mine = { ...mine, joining: { digits: '61', until: Date.now() + 300_000 } }; break;
      case 'myId.cancel': window.mine = { ...mine, joining: undefined }; break;
      case 'myId.falls': return { falls: keep(window.falls ?? []) };
      case 'myId.remove': window.mine = { ...mine, devices: mine.devices.filter(({ key }) => key !== params.key && !(params.asked.includes(key) && !params.mine.includes(key))) }; return { ok: true };
      case 'myId.decline': window.mine = { ...mine, asking: undefined }; return { ok: true };
      case 'myId.enter':
        if (params.digits !== '48') return { no: 'no-match' };
        window.mine = { ...mine, asking: undefined, devices: [...mine.devices, { key: 'k-new', name: 'New Laptop', kind: 'pc', online: true }] };
        return { ok: true, device: 'New Laptop' };
      default:
    }
    return keep(window.mine);
  };
}

const devices = () => [
  { key: 'k-here', name: 'Alex’s PC', kind: 'pc', here: true },
  { key: 'k-office', name: 'Office PC', kind: 'pc', online: true, lastSeen: AT },
  { key: 'k-phone', name: 'Test Phone', kind: 'phone', lastSeen: AT - 3 * DAY },
  { key: 'k-home', name: 'Home PC', kind: 'pc', lastSeen: AT - 9 * DAY, behind: true },
  { key: 'k-tablet', name: 'Tablet', kind: 'phone', left: AT - 20 * DAY },
];
const inOne = (more = {}) => ({ is: 'in', number: MINE, devices: devices(), companies: 3, news: [], ...more });
const none = (is, more = {}) => ({ is, devices: [], companies: 3, news: [], ...more });
const asks = (more = {}) => ({ count: 1, kind: 'pc', entry: { group: 'typed' }, until: AT + 300_000, name: STRANGER, text: STRANGER, device: STRANGER, ...more });

test('My ID in the profile menu', { timeout: 600_000 }, async (t) => {
  const qr = await QRCode.toDataURL(`https://example.test/my-id#${'made-up-'.repeat(6)}`, { margin: 1, width: 480 });
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    plugins: [frame],
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { MobileShell } from './src/ui/shell/MobileShell.tsx';
      import { ProfileButton } from './src/ui/shell/ProfileMenu.tsx';
      import { JoinProfileForm, ProfileForm } from './src/ui/shell/LocalProfile.tsx';
      import { IdRows } from './src/ui/settings/connect-rows.tsx';
      import { ConfirmHost } from './src/ui/lib/dialog.tsx';
      import { isMobile } from './src/ui/lib/platform.ts';
      import { navigate, route } from './src/ui/lib/router.ts';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { negotiated, session, sessionDisconnected } from './src/ui/lib/session.ts';
      import { settings } from './src/ui/lib/store.ts';
      import { toasts } from './src/ui/lib/toasts.ts';
      import { startBack } from './src/ui/pwa/back.ts';
      import { startNativePort } from './src/ui/pwa/native-port.ts';
      import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
      import { companyList } from './src/ui/settings/settings-lists.ts';
      import { myIdOn, qrOn } from './src/ui/shell/my-id/door.ts';
      import { digitsSince, showMyIdRequest, startMyIdRequests } from './src/ui/shell/my-id/state.ts';
      import { phonePaneOpen } from './src/ui/workspace/phone-pane.ts';
      window.rpcCalls = [];
      window.fixture = { companies: [], devices: [] };
      rpc.call = async (method, params) => {
        window.rpcCalls.push({ method, params });
        if (method.startsWith('myId.')) {
          if (window.phoneTest) throw new Error('a phone page asked a PC for My ID');
          return window.playMyId(method, params);
        }
        if (method === 'companies.list') return { companies: window.fixture.companies, users: window.pcUsers };
        if (method === 'devices.list') return window.fixture.devices;
        if (method === 'remote.state' && window.failState) throw new Error('No connection');
        if (method === 'remote.state') return { self: { ceo: true, ...window.remoteSelf }, hosts: [], incoming: window.incoming ?? [] };
        if (method === 'remote.relay') return { status: window.relay ?? 'connected' };
        if (method === 'remote.qr') { // what this PC knows as it is asked; the answer can come late
          const answer = window.companyCode;
          await window.holds[method];
          if (window.failQr) throw new Error('No connection');
          return answer ? { myId: answer } : {};
        }
        if (method === 'companies.offers') return { offers: [] };
        return { ok: true };
      };
      const heard = {};
      rpc.on = (event, fn) => { (heard[event] ??= new Set()).add(fn); return () => heard[event].delete(fn); };
      /** Something changed on this device: the stand-in has a new state and says so, as the runtime or the app would. */
      window.put = (patch) => {
        window.mine = { ...window.mine, ...patch };
        if (window.phoneTest) window.toPage({ t: 'myId.updated' });
        else for (const fn of heard['myId.updated'] ?? []) fn({ at: Date.now() });
      };
      window.say = (event, data) => { for (const fn of heard[event] ?? []) fn(data); };
      /** The link is cut; the page still knows who it was. */
      window.unlink = () => sessionDisconnected();
      /** The page hangs on another link, whose PC says who it takes this page for (session.info). */
      window.link = (kind) => {
        sessionDisconnected();
        session.value = { kind, secure: true, device: 'ph-1', allowedMethods: ['remote.qr', 'remote.state', 'remote.relay'] };
        negotiated.value = session.value;
      };
      window.app = { route, session, settings, toasts, companyList, myIdOn, qrOn, digitsSince, showMyIdRequest, navigate, isMobile, phonePaneOpen, rpc };
      if (window.phoneTest) { startNativePort(); startPhoneShell(); startBack(); startMyIdRequests(); isMobile.value = true; } // as boot/desktop.ts does
      rpc.status.value = 'open';
      window.hide = () => render(null, document.getElementById('root'));
      window.joinProfile = () => render(h(JoinProfileForm, { entries: window.fixture.companies, close: window.hide }), document.getElementById('root'));
      window.connectCompany = () => render(h(ProfileForm, { entries: window.fixture.companies, mode: 'join', close: window.hide }), document.getElementById('root'));
      window.show = () => render(window.inFrame ? h(MobileShell, {}) : h('div', { class: window.phoneTest ? 'mobile-shell' : undefined, style: 'padding:24px' }, h(ProfileButton, { placement: 'bottom-end' }), h(ConfirmHost, {}),
        window.withRows ? h(IdRows, { self: { id: '700000000', name: 'Harbor Lab', companyId: '700000000', myId: '800000000', ceo: true } }) : null), document.getElementById('root'));
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  // Every page is closed with its subtest: with all of them open the browser stands still before the last ones.
  const opened = [];
  t.afterEach(() => Promise.all(opened.splice(0).map((context) => context.close())));
  if (shots) await mkdir(shots, { recursive: true });

  /** A window or phone page with the menu closed and `mine` as this device's My ID. `at`: the real phone frame on that route;
   *  `late`: the app has not said its 'status' yet, window.online() says it. `code`: My ID has a QR code in this build.
   *  `clock`: page.clock can move the time on. `users`: this PC offers users of its own. */
  const start = async ({ phone = false, mine, falls, on = true, code = true, can = true, pad = false, four = false, rows = false, name = 'Alex Berger', width, height, zoom = 1, at, late = false, clock = false, users = false }) => {
    const viewport = { width: width ?? (phone ? 360 : 760), height: height ?? (phone ? 740 : 720) };
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 * zoom, ...(phone ? { hasTouch: true, userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' } : {}) });
    opened.push(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    // Only the fixture and the app's own icons; no other traffic. (https: the clipboard needs a secure page.)
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(setUp, { phone, users });
    if (clock) await page.clock.install();
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate((given) => {
      const { app, fixture, logo, portrait } = window;
      Object.assign(window, { mine: given.mine, falls: given.falls, made: given.made, withRows: given.rows });
      app.myIdOn.value = given.on;
      app.qrOn.value = given.code;
      if (given.at) { window.inFrame = true; app.isMobile.value = true; app.navigate(given.at); }
      const me = portrait('#cfe3dc', '#2f5d50', '#5b3a26');
      const [harbor, north] = [logo('#23303f', '#ffd27a'), logo('#7a3e9d', '#ffffff')];
      app.settings.value = { profile: { name: given.name, company: 'Harbor Lab', avatarFileId: 'file-me' } };
      if (!given.phone) {
        fixture.companies = [
          { id: null, label: 'Harbor Lab', folder: 'workspace', current: true, role: 'owner', linkedPcs: [], logo: harbor, profile: { id: 'p-me', name: given.name, username: 'alex', photo: me, photoOf: 'file-me' } },
          { id: 'c-north', label: 'Northlight Studio', folder: 'company-2', current: false, running: true, role: 'owner', linkedPcs: [], logo: north, profile: { id: 'p1', name: given.name, username: 'alex.north' } },
        ];
        fixture.devices = [{ id: 'pc-1', name: 'Desk PC', kind: 'pc', role: 'peer', user: 1, userName: given.name, fingerprint: 'pc-1', addresses: [], caps: {}, status: 'online', self: true }];
        app.companyList.items.value = fixture.companies;
        return;
      }
      app.session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: [] };
      const { port1, port2 } = new MessageChannel();
      window.shellMessages = [];
      port1.onmessage = async ({ data }) => {
        const said = JSON.parse(data);
        window.shellMessages.push(said);
        if (said.t !== 'myId') return;
        try { window.toPage({ t: 'myId', id: said.id, result: (await window.playMyId(`myId.${said.call}`, said.params)) ?? null }); }
        catch (cause) { window.toPage({ t: 'myId', id: said.id, error: cause.message }); }
      };
      window.toPage = (message) => port1.postMessage(JSON.stringify(message)); // the app sends JSON strings
      window.postMessage('autark-port', location.origin, [port2]);
      window.online = () => window.toPage({ t: 'status', connected: true, leave: true, offers: true, ...(given.can ? { myId: true, myIdPad: given.pad, myIdFour: given.four } : {}) });
      if (!given.late) window.online();
      window.toPage({ t: 'companies', list: [
        { id: 'harbor', name: 'Harbor Lab', current: true, person: given.name, avatar: me, logo: harbor },
        { id: 'north', name: 'Northlight Studio', person: given.name, avatar: me, logo: north },
      ] });
    }, { phone, mine, falls, on, code, can, pad, four, rows, name, at, late, made: { number: MINE, url: 'https://example.test/my-id', qr } });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; window.show(); });
    const button = (label) => page.getByRole('button', { name: label, exact: true });
    const popover = page.locator('.popover.profile-menu');
    /** Two frames first: a view that grew is placed again a frame later (lib/popover.tsx, ResizeObserver). Then the slide. */
    const settled = () => page.evaluate(async () => {
      for (const _ of [1, 2]) await new Promise(requestAnimationFrame);
      await Promise.all(document.querySelector('.popover').getAnimations().map((one) => one.finished));
    });
    return {
      page, errors, button, popover, settled,
      item: (label) => page.getByRole('menuitem', { name: label }),
      text: () => popover.innerText(),
      calls: (...methods) => page.evaluate((wanted) => window.myIdCalls.filter(({ method }) => wanted.includes(method)), methods.map((one) => `myId.${one}`)),
      waitCalls: (method, count) => page.waitForFunction(([wanted, n]) => window.myIdCalls.filter((one) => one.method === wanted).length >= n, [`myId.${method}`, count], { timeout: 5000 }),
      replied: (size, result) => page.waitForFunction(([size, result]) => window.qrReplies.some((one) => one.size === size && one.result === result), [size, result], { timeout: 5000 }),
      put: (patch) => page.evaluate((one) => window.put(one), patch),
      answer: (method, ...said) => page.evaluate(([one, list]) => { window.answers[one] = list; }, [`myId.${method}`, said]),
      open: async () => { await button('Profile menu').click(); await popover.waitFor({ timeout: 5000 }); await settled(); },
      /** The first view's button of this number: the small code, or the number where there is none. */
      stands: (digits) => popover.getByRole('button', { name: new RegExp(`^(My ID|Device code) ${grouped(digits)}\\.`) }).waitFor({ timeout: 5000 }),
      see: (words) => popover.getByText(words, { exact: typeof words === 'string' }).first().waitFor({ timeout: 5000 }),
      /** No pop-up, nothing past the menu's edge, nothing past the window's; measured once the menu has slid in. */
      fits: async (what) => {
        await settled();
        const out = await page.evaluate(() => {
          const menu = document.querySelector('.popover.profile-menu');
          const box = menu.getBoundingClientRect();
          const past = [...menu.querySelectorAll('*')].filter((el) => !el.closest('svg') && !el.classList.contains('sr-only')).filter((el) => { const own = el.getBoundingClientRect(); return own.width && (own.right > box.right + .5 || own.left < box.left - .5); }).map((el) => el.className || el.tagName);
          return { past, wide: box.right > innerWidth + .5 || box.left < -.5, high: box.bottom > innerHeight + .5 || box.top < -.5, menus: document.querySelectorAll('.popover').length };
        });
        assert.deepEqual(out, { past: [], wide: false, high: false, menus: 1 }, `${what}: everything inside one menu`);
      },
      shoot: async (file, theme = 'light') => {
        if (!shots) return;
        await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await page.mouse.move(2, viewport.height - 2);
        await page.evaluate(() => Promise.all([...document.querySelectorAll('.popover .icon')].map((one) => { // a mask is drawn once its file is there
          const image = new Image();
          image.src = /url\("?([^")]+)/.exec(one.style.getPropertyValue('--icon'))?.[1] ?? '';
          return image.decode().catch(() => undefined);
        })));
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(shots, `${file}.png`) });
        await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      },
    };
  };
  /** A row of the menu itself, under My ID. The phone has its Settings in the top row of the app, not here. */
  const rowBelow = (phone, popover, item) => phone ? popover.getByText('Northlight Studio', { exact: true }).first() : item(/^Settings/);
  const both = async (name, run) => { for (const phone of [false, true]) await t.test(`${phone ? 'the phone' : 'the PC'}: ${name}`, () => run(phone, phone ? 'phone' : 'pc')); };

  await both('with My ID off nothing of it is there, and nobody is asked', async (phone) => {
    const { page, errors, button, popover, open, text, calls } = await start({ phone, on: false, mine: inOne({ asking: asks() }), rows: !phone });
    await open();
    assert.doesNotMatch(await text(), /My ID|wants to join|device of yours/);
    await button('Your account').click();
    await page.getByRole('dialog', { name: 'Your account' }).waitFor({ timeout: 5000 });
    assert.equal(await popover.locator('[class*="my-id"]').count(), 0, 'no part of it');
    assert.equal(await page.evaluate(() => window.myIdCalls.length), 0, 'no call');
    if (phone) assert.equal(await page.evaluate(() => window.shellMessages.filter(({ t: kind }) => kind === 'myId').length), 0);
    else await page.locator('#root').getByText('Device code', { exact: true }).waitFor({ timeout: 5000 }); // the small window under Team keeps its row
    assert.deepEqual(await calls('get'), []);
    assert.deepEqual(errors, []);
  });

  // While My ID is off: the open company's own code for this person.
  const codeOf = (digits) => ({ code: digits, url: 'https://example.test/join', qrDataUrl: qr });
  const OWN = numberFrom('48291307', validRemoteId);
  /** This page's link: whom its PC takes it for, and the code that PC would hand out. */
  const link = (page, kind, code, more = {}) => page.evaluate(([who, answer, given]) => { Object.assign(window, { companyCode: answer }, given); window.link(who); }, [kind, code && codeOf(code), more]);
  const asked = (page, method) => page.evaluate((wanted) => window.rpcCalls.filter((one) => one.method === wanted).length, method);
  const askedFor = (page, method, count) => page.waitForFunction(([wanted, n]) => window.rpcCalls.filter((one) => one.method === wanted).length === n, [method, count], { timeout: 5000 });
  const shownAs = (digits) => `Device code ${grouped(digits)}. Show the QR code large`;

  await both('the open company\'s code under the name, small and large, with Copy', async (phone, at) => {
    const { page, errors, button, popover, open, see, fits, shoot } = await start({ phone, on: false });
    await link(page, phone ? 'device' : 'owner', OWN);
    assert.equal(await asked(page, 'remote.state'), 0, 'reading it lets devices in for a while: not before a code is on show');
    await open();
    const small = button(shownAs(OWN));
    await small.locator('img').waitFor({ timeout: 5000 });
    await askedFor(page, 'remote.state', 1); // with the code a device can join
    await fits('the small code');
    const [name, box] = [await popover.getByText('Alex Berger', { exact: true }).first().boundingBox(), await small.boundingBox()];
    assert.ok(box.x >= name.x + name.width && box.y < name.y + name.height, 'beside the name');
    await shoot(`${at}-company-code`);
    await shoot(`${at}-company-code-dark`, 'dark');

    await small.click();
    await page.getByRole('img', { name: 'QR code of Device code' }).waitFor({ timeout: 5000 });
    await see('Scan or type this on your other device to open Harbor Lab there.');
    await see(grouped(OWN));
    await fits('the large code');
    await shoot(`${at}-company-code-large`);
    await shoot(`${at}-company-code-large-dark`, 'dark');
    await button('Copy Device code').click();
    await page.getByRole('status').filter({ hasText: 'Copied' }).waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), grouped(OWN));

    for (const leave of [() => button('Show the code small').click(), () => button('Back').click(), () => page.keyboard.press('Escape')]) {
      await leave();
      await small.waitFor({ timeout: 5000 });
      await focusIs(page, shownAs(OWN), 'the focus is back on the code');
      await small.click();
      await button('Back').waitFor({ timeout: 5000 });
    }
    assert.deepEqual(await page.evaluate(() => window.myIdCalls), [], 'nothing of the new My ID is asked');
    assert.deepEqual(errors, []);
  });

  await both('a device that asks to join shows in the menu and is answered in Settings › Devices; what stops a scan is said', async (phone, at) => {
    const { page, errors, button, item, popover, open, see, fits, shoot } = await start({ phone, on: false });
    await link(page, phone ? 'device' : 'owner', OWN, { relay: 'off' });
    await open();
    await button(shownAs(OWN)).click();
    await see('Right now this works only on the same network.');
    await fits('the large code with its note');
    await page.evaluate(() => { window.remoteSelf = { findable: false }; window.say('remote.updated', { self: { findable: false }, hosts: [], incoming: [] }); });
    await see('This device takes no join requests.');
    await page.evaluate(() => window.say('remote.updated', { self: {}, hosts: [], incoming: [{ id: 'r1', kind: 'personal', deviceKind: 'phone', name: 'Test Phone' }] }));
    await item('Test Phone asks to join').waitFor({ timeout: 5000 });
    await fits('a device asks, over the large code');
    await button('Back').click();
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    await fits('a device asks');
    await shoot(`${at}-company-code-asks`);
    await item('Test Phone asks to join').click();
    await popover.waitFor({ state: 'detached', timeout: 5000 });
    const { view, section } = await page.evaluate(() => window.app.route.value);
    assert.deepEqual([view, section], ['settings', 'devices']);
    assert.deepEqual(errors, []);
  });

  await both('a device that asks before the menu\'s first paint shows too', async (phone) => {
    const { page, errors, button, item, popover, open } = await start({ phone, on: false });
    await link(page, phone ? 'device' : 'owner', OWN);
    await open();
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await popover.waitFor({ state: 'detached', timeout: 5000 });
    await page.evaluate(async () => {
      const paint = window.requestAnimationFrame;
      const waiting = [];
      window.requestAnimationFrame = (fn) => waiting.push(fn); // no paint yet
      document.querySelector('button[aria-label="Profile menu"]').click();
      await new Promise((done) => { setTimeout(done, 0); });
      window.say('remote.updated', { self: {}, hosts: [], incoming: [{ id: 'r1', kind: 'personal', deviceKind: 'phone', name: 'Test Phone' }] });
      window.requestAnimationFrame = paint;
      for (const fn of waiting) paint(fn);
    });
    await item('Test Phone asks to join').waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await both('an iPhone or an older app: the open company\'s own code, one step behind the large My ID', async (phone, at) => {
    const { page, errors, button, item, popover, open, see, fits, shoot } = await start({ phone, mine: inOne() });
    await link(page, phone ? 'device' : 'owner', OWN);
    await open();
    await button(SMALL).click();
    await button('Back').waitFor({ timeout: 5000 });
    assert.deepEqual([await asked(page, 'remote.qr'), await asked(page, 'remote.state')], [0, 0], 'nothing of it is read before it is wanted');
    await fits('the large My ID with the row');
    await button('iPhone or older Autark app').click();
    const large = page.getByRole('img', { name: 'QR code of Device code' });
    await large.waitFor({ timeout: 5000 });
    await see('On an iPhone or in an older Autark app, scan or type this to open Harbor Lab there.');
    await see(grouped(OWN));
    await askedFor(page, 'remote.state', 1); // with the code on show a device can join
    await fits('the older code');
    await shoot(`${at}-older-code`);
    await shoot(`${at}-older-code-dark`, 'dark');
    await page.evaluate(() => {
      window.incoming = [{ id: 'r1', kind: 'personal', deviceKind: 'phone', name: 'Test Phone' }]; // it still asks when the view comes back
      window.say('remote.updated', { self: {}, hosts: [], incoming: window.incoming });
    });
    await item('Test Phone asks to join').waitFor({ timeout: 5000 });
    await fits('a device asks, over the older code');
    for (const leave of [() => button('Back to My ID').click(), () => button('Back').click(), () => page.keyboard.press('Escape')]) {
      await leave();
      await large.waitFor({ state: 'detached', timeout: 5000 });
      await see(grouped(MINE));
      await button('iPhone or older Autark app').click();
      await large.waitFor({ timeout: 5000 });
    }
    await item('Test Phone asks to join').click();
    await popover.waitFor({ state: 'detached', timeout: 5000 });
    const { view, section } = await page.evaluate(() => window.app.route.value);
    assert.deepEqual([view, section], ['settings', 'devices']);
    assert.deepEqual(errors, []);
  });

  await both('while there is no number yet, the older code is there without one: nobody makes a My ID for an iPhone', async (phone, at) => {
    for (const [name, mine] of [['asks', none('ask')], ['waits', inOne({ number: undefined, waits: 'offline' })], ['sealed', none('sealed')]]) {
      const { page, errors, button, open, see, fits, shoot } = await start({ phone, mine });
      await link(page, phone ? 'device' : 'owner', OWN);
      await open();
      const row = button('iPhone or older Autark app');
      await row.waitFor({ timeout: 5000 });
      assert.equal(await row.count(), 1);
      assert.deepEqual([await asked(page, 'remote.qr'), await asked(page, 'remote.state')], [0, 0], 'nothing of it is read before it is wanted');
      await fits(`${name}, with the row`);
      await shoot(`${at}-older-row-${name}`);
      await row.click();
      await page.getByRole('img', { name: 'QR code of Device code' }).waitFor({ timeout: 5000 });
      await see(grouped(OWN));
      await button('Back').click();
      await row.waitFor({ timeout: 5000 });
      await page.waitForFunction(() => document.activeElement?.textContent === 'iPhone or older Autark app', undefined, { timeout: 5000 });
      const calls = await page.evaluate(() => window.myIdCalls.map(({ method }) => method));
      assert.ok(!calls.includes('myId.first') && !calls.includes('myId.connect'), `${name}: no My ID is made or joined for it`);
      assert.deepEqual(errors, []);
    }
    if (!phone) return;
    const guest = await start({ phone, mine: none('ask') });
    await link(guest.page, 'person', OWN);
    await guest.open();
    await guest.see('Is this your first device?');
    assert.equal(await guest.button('iPhone or older Autark app').count(), 0, 'somebody else\'s PC: their code stays theirs');
    assert.deepEqual(guest.errors, []);
  });

  await both('no older code: it says so, and a page of somebody else\'s PC does not offer it', async (phone) => {
    const own = await start({ phone, mine: inOne() });
    await link(own.page, phone ? 'device' : 'owner');
    await own.open();
    await own.button(SMALL).click();
    await own.button('iPhone or older Autark app').click();
    await own.see('This code is not here right now. Go back and try again.');
    await own.button('Back').click();
    await own.see(grouped(MINE));
    assert.deepEqual(own.errors, []);
    if (!phone) return;
    const guest = await start({ phone, mine: inOne() });
    await link(guest.page, 'person', OWN);
    await guest.open();
    await guest.button(SMALL).click();
    await guest.button('Back').waitFor({ timeout: 5000 });
    assert.equal(await guest.button('iPhone or older Autark app').count(), 0);
    assert.deepEqual(guest.errors, []);
  });

  await t.test('the small windows under Team: a QR code goes with the link that gave it', async () => {
    const { page, errors } = await start({ on: false, rows: true });
    const picture = page.locator('#root').getByRole('img', { name: 'QR code of the Device code' });
    const next = await QRCode.toDataURL('https://example.test/the-next-link', { margin: 1, width: 480 });
    await link(page, 'owner', OWN);
    await picture.waitFor({ timeout: 5000 });
    const before = await asked(page, 'remote.qr');
    await page.evaluate(() => { window.holds['remote.qr'] = new Promise((done) => { window.release = done; }); window.unlink(); });
    await picture.waitFor({ state: 'detached', timeout: 5000 });
    await page.evaluate((url) => { window.companyCode = { ...window.companyCode, qrDataUrl: url }; window.link('owner'); }, next);
    await page.waitForFunction((had) => window.rpcCalls.filter(({ method }) => method === 'remote.qr').length > had, before, { timeout: 5000 });
    await page.waitForTimeout(200);
    assert.equal(await picture.count(), 0, 'the new link has not answered yet');
    await page.evaluate(() => window.release());
    await picture.waitFor({ timeout: 5000 });
    assert.equal(await picture.getAttribute('src'), next);
    assert.deepEqual(errors, []);
  });

  await t.test('the phone: the code of the person whose PC serves the page never stands under this person\'s name', async () => {
    const { page, errors, button, open, text } = await start({ phone: true, on: false });
    const gone = async (what) => { await page.waitForTimeout(200); assert.doesNotMatch(await text(), new RegExp(`My ID|${grouped(OWN)}|${grouped(COMPANY)}`), what); };
    // Another person's PC from the start, though it would answer.
    await link(page, 'person', COMPANY);
    await open();
    await gone('another person\'s PC');
    assert.equal(await asked(page, 'remote.qr'), 0, 'its code is not even asked for');
    // The own PC, then a hop to the other person's while the menu stands open.
    await link(page, 'device', OWN);
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    await link(page, 'person', COMPANY);
    await gone('after the hop');
    assert.equal(await asked(page, 'remote.qr'), 1);
    // The own PC's answer comes when the page hangs on the other person's already.
    await page.evaluate(() => { window.holds['remote.qr'] = new Promise((done) => { window.release = done; }); });
    await link(page, 'device', OWN);
    await page.waitForFunction(() => window.rpcCalls.filter(({ method }) => method === 'remote.qr').length === 2, undefined, { timeout: 5000 });
    await link(page, 'person', COMPANY);
    await page.evaluate(() => { window.release(); delete window.holds['remote.qr']; });
    await gone('a late answer');
    // Between two own PCs the late answer of the first does not replace the second's.
    await page.evaluate(() => { window.holds['remote.qr'] = new Promise((done) => { window.release = done; }); });
    await link(page, 'device', OWN);
    await page.waitForFunction(() => window.rpcCalls.filter(({ method }) => method === 'remote.qr').length === 3, undefined, { timeout: 5000 });
    await page.evaluate(() => { delete window.holds['remote.qr']; });
    await link(page, 'device', COMPANY);
    await button(shownAs(COMPANY)).waitFor({ timeout: 5000 });
    await page.evaluate(() => window.release());
    await page.waitForTimeout(200);
    assert.equal(await button(shownAs(COMPANY)).count(), 1);
    assert.equal(await button(shownAs(OWN)).count(), 0);
    assert.deepEqual(errors, []);
  });

  await both('no code of this person here: nothing stands there', async (phone) => {
    const { page, errors, popover, open, text } = await start({ phone, on: false });
    await link(page, phone ? 'device' : 'owner', null);
    await open();
    await popover.locator('.my-id-small-code').waitFor({ state: 'detached', timeout: 5000 });
    assert.doesNotMatch(await text(), /My ID/);
    assert.deepEqual(errors, []);
  });

  await both('a shown code is gone as soon as its link is cut, and stays gone while the next answer waits or fails', async (phone) => {
    for (const large of [false, true]) {
      const { page, errors, button, item, popover, open, see, text } = await start({ phone, on: false });
      const kind = phone ? 'device' : 'owner';
      const what = large ? 'large' : 'small';
      const nothing = async (when) => {
        assert.doesNotMatch(await text(), new RegExp(`${grouped(OWN)}|${grouped(COMPANY)}|asks to join|same network`), `${what}, ${when}`);
        assert.equal(await popover.locator('img[src^="data:image/png"]').count(), 0, `${what}, ${when}: no QR code`);
      };
      const hold = () => page.evaluate(() => { window.holds['remote.qr'] = new Promise((done) => { window.release = done; }); });
      await link(page, kind, OWN, { relay: 'off', incoming: [{ id: 'r1', kind: 'personal', deviceKind: 'phone', name: 'Test Phone' }] });
      await open();
      await button(shownAs(OWN)).waitFor({ timeout: 5000 });
      await item('Test Phone asks to join').waitFor({ timeout: 5000 });
      if (large) { await button(shownAs(OWN)).click(); await see('Right now this works only on the same network.'); }
      await page.evaluate(async () => { window.unlink(); for (const _ of [1, 2]) await new Promise(requestAnimationFrame); });
      await nothing('the link is cut');
      // The next link's answer is on its way, then it fails: no old code, and no button that does nothing.
      await hold();
      await link(page, kind, COMPANY, { failQr: true, relay: 'connected', incoming: [] });
      await askedFor(page, 'remote.qr', 2);
      await nothing('the next answer waits');
      await page.evaluate(() => { window.release(); delete window.holds['remote.qr']; });
      await popover.locator('.my-id-small-code').waitFor({ state: 'detached', timeout: 5000 });
      await nothing('the next answer failed');
      // The PC says something changed: the new link's own code comes.
      await page.evaluate(() => { window.failQr = false; window.say('remote.updated', { self: {}, hosts: [], incoming: [] }); });
      if (large) await see(grouped(COMPANY)); // the large view is still the one that was opened
      else await button(shownAs(COMPANY)).waitFor({ timeout: 5000 });
      assert.equal(await button(shownAs(OWN)).count(), 0);
      assert.doesNotMatch(await text(), new RegExp(grouped(OWN)));
      assert.deepEqual(errors, []);
    }
  });

  await both('a first answer that fails leaves no empty button, and the next opening asks again', async (phone) => {
    const { page, errors, button, popover, open, text } = await start({ phone, on: false });
    await link(page, phone ? 'device' : 'owner', OWN, { failQr: true });
    await open();
    await askedFor(page, 'remote.qr', 1);
    await popover.locator('.my-id-small-code').waitFor({ state: 'detached', timeout: 5000 });
    assert.doesNotMatch(await text(), /My ID/);
    assert.equal(await asked(page, 'remote.state'), 0, 'no code, so no device is let in');
    await page.keyboard.press('Escape');
    await popover.waitFor({ state: 'detached', timeout: 5000 });
    await page.evaluate(() => { window.failQr = false; });
    await open();
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await both('devices are let in only while the code can be seen: asked again while it stands, not in the account view, not closed, not hidden', async (phone) => {
    const { page, errors, button, popover, open } = await start({ phone, on: false, clock: true });
    const later = async () => { await page.clock.fastForward(11 * 60_000); await page.waitForTimeout(150); };
    const count = async (wanted, when) => assert.equal(await asked(page, 'remote.state'), wanted, when);
    await link(page, phone ? 'device' : 'owner', OWN);
    await later();
    await count(0, 'the menu was never open');
    await open();
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    await askedFor(page, 'remote.state', 1);
    await later();
    await count(2, 'the small code stands for longer');
    await button(shownAs(OWN)).click();
    await button('Copy Device code').waitFor({ timeout: 5000 });
    await later();
    await count(3, 'the large code stands for longer');
    await button('Back').click();
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    await button('Your account').click();
    await button(shownAs(OWN)).waitFor({ state: 'detached', timeout: 5000 });
    await later();
    await later();
    await count(3, 'the account view has no code');
    await button('Your account').click();
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    await askedFor(page, 'remote.state', 4); // the code is back
    const hide = (hidden) => page.evaluate((value) => { Object.defineProperty(document, 'hidden', { value, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
    await hide(true);
    await later();
    await count(4, 'the window is not in view');
    await hide(false);
    await askedFor(page, 'remote.state', 5); // in view again
    await page.keyboard.press('Escape');
    await popover.waitFor({ state: 'detached', timeout: 5000 });
    await later();
    await count(5, 'the menu is closed');
    // A company without a code of this person: nothing to scan, nobody let in.
    await link(page, phone ? 'device' : 'owner', null);
    await open();
    await askedFor(page, 'remote.qr', 2);
    await popover.locator('.my-id-small-code').waitFor({ state: 'detached', timeout: 5000 });
    await later();
    await count(5, 'no code stands there');
    assert.deepEqual(errors, []);
  });

  await both('a failed read that lets devices in comes again soon, not after ten minutes', async (phone) => {
    const { page, errors, button, open } = await start({ phone, on: false, clock: true });
    const later = async (seconds) => { await page.clock.fastForward(seconds * 1000); await page.waitForTimeout(150); };
    await link(page, phone ? 'device' : 'owner', OWN);
    await page.evaluate(() => { window.failState = true; });
    await open();
    await button(shownAs(OWN)).waitFor({ timeout: 5000 });
    await askedFor(page, 'remote.state', 1);
    await later(15);
    assert.equal(await asked(page, 'remote.state'), 1, 'not at once');
    await later(20);
    assert.equal(await asked(page, 'remote.state'), 2, 'soon, and it fails again');
    await page.evaluate(() => { window.failState = false; });
    await later(35);
    assert.equal(await asked(page, 'remote.state'), 3, 'and once more');
    await later(5 * 60);
    assert.equal(await asked(page, 'remote.state'), 3, 'it worked: back to every ten minutes');
    await later(6 * 60);
    assert.equal(await asked(page, 'remote.state'), 4, 'ten minutes later');
    assert.deepEqual(errors, []);
  });

  await both('Copy says when it could not copy', async (phone) => {
    const { page, errors, button, open } = await start({ phone, on: false });
    await link(page, phone ? 'device' : 'owner', OWN);
    await open();
    await button(shownAs(OWN)).click();
    for (const clipboard of ['denied', 'missing']) {
      await page.evaluate((how) => {
        window.app.toasts.value = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: how === 'denied' ? { writeText: () => Promise.reject(new Error('Write permission denied.')) } : undefined });
      }, clipboard);
      await button('Copy Device code').click();
      await page.waitForFunction(() => window.app.toasts.value.some(({ title }) => title === 'Could not copy'), undefined, { timeout: 5000 });
      assert.equal(await page.getByRole('status').filter({ hasText: 'Copied' }).count(), 0, clipboard);
    }
    assert.deepEqual(errors, []);
  });

  await both('a long name and a narrow window leave the open company\'s code whole', async (phone, at) => {
    for (const width of phone ? [360, 280] : [760, 420]) {
      const { page, errors, button, open, fits, shoot } = await start({ phone, on: false, name: 'Maximiliana Hohenberger-Winterfeld von der Sonnenalm', width });
      await link(page, phone ? 'device' : 'owner', OWN);
      await open();
      await button(shownAs(OWN)).locator('img').waitFor({ timeout: 5000 });
      await fits(`small at ${width}`);
      await shoot(`${at}-company-code-long-${width}`);
      await button(shownAs(OWN)).click();
      await page.getByRole('img', { name: 'QR code of Device code' }).waitFor({ timeout: 5000 });
      await fits(`large at ${width}`);
      await shoot(`${at}-company-code-long-${width}-large`);
      assert.deepEqual(errors, []);
    }
  });

  await both('the QR code small beside the name, and large with the number under it', async (phone, at) => {
    const { page, errors, button, popover, item, open, text, see, fits, shoot, put, calls, waitCalls } = await start({ phone, mine: inOne() });
    await open();
    const small = button(SMALL); // its name says the number and what a press does
    await small.locator('img').waitFor({ timeout: 5000 });
    await fits('the rows');
    const [name, code, gear] = await Promise.all([popover.locator('.profile-name').first(), small, button('Your account')].map((one) => one.boundingBox()));
    assert.ok(code.width === 44 && code.height === 44, `a small square code (${code.width}×${code.height})`);
    assert.ok(name.x + name.width <= code.x && code.x + code.width <= gear.x, 'the name, the code, the gear');
    assert.ok(code.y < name.y + name.height && name.y < code.y + code.height, 'in one row');
    assert.equal((await text()).includes(grouped(MINE)), false, 'the number stands in the large view');
    await shoot(`${at}-rows`);
    await shoot(`${at}-rows-dark`, 'dark');
    assert.deepEqual((await calls('qr')).map(({ params }) => params), [{ size: 'small' }], 'asked for once');

    await small.click();
    await page.getByRole('dialog', { name: 'My ID' }).waitFor({ timeout: 5000 });
    await see('On the new device, scan this or type My ID.');
    const large = page.getByRole('img', { name: 'QR code of My ID' });
    await large.waitFor({ timeout: 5000 });
    assert.equal((await text()).split(grouped(MINE)).length, 2, 'the number stands once');
    const [drawn, under] = await Promise.all([large, popover.locator('.my-id-large .my-id-number')].map((one) => one.boundingBox()));
    assert.ok(drawn.width > 2 * code.width - 4 && drawn.y + drawn.height <= under.y, `a large code (${drawn.width}), the number under it`);
    await focusIs(page, 'On the new device, scan this or type My ID.', 'what stands here is read out first');
    assert.equal(await button(/^Add( a company)?$/).count(), 0, 'no plus');
    await waitCalls('qr', 2);
    assert.deepEqual((await calls('qr')).at(-1).params, { size: 'large' });
    await fits('the QR view');
    await shoot(`${at}-qr`);
    await shoot(`${at}-qr-dark`, 'dark');
    await button('Copy My ID').click();
    await page.getByRole('status').filter({ hasText: 'Copied' }).waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), grouped(MINE));

    // Every way out: Back, Escape.
    const closed = async () => { await small.waitFor({ timeout: 5000 }); await large.waitFor({ state: 'detached', timeout: 5000 }); await rowBelow(phone, popover, item).waitFor({ timeout: 5000 }); };
    await button('Back').click();
    await closed();
    await small.click();
    await large.waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await closed();
    await focusIs(page, SMALL, 'the focus is back on the code');
    await page.keyboard.press('Escape');
    await waitCalls('qrClosed', 1);
    assert.equal((await calls('qrClosed')).length, 1, 'the code runs out with the menu, once');

    // No number yet.
    await put({ number: undefined, waits: 'offline' });
    await open();
    await see('My ID appears when you are online');
    assert.equal(await popover.locator('.my-id-show, .my-id-small-code').count(), 0, 'and no code');
    await shoot(`${at}-no-number`);
    await put({ waits: 'soon' });
    await see('My ID appears soon');
    assert.deepEqual(errors, []);
  });

  for (const code of [true, false]) await both(`a long name and a narrow window shorten the name, never the number or the gear (${code ? 'with' : 'without'} a QR code)`, async (phone, at) => {
    const { page, button, open, stands, text, fits, shoot } = await start({ phone, code, mine: inOne(), name: 'Maximiliana Hohenberger-Winterfeld von der Sonnenalm', width: phone ? 280 : 420 });
    await open();
    await stands(MINE);
    await fits('the long name');
    for (const label of [code ? SMALL : PLAIN, 'Your account']) {
      const box = await button(label).boundingBox();
      assert.ok(box.width >= 28 && box.height >= 28, `${label} keeps its size (${box.width}×${box.height})`);
    }
    if (code) assert.equal((await text()).includes(grouped(MINE)), false, 'the code alone');
    const cut = code ? undefined : await page.evaluate(() => {
      const line = document.querySelector('.popover .my-id-show .my-id-number');
      const words = document.createRange();
      words.selectNodeContents(line);
      const { left, right } = words.getBoundingClientRect();
      const over = [];
      for (let el = line; el && !el.classList.contains('popover'); el = el.parentElement) {
        const box = el.getBoundingClientRect();
        if (getComputedStyle(el).overflowX !== 'visible' && (right > box.right + .5 || left < box.left - .5)) over.push(el.className);
      }
      return { drawn: right > left, over };
    });
    if (cut) assert.deepEqual(cut, { drawn: true, over: [] }, 'the number stands there whole');
    await shoot(`${at}${code ? '' : '-plain'}-long-name`);
  });

  await both('without its code the QR view says so, and the code comes by itself with the next news', async (phone, at) => {
    const { page, errors, button, open, put, see, text, fits, shoot, calls, waitCalls, replied } = await start({ phone, mine: inOne() });
    const code = page.getByRole('img', { name: 'QR code of My ID' });
    for (const noCode of ['none', 'error']) {
      await page.evaluate((value) => { window.noCode = { small: value, large: value }; window.qrReplies = []; }, noCode);
      await open();
      await replied('small', noCode);
      await button(PLAIN).waitFor();
      await page.locator('.my-id-small-code').waitFor({ state: 'detached' });
      assert.equal(await button(SMALL).count(), 0);
      await button(PLAIN).click();
      await replied('large', noCode); // the status alone might be from the previous small failure
      await see('The code is not here yet. Type My ID instead.');
      await see('On the new device, type My ID.');
      await see(grouped(MINE));
      assert.equal(await code.count(), 0);
      await fits(`no code (${noCode})`);
      if (noCode === 'none') { await shoot(`${at}-qr-none`); await shoot(`${at}-qr-none-dark`, 'dark'); }
      await page.evaluate(() => { window.noCode = {}; });
      await put({});
      await replied('large', 'ok');
      await code.waitFor({ timeout: 5000 });
      await see('On the new device, scan this or type My ID.');
      assert.doesNotMatch(await text(), /not here yet/);
      await button('Back').click();
      await replied('small', 'ok');
      await button(SMALL).locator('img').waitFor({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    }
    if (!phone) { // the runtime was away: the code from before may be dead, so a new one is asked for
      await open();
      await button(SMALL).click();
      await code.waitFor({ timeout: 5000 });
      const before = (await calls('qr')).length;
      await page.evaluate(() => { window.app.rpc.status.value = 'closed'; });
      await page.evaluate(() => { window.app.rpc.status.value = 'open'; });
      await waitCalls('qr', before + 1);
      await code.waitFor({ timeout: 5000 });
    }
    assert.deepEqual(errors, []);
  });

  await both('the account view: my devices and what happened', async (phone, at) => {
    const news = [
      { id: 'n1', at: AT - 2 * 3_600_000, what: 'added', device: 'Office PC', by: 'Test Phone', agent: 'Sarah' },
      { id: 'n2', at: AT - 2 * DAY, what: 'removed', device: 'Old Laptop', by: 'Alex’s PC' },
      { id: 'n3', at: AT - 20 * DAY, what: 'left', device: 'Tablet' },
      { id: 'n4', at: AT - 25 * DAY, what: 'left', device: 'Kitchen PC' },
    ];
    const { page, errors, button, item, open, see, text, fits, shoot } = await start({ phone, mine: inOne({ news }) });
    await open();
    await see('Office PC was added by Test Phone, by the agent Sarah');
    await shoot(`${at}-rows-news`);
    await button('Your account').click();
    await page.getByRole('group', { name: 'My devices' }).waitFor({ timeout: 5000 });
    const said = await text();
    for (const line of [/Alex’s PC\s+This device/, /Office PC\s+Connected now/, /Test Phone\s+Last seen/, /Tablet\s+Left on/, /Old Laptop was removed on this device/, /Home PC does not know yet/, /Kitchen PC left on/]) assert.match(said, line);
    assert.doesNotMatch(said, /Tablet left on/, 'its row says it already');
    assert.equal(said.includes(grouped(MINE)), false, 'the number stands in the first view alone');
    assert.equal(await button('Remove Alex’s PC').count(), 0, 'this device is not removed here');
    assert.equal(await page.getByRole('button', { name: /^Remove / }).count(), 4);
    await fits('the account view');
    await shoot(`${at}-devices`);
    await shoot(`${at}-devices-dark`, 'dark');
    await page.getByRole('button', { name: 'Add a device', exact: true }).click();
    await page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
    await focusIs(page, 'On the new device, scan this or type My ID.', 'what stands here is read out first');
    await button('Back').click();
    await page.getByRole('group', { name: 'My devices' }).waitFor({ timeout: 5000 });
    await button('Back').click();
    await button(/^Add( a company)?$/).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await both('what another own device loaded says nothing in the menu; it stands at the devices, and a question still asks', async (phone) => {
    const { page, errors, button, item, open, see, text } = await start({ phone, mine: inOne() });
    await page.evaluate((at) => {
      window.loads = [{ id: 'l1', holder: 'k-here', person: 'k-office', at, key: 'c1', company: 'Harbor Lab', name: 'Office PC', on: 'Alex’s PC', silent: [] }];
      window.looks = 0;
      const play = window.playMyId;
      window.playMyId = (method, params) => { if (method === 'myId.companies') window.looks += 1; return play(method, params); };
    }, AT);
    await open();
    await page.waitForFunction(() => window.looks > 1, undefined, { timeout: 5000 }); // the second look: the first is drawn by then
    assert.doesNotMatch(await text(), /loaded Harbor Lab/);
    assert.equal(await item(/^Remove/).count(), 0, 'removing belongs to the devices');
    await button('Your account').click();
    await see(/Office PC loaded Harbor Lab/);
    await button('Remove Office PC').waitFor({ timeout: 5000 });
    if (!phone) { // the phone's app sends no question to its page
      await button('Back').click();
      await page.evaluate(() => { window.waiting = [{ key: 'k-office', by: 'k-old', byName: 'Test Phone' }]; });
      await see('Test Phone says that Office PC was removed. Is Office PC yours?');
      assert.equal(await item('It is mine').count(), 1);
      assert.doesNotMatch(await text(), /loaded Harbor Lab/, 'beside a question neither');
    }
    assert.deepEqual(errors, []);
  });

  await both('Remove asks once, shows what that device let in, ticks nothing and counts', async (phone, at) => {
    const falls = [
      { key: 'k-phone', name: 'Test Phone', kind: 'phone', by: 'Office PC', seen: AT - 40 * DAY },
      { key: 'k-tablet', name: 'Tablet', kind: 'phone', by: 'Test Phone' },
    ];
    const { page, errors, button, open, see, text, fits, shoot, calls, answer } = await start({ phone, mine: inOne(), falls });
    await open();
    await button('Your account').click();
    await button('Remove Office PC').click();
    await see('Remove Office PC?');
    const boxes = page.getByRole('checkbox');
    await boxes.first().waitFor({ timeout: 5000 });
    assert.deepEqual(await boxes.evaluateAll((all) => all.map((one) => one.checked)), [false, false], 'nothing is ticked');
    await see(/First seen here/);
    await see(/Here before this device joined, let in by Test Phone/);
    await button('Remove 3 devices').waitFor({ timeout: 5000 });
    await fits('Remove');
    await shoot(`${at}-remove`);
    await shoot(`${at}-remove-dark`, 'dark');
    await page.getByRole('checkbox', { name: /Test Phone/ }).first().check();
    await button('Remove 2 devices').waitFor({ timeout: 5000 });
    assert.deepEqual(await calls('remove'), [], 'nothing went before the button');

    // The list became another one: it asks anew, and what was ticked before does not count.
    await answer('remove', { result: { no: 'changed' } });
    await page.evaluate(() => { window.falls = [...window.falls, { key: 'k-more', name: 'Spare PC', kind: 'pc', by: 'Office PC', seen: Date.now() }]; });
    await button('Remove 2 devices').click();
    await see('The list has changed. Please look again.');
    await button('Remove 4 devices').waitFor({ timeout: 5000 });
    assert.deepEqual(await boxes.evaluateAll((all) => all.map((one) => one.checked)), [false, false, false], 'again nothing is ticked');
    await shoot(`${at}-remove-changed`);
    await page.getByRole('checkbox', { name: /Tablet/ }).check();
    await page.evaluate(() => { const go = [...document.querySelectorAll('.popover button')].find((one) => one.textContent === 'Remove 3 devices'); go.click(); go.click(); });
    await page.getByRole('group', { name: 'My devices' }).waitFor({ timeout: 5000 });
    assert.deepEqual((await calls('remove')).map(({ params }) => params), [
      { key: 'k-office', asked: ['k-phone', 'k-tablet'], mine: ['k-phone'] },
      { key: 'k-office', asked: ['k-phone', 'k-tablet', 'k-more'], mine: ['k-tablet'] },
    ], 'a double press removes once');
    await button('Remove Office PC').waitFor({ state: 'detached', timeout: 5000 });

    // Nothing let in: just the question.
    await page.evaluate(() => { window.falls = []; });
    await button('Remove Home PC').click();
    await see('Remove Home PC?');
    await button('Remove').waitFor({ timeout: 5000 });
    await shoot(`${at}-remove-one`);
    await button('Back').click();
    assert.equal((await calls('remove')).length, 2, 'Back removes nothing');

    // Refused: the reason stands there in the words it came with, and the device stays.
    for (const reason of [
      'This device is not in your list any more.',
      'Another device is working this PC’s screen right now. Stop it, then press again.',
    ]) {
      await answer('remove', { error: reason });
      await button('Remove Home PC').click();
      await button('Remove').click();
      await see(reason);
      await fits('a refused removal');
      await shoot(`${at}-remove-refused`);
      await button('Back').click();
      await button('Remove Home PC').waitFor({ timeout: 5000 });
    }

    // This device may remove no more: nothing was removed, what helps, and nothing to press again.
    await page.evaluate(() => { window.falls = [{ key: 'k-tablet', name: 'Tablet', kind: 'phone', by: 'Home PC' }]; });
    await answer('remove', { result: { no: 'full' } });
    await button('Remove Home PC').click();
    const sent = (await calls('remove')).length;
    await button('Remove 2 devices').click();
    await see('Nothing was removed. Remove it on another of your devices, or start a new My ID.');
    assert.match(await text(), /Remove Home PC\?/);
    assert.doesNotMatch(await text(), /The list has changed/);
    assert.equal(await page.getByRole('button', { name: /^Remove/ }).count(), 0, 'nothing to press again');
    assert.equal(await boxes.count(), 0);
    await focusIs(page, /Nothing was removed/, 'the answer has the focus');
    await fits('no more removals here');
    await shoot(`${at}-remove-full`);
    await button('Back').click();
    await button('Remove Home PC').waitFor({ timeout: 5000 });
    assert.equal((await calls('remove')).length, sent + 1, 'one try, and none by itself');
    assert.deepEqual(errors, []);
  });

  await both('a copied device: the copy is said before anything its list says', async (phone, at) => {
    const { page, errors, button, open, see, text, put, fits, shoot, calls, waitCalls } = await start({ phone, mine: inOne({ is: 'copied' }) }); // the list still has it in
    await open();
    await see('This device is a copy of another one. It is not in your My ID yet.');
    await see('Is this your first device?');
    assert.doesNotMatch(await text(), new RegExp(grouped(MINE)), 'no number');
    assert.equal(await page.getByRole('button', { name: /QR code/ }).count(), 0, 'no code');
    await fits('a copied device');
    await shoot(`${at}-copied`);
    await button('Your account').click();
    await see('This device is a copy of another one. It is not in your My ID yet.');
    assert.doesNotMatch(await text(), /Office PC|Home PC|Test Phone|Tablet/, 'and none of the original’s devices; the open company’s own list stays as it is');
    assert.equal(await page.getByRole('button', { name: /^(Add a device|Use another My ID)$/ }).count(), 0);
    await button('Back').click();
    assert.deepEqual(await calls('first', 'connect', 'scan', 'remove'), [], 'nothing by itself');
    await button('Yes').click();
    await waitCalls('first', 1);
    assert.deepEqual((await calls('first')).map(({ params }) => params ?? {}), [{}], 'it gives up nothing: the My ID stays the original’s');

    // The first seconds after a start: in, this device alone, and the rest is on its way. No question, and nothing is called gone.
    await put({ ...inOne(), number: undefined, waits: 'soon', devices: inOne().devices.filter(({ here }) => here), news: [] });
    await see('My ID appears soon');
    assert.doesNotMatch(await text(), /first device|left|removed/);
    await put(inOne());
    await page.getByRole('button', { name: SMALL, exact: true }).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await both('"Is this your first device?"', async (phone, at) => {
    const { page, errors, button, open, see, fits, shoot, calls, waitCalls } = await start({ phone, mine: none('ask') });
    await open();
    await see('Is this your first device?');
    await see('Choose Yes on just one device. The devices linked with it follow by themselves; on any other, use My ID from its profile menu.');
    await fits('the question');
    await shoot(`${at}-first`);
    await shoot(`${at}-first-dark`, 'dark');
    await page.evaluate(() => { const yes = [...document.querySelectorAll('.popover button')].find((one) => one.textContent === 'Yes'); yes.click(); yes.click(); });
    await page.getByRole('button', { name: SMALL, exact: true }).waitFor({ timeout: 5000 });
    await waitCalls('get', 2);
    assert.deepEqual((await calls('first')).map(({ params }) => params ?? {}), [{}], 'once, and it gives up nothing');
    assert.equal(await button('Yes').count(), 0);
    assert.deepEqual(errors, []);
  });

  await both('a My ID that comes from another own device: which one, and the first question only behind it', async (phone, at) => {
    const { page, errors, button, open, see, fits, shoot, calls } = await start({ phone, mine: { ...none('ask'), from: { name: 'Tower' } } });
    await open();
    await see('Waiting for your My ID from Tower. Update Autark there and leave it on.');
    assert.equal(await button('Yes').count(), 0, 'nothing here offers a second My ID');
    await fits('where it comes from');
    await shoot(`${at}-comes`);
    await button('Don’t wait for Tower').click();
    await see('Is this your first device?');
    assert.deepEqual(await calls('first'), []);
    assert.deepEqual(errors, []);
  });

  await both('two own devices with two My IDs: said in one line, and only the person changes it', async (phone, at) => {
    const { page, errors, button, open, see, fits, shoot } = await start({ phone, mine: inOne({ twin: 'Tower' }) });
    await open();
    await see('Tower is yours too and has another My ID.');
    await fits('the other My ID');
    await shoot(`${at}-twin`);
    await button('Use one My ID for both').click();
    await see(`This device then leaves My ID ${grouped(MINE)}. Its companies stay.`);
    assert.equal(await page.evaluate(() => window.myIdCalls.some(({ method }) => method === 'myId.connect')), false);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: holding Enter while picking a profile cannot submit Join this profile', async () => {
    const { page, button, errors } = await start({ mine: none('ask') });
    const joined = () => page.evaluate(() => window.rpcCalls.filter(({ method }) => method === 'profiles.join').length);
    await page.evaluate(() => window.joinProfile());
    await page.getByRole('radio').focus();
    await page.keyboard.down('Enter');
    const submit = button('Join this profile');
    await submit.focus();
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    assert.equal(await joined(), 0);
    await submit.press('Enter');
    assert.equal(await joined(), 1);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: choose the existing My ID by profile and company, never by a missing label', async () => {
    const { page, errors, button, open, see, fits, calls } = await start({ mine: none('ask', { others: ['p1', 'p2'] }), code: false });
    const joined = () => page.evaluate(() => window.rpcCalls.filter(({ method }) => method === 'profiles.join').map(({ params }) => params));
    await open();
    await see('Check the profiles on this PC before choosing a My ID.');
    assert.equal(await button('No, I am somebody else').count(), 0);
    // That profile may never become readable: the number typed by hand stays open, and Back leads here again.
    await button('Enter an existing My ID').click();
    await page.getByRole('textbox', { name: 'Type My ID' }).waitFor();
    await button('Back').click();
    await see('Check the profiles on this PC before choosing a My ID.');
    assert.equal(await page.getByRole('button', { name: /^Yes/ }).count(), 0);
    await page.evaluate(() => {
      const row = window.fixture.companies[1];
      window.fixture.companies = [...window.fixture.companies, { ...row, id: 'c-south', folder: 'company-3', profile: { ...row.profile, id: 'p2' } }];
    });
    await button('Check again').click();
    await see('Two profiles look the same. Rename one in its company, then try again.');
    assert.equal(await button('Enter an existing My ID').count(), 0, 'here a rename leads on');
    assert.equal(await page.getByRole('button', { name: /^Yes/ }).count(), 0);
    assert.deepEqual(await joined(), []);
    await page.evaluate(() => {
      window.fixture.companies = window.fixture.companies.map((row) => row.id === 'c-south' ? { ...row, label: 'South Pier' } : row);
    });
    await button('Check again').click();
    await see('There are My IDs on this PC already. Is one of them yours?');
    await see('Yes, I am Alex Berger (Northlight Studio)');
    await fits('the same name in two profiles');
    const choose = button('Yes, I am Alex Berger (South Pier)');
    assert.equal(await choose.evaluate((node) => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true, bubbles: true }))), false);
    await choose.click();
    await see('Done. Your My ID appears here in a moment.');
    assert.deepEqual(await joined(), [{ profileId: 'p2' }]);
    assert.deepEqual(await calls('first', 'connect'), []);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: a profile and company without names are not a choice', async () => {
    const { page, errors, button, open, see } = await start({ mine: none('ask', { others: ['p1'] }) });
    await page.evaluate(() => {
      const row = window.fixture.companies[1];
      window.fixture.companies = [window.fixture.companies[0], { ...row, label: row.folder, profile: { ...row.profile, name: '' } }];
      window.app.companyList.items.value = window.fixture.companies;
    });
    await open();
    await see('Open the unnamed company and give it or its profile a name, then try again.');
    assert.equal(await page.getByRole('button', { name: /^Yes/ }).count(), 0);
    assert.equal(await button('No, I am somebody else').count(), 0);
    await page.evaluate(() => {
      window.fixture.companies = window.fixture.companies.map((row) => row.profile?.id === 'p1' ? { ...row, label: 'Northlight Studio' } : row);
    });
    await button('Check again').click();
    await see('Yes, it is mine (Northlight Studio)');
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: No applies only to the profile named in the question', async () => {
    const { page, errors, button, open, see, put, calls, waitCalls } = await start({ mine: none('ask', { others: ['p1'] }) });
    await open();
    await see('There is a My ID on this PC already. Is it yours?');
    await button('No, I am somebody else').click();
    await see('Is this your first device?');
    await page.evaluate(() => {
      const row = window.fixture.companies[1];
      window.fixture.companies = [...window.fixture.companies, { ...row, id: 'c-south', folder: 'company-3', label: 'South Pier', profile: { ...row.profile, id: 'p2' } }];
      window.app.companyList.items.value = window.fixture.companies;
    });
    await put({ others: ['p1', 'p2'] });
    await see('Yes, I am Alex Berger (South Pier)');
    assert.equal(await button('Yes').count(), 0);
    assert.equal(await button('Yes, I am Alex Berger (Northlight Studio)').count(), 0);
    assert.deepEqual(await calls('first'), []);
    await button('No, I am somebody else').click();
    await button('Yes').click();
    await waitCalls('first', 1);
    assert.deepEqual((await calls('first')).map(({ params }) => params), [{ apart: ['p1', 'p2'] }]);
    assert.equal(await page.evaluate(() => window.rpcCalls.filter(({ method }) => method === 'profiles.join').length), 0);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: after another window wins the first press, ask whose without a second press', async () => {
    const { page, errors, button, open, see, calls, answer, waitCalls } = await start({ mine: none('ask') });
    await open();
    await see('Is this your first device?');
    const before = (await calls('get')).length;
    await answer('first', { error: 'Another window is setting up My ID on this PC. Try again in a moment.' });
    await button('Yes').click();
    await waitCalls('get', before + 1);
    await see(/Another window is setting up/);
    await page.evaluate(() => { window.mine.others = ['p1']; }); // another profile sends this window no notification
    await see('There is a My ID on this PC already. Is it yours?');
    assert.equal((await calls('first')).length, 1);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: an unreadable profile offers a fresh check, not a second My ID', async () => {
    const { page, errors, button, open, see, fits, calls } = await start({ mine: none('ask', { incomplete: 'current', others: ['legacy'] }) });
    await open();
    await see('Autark can’t read this company’s profile.');
    assert.equal(await button('Enter an existing My ID').count(), 0);
    assert.equal(await button('Yes').count(), 0);
    await button('Try again').click();
    await see(/Still unavailable/);
    await page.evaluate(() => { window.mine.incomplete = 'other'; });
    await button('Try again').click();
    await see('Autark can’t check every company on this PC for an existing My ID.');
    await fits('an incomplete list');
    assert.equal(await button('Yes').count(), 0);
    await button('Enter an existing My ID').click();
    await see('Autark can’t count all your companies right now. Every device of that My ID can then open your companies on this device.');
    assert.doesNotMatch(await page.locator('.my-id-form').innerText(), /\d+ companies/);
    await page.getByRole('textbox', { name: 'Type My ID' }).waitFor();
    await button('Back').click();
    await see('Autark can’t check every company on this PC for an existing My ID.');
    await page.evaluate(() => { window.mine = { ...window.mine, incomplete: undefined, others: undefined }; });
    await button('Try again').click();
    await see('Is this your first device?');
    assert.deepEqual(await calls('first', 'connect', 'scan'), []);
    assert.deepEqual(errors, []);
  });

  await both('left, removed, finished, lost and a newer Autark say what is the case', async (phone, at) => {
    const { page, button, open, see, put, shoot } = await start({ phone, mine: none('left') });
    await open();
    const choices = async (count) => assert.equal(await button('No, connect it to my other device').count(), count);
    await see('This device left your My ID.');
    await choices(1);
    await put({ is: 'out', outBy: 'Test Phone' });
    await see('Test Phone removed this device from your My ID.');
    await choices(1);
    await shoot(`${at}-out`);
    await put({ is: 'finished' });
    await see('This My ID has reached its limit. Your companies stay.');
    await choices(1);
    await put({ is: 'lost' });
    await see(/This device can’t open its My ID any more/);
    await choices(1);
    await shoot(`${at}-lost`);
    await put({ is: 'newer' });
    await see('Update Autark on this device to see your My ID.');
    await choices(0);
    assert.equal(await page.getByRole('group', { name: 'My ID' }).getByRole('button').count(), 0, 'nothing to press');
  });

  await both('sealed: try again, and "Set up again" only by the person’s own press', async (phone, at) => {
    const { page, errors, button, open, see, put, fits, shoot, calls, waitCalls } = await start({ phone, mine: none('sealed') });
    await open();
    await see('This device can’t open your My ID right now.');
    assert.equal(await button('Yes').count(), 0, 'not a fresh start');
    assert.equal(await page.getByRole('button', { name: /QR code/ }).count(), 0);
    await fits('sealed');
    await shoot(`${at}-sealed`);
    await shoot(`${at}-sealed-dark`, 'dark');
    const asked = (await calls('get')).length;
    await button('Try again').click();
    await waitCalls('get', asked + 1);
    await see('It still does not open.');
    await put({}); // an update arrives, the keychain is still locked
    await page.keyboard.press('Escape');
    await open();
    await see('This device can’t open your My ID right now.');
    await page.keyboard.press('Enter'); // whatever has the focus as the menu opens
    if (!(await button('Set up again').count())) { await page.keyboard.press('Escape'); await open(); }
    await see('This device can’t open your My ID right now.');
    assert.equal(await button('Yes').count(), 0, 'the choices are not there by themselves');
    assert.deepEqual(await calls('first', 'connect', 'scan'), [], 'and nothing was made or joined');
    await button('Set up again').click();
    await see('Your other devices keep listing this device until you remove it there.');
    await see('Is this your first device?');
    assert.deepEqual(await calls('first', 'connect', 'scan'), [], 'one more press, by the person');
    await shoot(`${at}-set-up-again`);
    await button('Yes').click();
    await waitCalls('first', 1);
    assert.deepEqual((await calls('first')).map(({ params }) => params), [{ instead: true }]);
    await button(SMALL).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await both('this device joins: the companies are named before the number, then the two digits', async (phone, at) => {
    const { page, errors, button, item, open, see, text, put, fits, shoot, calls, answer } = await start({ phone, mine: none('ask', { companies: 5 }) });
    await open();
    await button('No, connect it to my other device').click();
    await see('Every device of that My ID can then open the 5 companies on this device.');
    const field = page.getByRole('textbox', { name: 'Type My ID' });
    await hasFocus(field, 'the field has the focus');
    assert.equal(await field.inputValue(), '', 'and the sentence stands there before anything is typed');
    assert.equal(await button('Scan').count(), phone ? 1 : 0, 'only a phone scans');
    assert.equal(await button('Connect').count(), phone ? 0 : 1, 'one button beside the field');
    await shoot(`${at}-type`);
    await shoot(`${at}-type-dark`, 'dark');
    const wrong = OTHER.slice(0, 8) + (Number(OTHER[8]) + 1) % 10;
    await field.fill(wrong);
    await see('A digit is off – check the number');
    assert.equal(await button('Scan').count(), 0, 'whoever types, connects');
    assert.equal(await button('Connect').isDisabled(), true);
    await page.keyboard.press('Enter');
    assert.deepEqual(await calls('connect'), [], 'a typo goes nowhere');
    await field.fill(COMPANY);
    await see('This is a Company ID, or your other device needs an update.');
    assert.equal(await button('Connect').isDisabled(), true);
    await field.fill('');
    await page.keyboard.type(phone ? inScript(OTHER, '٠') : OTHER); // the number pad of a phone set to Arabic
    assert.equal(await field.inputValue(), grouped(OTHER));
    await page.keyboard.press('Enter');
    await page.getByRole('img', { name: 'Your two numbers: 4 8' }).waitFor({ timeout: 5000 });
    assert.deepEqual((await calls('connect')).map(({ params }) => params), [{ number: OTHER }]);
    await see('Type them on your other device yourself. Don’t give them to other people.');
    await focusIs(page, 'Your two numbers: 4 8', 'the digits are read out, and nothing is lit up');
    assert.doesNotMatch(await text(), /Nothing arrives/);
    await fits('the digits');
    await shoot(`${at}-digits`);
    await shoot(`${at}-digits-dark`, 'dark');
    await page.evaluate(() => { window.app.digitsSince.value = Date.now() - 18_500; });
    await page.waitForTimeout(300);
    assert.doesNotMatch(await text(), /Nothing arrives/, 'not before 20 seconds');
    await see('Nothing arrives? Open the QR code on your other device.');
    await shoot(`${at}-digits-late`);

    // Closing the menu keeps the request; opening it shows it again.
    await page.keyboard.press('Escape'); // Back out of the view ends it …
    await page.waitForFunction(() => window.myIdCalls.some(({ method }) => method === 'myId.cancel'), undefined, { timeout: 5000 });
    await put({ joining: { digits: '48', until: Date.now() + 300_000 } });
    await page.getByRole('img', { name: 'Your two numbers: 4 8' }).waitFor({ timeout: 5000 });
    await page.mouse.click(5, phone ? 5 : viewportOf(page).height - 5); // … a press beside the menu does not (a phone's stands at the bottom)
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    assert.equal((await calls('cancel')).length, 1);
    await open();
    await page.getByRole('img', { name: 'Your two numbers: 4 8' }).waitFor({ timeout: 5000 });

    // It stands still: why, and what helps.
    for (const [stop, line, next] of [
      ['no-match', /That did not match\. If you had not typed yet, somebody else answered\./, 'New numbers'],
      ['late', 'Nobody typed the numbers in time, or the connection broke off.', 'New numbers'],
      ['declined', 'Your other device declined.', 'New numbers'],
      ['nobody', 'No device answers under this number. Open Autark on your other device.', 'Try again'],
      ['offline', /^Connect to the internet first/, 'Try again'],
      ['full', /^Other devices are asking right now/, 'Try again'],
      ['old-app', 'Update Autark on both devices, then try again. Keep your existing companies and pairings.', 'Try again'],
    ]) {
      await put({ joining: { stop } });
      await see(line);
      await button(next).waitFor({ timeout: 5000 });
      if (!phone) assert.doesNotMatch(await text(), /scan/i, `${stop}: a PC is never told to scan`);
      if (stop === 'no-match' || stop === 'full') await shoot(`${at}-stop-${stop}`);
    }
    // Time ran out after this device had left its old My ID: it says that it is in none now.
    await put({ is: 'left', joining: { stop: 'late' } });
    await see('Joining did not finish. This device left its old My ID and has no My ID now. Tap New numbers to try again.');
    await button('New numbers').waitFor({ timeout: 5000 });
    assert.doesNotMatch(await text(), /Nobody typed/);
    await fits('the stop after leaving');
    await shoot(`${at}-stop-left`);
    // The other ends after leaving say it too: the one with a button, and the ones above the empty field.
    await put({ is: 'left', joining: { stop: 'nobody' } });
    await see('No device answers under this number. This device left its old My ID and has no My ID now. Open Autark on your other device.');
    await button('Try again').waitFor({ timeout: 5000 });
    await fits('nobody answers after leaving');
    for (const [stop, line] of [
      ['removed', 'The device that answered has removed this one. This device left its old My ID and has no My ID now. Try with another of your devices.'],
      ['finished', 'That My ID has reached its limit. This device left its old My ID and has no My ID now. Take another one.'],
    ]) {
      await put({ is: 'left', joining: { stop } });
      await see(line);
      await field.waitFor({ timeout: 5000 });
      await fits(`${stop} after leaving`);
    }
    await put({ is: 'ask', joining: { stop: 'busy', again: Date.now() + 120_000 } });
    await see(/^Could not connect\. Try again at /);
    assert.equal(await button('Try again').isDisabled(), true, 'not before its time');
    await put({ joining: { stop: 'rest', again: Date.now() + 3_600_000 } });
    await field.waitFor({ timeout: 5000 });
    if (!phone) assert.doesNotMatch(await text(), /scan/i);
    await shoot(`${at}-stop-rest`);
    await put({ joining: { stop: 'two-ids' } });
    await see(phone ? 'Two different My IDs answer to this number. Scan the QR code on your other device.' : /^Two different My IDs answer to this number\. On your other device choose .Use another My ID., then type the new number here\.$/);
    await field.waitFor({ timeout: 5000 });
    assert.equal(await page.getByRole('img', { name: /^Your two numbers/ }).count(), 0, 'no digits to type');
    if (!phone) assert.doesNotMatch(await text(), /scan/i);
    await put({ joining: { stop: 'declined' } });
    await answer('again', { error: 'No connection' }, undefined);
    await button('New numbers').click();
    await see('No connection');
    await button('New numbers').click();
    await page.getByRole('img', { name: 'Your two numbers: 6 1' }).waitFor({ timeout: 5000 });

    // Proved, then in: the menu shows the devices.
    await put({ joining: { proved: true } });
    await see('Your other device said yes. Connecting…');
    await put({ ...inOne(), joining: undefined });
    await page.getByRole('group', { name: 'My devices' }).waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await button(/^Add( a company)?$/).waitFor({ timeout: 5000 });
    assert.equal((await calls('cancel')).length, 1, 'nothing was ended on the way');
    assert.deepEqual(errors, []);
  });

  await both('Back while "Connect" is still on its way ends the request, and no digits come after it', async (phone) => {
    const { page, errors, button, open, see, calls, waitCalls, answer, settled } = await start({ phone, mine: none('ask') });
    const field = page.getByRole('textbox', { name: 'Type My ID' });
    await open();
    await button('No, connect it to my other device').click();
    await field.waitFor({ timeout: 5000 });
    await button('Back').click();
    await see('Is this your first device?');
    assert.deepEqual(await calls('cancel'), [], 'nothing was asked, so nothing is ended');

    await button('No, connect it to my other device').click();
    await field.fill(OTHER);
    // The PC service orders the cancellation after Connect: only the answer is late. A phone may still start it.
    if (!phone) await answer('connect', { result: none('ask', { joining: { digits: MINE.slice(0, 2) } }) });
    await page.evaluate(() => { window.holds['myId.connect'] = new Promise((done) => { window.release = done; }); });
    await page.keyboard.press('Enter');
    await waitCalls('connect', 1);
    await button('Back').click();
    await waitCalls('cancel', 1);
    await see('Is this your first device?');
    const before = (await calls('get')).length;
    await page.evaluate(() => { window.holds = {}; window.release(); }); // the other device was reached after all
    if (phone) await waitCalls('cancel', 2);
    await waitCalls('get', before + 1);
    await settled();
    assert.equal(await page.evaluate(() => window.mine.joining), undefined, 'the request is over on this device');
    assert.equal(await page.getByRole('img', { name: /^Your two numbers/ }).count(), 0, 'and its digits open no view');
    await see('Is this your first device?');
    assert.equal((await calls('cancel')).length, phone ? 2 : 1);

    // The next try is a request like any other.
    await button('No, connect it to my other device').click();
    await field.fill(OTHER);
    await page.keyboard.press('Enter');
    await page.getByRole('img', { name: 'Your two numbers: 4 8' }).waitFor({ timeout: 5000 });
    assert.equal((await calls('cancel')).length, phone ? 2 : 1);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: a refused Back is visible and a late answer cannot cancel the current request', async () => {
    const { page, errors, button, open, see, calls, waitCalls, answer } = await start({ mine: none('ask') });
    await open();
    await button('No, connect it to my other device').click();
    await page.getByRole('textbox', { name: 'Type My ID' }).fill(OTHER);
    await answer('connect', { result: none('ask', { joining: { digits: MINE.slice(0, 2) } }) });
    await answer('cancel', { error: 'Could not stop the request.', state: { joining: { stop: 'declined' } } });
    await page.evaluate(() => { window.holds['myId.connect'] = new Promise((done) => { window.release = done; }); });
    await button('Connect').click();
    await waitCalls('connect', 1);
    const reads = (await calls('get')).length;
    await button('Back').click();
    await waitCalls('get', reads + 1);
    await page.waitForFunction(() => window.app.toasts.value.some((one) => one.title.includes('may still be open') && one.body === 'Could not stop the request.'), undefined, { timeout: 5000 });
    await see('Is this your first device?');
    await button('Your account').click();
    const before = (await calls('get')).length;
    await page.evaluate(() => window.release());
    await waitCalls('get', before + 1);
    await page.getByRole('dialog', { name: 'Your account' }).waitFor({ timeout: 5000 });
    await page.mouse.click(5, viewportOf(page).height - 5);
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    await open();
    await see('Your other device declined.');
    assert.equal((await calls('cancel')).length, 1);
    assert.equal((await calls('connect', 'again')).length, 1);
    assert.deepEqual(errors, []);
  });

  await both('"Use another My ID" says what it gives up and joins in its place', async (phone, at) => {
    const { page, errors, button, open, see, shoot, calls, waitCalls } = await start({ phone, mine: inOne({ companies: 1 }) });
    await open();
    await button('Your account').click();
    await page.getByRole('button', { name: 'Use another My ID', exact: true }).click();
    await see(`This device then leaves My ID ${grouped(MINE)}. Its companies stay.`);
    await shoot(`${at}-other`);
    assert.deepEqual(await calls('first', 'connect'), []);
    await button('No, connect it to my other device').click();
    await see('Every device of that My ID can then open the company on this device.');
    await hasFocus(page.getByRole('textbox', { name: 'Type My ID' }), 'the field has the focus');
    await page.keyboard.insertText(` ${grouped(OTHER)}\n`); // pasted, with what a copy brings along
    await button('Connect').click();
    await waitCalls('connect', 1);
    assert.deepEqual((await calls('connect')).map(({ params }) => params), [{ number: OTHER, instead: true }]);
    assert.deepEqual(errors, []);
  });

  await both('a new device asks: two digits, and nothing it sent', async (phone, at) => {
    const { page, errors, button, item, open, popover, see, text, put, fits, shoot, calls, waitCalls, answer } = await start({ phone, mine: inOne({ asking: asks() }) });
    await open();
    const view = page.getByRole('dialog', { name: 'A new device of yours' });
    await view.waitFor({ timeout: 5000 });
    const clean = async () => assert.doesNotMatch(await page.evaluate(() => document.querySelector('.popover').outerHTML), /code 48/, 'nothing the request carried is there, not even hidden');
    await see('Enter its two numbers.');
    await see('Only if you are adding a device right now. Not yours? Tap Decline.');
    await clean();
    const field = page.getByRole('textbox', { name: 'The two numbers' });
    await hasFocus(field, 'typing works at once');
    assert.deepEqual(await popover.getByRole('button').evaluateAll((all) => all.map((one) => one.textContent)), ['Decline'], 'one button');
    assert.equal(await page.getByRole('button', { name: /QR code|Your account|^Add( a company)?$/ }).count(), 0);
    await fits('the request');
    await shoot(`${at}-asks`);
    await shoot(`${at}-asks-dark`, 'dark');

    // Wrong: said, and empty again. The digits go by themselves, once.
    await page.keyboard.type('1');
    assert.deepEqual(await calls('enter'), []);
    await shoot(`${at}-asks-one-digit`);
    await page.keyboard.type('7');
    await see('That did not match. Tap New numbers on the new device.');
    await page.waitForFunction(() => document.querySelector('.my-id-digits input').value === '', undefined, { timeout: 5000 });
    assert.deepEqual((await calls('enter')).map(({ params }) => params), [{ group: 'typed', digits: '17' }]);
    await hasFocus(field, 'the next pair can be typed at once');
    await shoot(`${at}-asks-wrong`);
    await clean();
    await answer('enter', { result: { no: 'scan' } });
    await page.keyboard.type(inScript('18', '۰')); // Persian digits
    await waitCalls('enter', 2);
    assert.deepEqual((await calls('enter')).at(-1).params, { group: 'typed', digits: '18' });
    await see('That did not work. Tap New numbers on the new device. If it fails again, wait 5 minutes.'); // a new PC has no camera of ours
    assert.doesNotMatch(await text(), /scan/i);

    // More than one, and a phone among them.
    await put({ asking: asks({ count: 2, kind: 'both', until: AT + 310_000 }) });
    await page.getByRole('dialog', { name: '2 new devices want to join' }).waitFor({ timeout: 5000 });
    await see('Enter the two numbers of your new device.');
    await clean();
    await shoot(`${at}-asks-two`);
    await put({ asking: asks({ count: 21, kind: 'phone', full: true, until: AT + 320_000 }) });
    await see('Too many devices are asking. Open the QR code here and scan it with the new device.');
    await shoot(`${at}-asks-full`);
    await put({ asking: asks({ kind: 'phone', until: AT + 330_000 }) });
    await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });

    // Escape leaves it open; it stays as a line. Pasted digits go too, and a second press while they are on their way does nothing.
    await page.keyboard.press('Escape');
    await item(/A new device of yours/).waitFor({ timeout: 5000 });
    assert.deepEqual(await calls('decline'), []);
    await clean();
    await shoot(`${at}-asks-line`);
    await item(/A new device of yours/).click();
    await page.evaluate(() => { window.holds['myId.enter'] = new Promise((done) => { window.release = done; }); });
    const before = (await calls('enter')).length;
    await hasFocus(field, 'and without a click into it');
    await page.keyboard.insertText(' 4 8\n');
    await waitCalls('enter', before + 1);
    await see('Checking…');
    await page.keyboard.type('48');
    assert.equal(await button('Decline').isDisabled(), true);
    await page.evaluate(() => window.release());
    await see('New Laptop was added.');
    assert.equal((await calls('enter')).length, before + 1, 'sent once');
    await shoot(`${at}-added`);
    await button('Back').click();

    // Decline, pressed twice.
    await put({ asking: asks({ until: AT + 340_000 }) });
    await item(/A new device of yours/).click();
    await page.evaluate(() => { const no = [...document.querySelectorAll('.popover button')].find((one) => one.textContent === 'Decline'); no.click(); no.click(); });
    await button(/^Add( a company)?$/).waitFor({ timeout: 5000 });
    assert.equal((await calls('decline')).length, 1);
    assert.equal(await item(/device of yours/).count(), 0, 'gone');
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: four numbers on the new device, and an older version gets the first two', async () => {
    const at = 'pc';
    const { page, errors, button, open, see, text, put, fits, shoot, answer } = await start({ mine: none('ask') });
    await open();
    await button('No, connect it to my other device').click();
    await answer('connect', { result: none('ask', { joining: { digits: '4071', until: AT + 300_000 } }), state: { joining: { digits: '4071', until: AT + 300_000 } } });
    await page.getByRole('textbox', { name: 'Type My ID' }).fill(OTHER);
    await page.keyboard.press('Enter');
    await page.getByRole('img', { name: 'Your four numbers: 4 0 7 1' }).waitFor({ timeout: 5000 });
    await see('Older version? Type the first two.');
    await see('Type them on your other device yourself. Don’t give them to other people.');
    await fits('four digits');
    await shoot(`${at}-four`);
    await shoot(`${at}-four-dark`, 'dark');
    await put({ joining: { digits: '4071', until: AT + 300_000, older: true } });
    await see('Your other device has an older version. Type the first two.');
    assert.doesNotMatch(await text(), /Older version\?/, 'no question any more');
    await shoot(`${at}-four-older`);
    await put({ ...inOne(), joining: undefined });
    await page.getByRole('group', { name: 'My devices' }).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: a new device asks with four numbers: three tries, then the code and its link', async () => {
    const at = 'pc';
    const four = (more = {}) => asks({ digits: 4, ...more });
    const { page, errors, button, open, see, fits, shoot, calls, waitCalls, answer, put } = await start({ mine: inOne({ asking: four() }) });
    await open();
    await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
    await see('Enter its four numbers.');
    const field = page.getByRole('textbox', { name: 'The four numbers' });
    await hasFocus(field, 'typing works at once');
    await fits('four boxes');
    await shoot(`${at}-asks-four`);
    await shoot(`${at}-asks-four-dark`, 'dark');
    await answer('enter', { result: { no: 'no-match', left: 2 } }, { result: { no: 'no-match', left: 1 } }, { result: { no: 'scan' }, state: { asking: undefined } });
    await page.keyboard.type('407');
    assert.deepEqual(await calls('enter'), [], 'not before the fourth');
    await page.keyboard.type('2');
    await see('That did not match. Look at the numbers on the new device again. 2 tries left.');
    assert.deepEqual((await calls('enter')).map(({ params }) => params), [{ group: 'typed', digits: '4072' }]);
    await fits('a wrong entry');
    await shoot(`${at}-asks-four-wrong`);
    await hasFocus(field, 'the next try can be typed at once');
    await page.keyboard.type('4073');
    await waitCalls('enter', 2);
    await see('That did not match. Look at the numbers on the new device again. One try left.');
    await hasFocus(field, 'and the last');
    await page.keyboard.type('4074');
    await see('That did not match. Open the QR code here, copy its link and paste it on the new PC.');
    await fits('the third wrong entry');
    assert.equal(await field.count(), 0, 'the request is over, so there is nothing left to type');
    await shoot(`${at}-asks-four-third`);
    await button('Open the QR code').click();
    await page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });

    await put({ asking: four({ entry: { group: 'typed-2' }, until: AT + 360_000 }) });
    await hasFocus(field, 'a new request opens over the code');
    await answer('enter', { result: { ok: true, device: 'New Laptop' }, state: { asking: undefined } });
    await page.keyboard.insertText('4 0 7 1\n');
    await see('New Laptop was added.');
    assert.deepEqual((await calls('enter')).at(-1).params, { group: 'typed-2', digits: '4071' });
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: who comes in with the code on the screen is named under it, and the code stays for the next one', async () => {
    const { page, errors, button, open, see, put, fits, shoot, popover } = await start({ mine: inOne() });
    await open();
    await button(SMALL).click();
    const code = page.getByRole('img', { name: 'QR code of My ID' });
    await code.waitFor({ timeout: 5000 });
    assert.equal(await popover.getByText(/was added/).count(), 0, 'the devices that were in before are no news');
    await put({ devices: [...inOne().devices, { key: 'k-new', kind: 'pc' }] });
    await see('PC was added.');
    await put({ devices: [...inOne().devices, { key: 'k-new', name: 'New Laptop', kind: 'pc', link: 'connecting' }] });
    await see('New Laptop was added.');
    await see('Connecting…');
    await put({ devices: [...inOne().devices, { key: 'k-new', name: 'New Laptop', kind: 'pc', online: true }] });
    await see('It is connected.');
    assert.equal(await code.count(), 1);
    await fits('a device came in with the code');
    await shoot('pc-code-added');
    await button('Back').click();
    await button(SMALL).click();
    await code.waitFor({ timeout: 5000 });
    assert.equal(await popover.getByText(/was added/).count(), 0, 'said once');
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: the code\'s link is copied as text, and pasted on the new PC', async () => {
    const { page, errors, button, open, see, calls, answer, fits, shoot } = await start({ mine: inOne() });
    const copy = page.locator('.my-id-copy-link');
    await open();
    assert.equal(await copy.count(), 0, 'only with the large code');
    await button(SMALL).click();
    await copy.waitFor({ timeout: 5000 });
    assert.deepEqual(await calls('link'), [], 'a link is made by the press');
    await shoot('pc-link');
    await answer('link', { result: null }, { result: { url: LINK } });
    await copy.click();
    await see('The link is not here yet. Try again.');
    await copy.click();
    await see('Copied. Paste it on the new device, then say yes here.');
    await fits('the copied link');
    await shoot('pc-link-copied');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), LINK);
    assert.deepEqual(errors, []);

    const newPc = await start({ mine: none('ask') });
    await newPc.open();
    await newPc.button('No, connect it to my other device').click();
    const field = newPc.page.getByRole('textbox', { name: 'Type My ID' });
    await hasFocus(field, 'the field has the focus');
    await newPc.answer('connect', { result: none('ask', { joining: { scanned: true } }), state: { joining: { scanned: true } } });
    await newPc.page.keyboard.insertText(` ${LINK}\n`);
    await newPc.fits('the pasted link');
    await newPc.shoot('pc-link-pasted');
    await newPc.button('Connect').click();
    await newPc.see('Waiting for your other device. If it asks, say yes there.');
    assert.deepEqual((await newPc.calls('connect')).map(({ params }) => params), [{ url: LINK }]);
    assert.equal(await newPc.page.locator('.my-id-digits').count(), 0, 'no digits: the yes is on the other PC');
    assert.deepEqual(newPc.errors, []);
  });

  await t.test('the PC: who comes with the copied link gets one yes or no', async () => {
    const tapped = (id, more = {}) => ({ asking: { count: 1, kind: 'pc', until: AT + 300_000, digits: 4, tap: { id, name: STRANGER }, ...more } });
    const { page, errors, button, popover, open, see, calls, answer, put, fits, shoot } = await start({ mine: inOne() });
    await open();
    await button(SMALL).click();
    await page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
    await put(tapped('one'));
    await see('Add this PC as your own?');
    await see('It came with the link you copied here. Say yes only if you opened that link on your own device.');
    assert.equal(await page.locator('.my-id-digits').count(), 0, 'nothing to type');
    assert.doesNotMatch(await popover.evaluate((el) => el.outerHTML), /code 48/, 'nor the name it sent');
    await fits('the one tap');
    await shoot('pc-own');
    await shoot('pc-own-dark', 'dark');
    await page.keyboard.press('Enter');
    assert.deepEqual(await calls('own'), [], 'Enter alone is no yes');
    await answer('own', { result: { no: 'none' }, state: { asking: undefined } });
    await button('No').click();
    await page.locator('.my-id-own').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual((await calls('own')).map(({ params }) => params), [{ id: 'one', yes: false }]);

    await put(tapped('two', { until: AT + 310_000 }));
    await answer('own', { result: { no: 'none' }, state: { asking: undefined } });
    await button('Yes').click();
    await see('That device is not waiting any more. Copy the link again.');
    await shoot('pc-own-gone');
    await page.keyboard.press('Escape');

    await put(tapped('three', { kind: 'phone', until: AT + 320_000 }));
    await see('Add this phone as your own?');
    await answer('own', { result: { ok: true, device: 'New Phone' }, state: { asking: undefined } });
    await button('Yes').click();
    await see('New Phone was added.');
    assert.deepEqual((await calls('own')).at(-1).params, { id: 'three', yes: true });
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: an entry needs its group and a fresh press, not key repeat', async () => {
    const { page, open, answer, put, calls, see, errors } = await start({ mine: inOne({ asking: asks({ entry: undefined }) }) });
    const field = page.getByRole('textbox', { name: 'The two numbers' });
    await open();
    await see(/This request can’t be answered here/);
    assert.equal(await field.count(), 0);
    await put({ asking: asks() });
    await hasFocus(field, 'the current group accepts input');
    const key = MINE[0];
    await answer('enter', { error: 'You closed the confirmation.' }, { result: { no: 'no-match' } });
    await page.keyboard.down(key);
    await page.keyboard.down(key);
    await page.keyboard.up(key);
    assert.equal(await field.inputValue(), key);
    assert.equal((await calls('enter')).length, 0);
    await page.keyboard.press(key);
    await see('You closed the confirmation.');
    assert.equal(await field.inputValue(), '');
    await put({});
    await page.keyboard.press('Escape');
    await page.getByRole('menuitem', { name: /device of yours/ }).click();
    await hasFocus(field, 'the closed confirmation is not repeated');
    assert.equal((await calls('enter')).length, 1);
    await page.keyboard.insertText(key.repeat(2));
    await see('That did not match. Tap New numbers on the new device.');
    assert.equal((await calls('enter')).length, 2);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: a lost or replaced port discards the field, old reads and pending answers', async () => {
    const { page, open, item, put, answer, settled, calls, waitCalls, see, errors } = await start({ mine: inOne({ asking: asks() }) });
    const field = page.getByRole('textbox', { name: 'The two numbers' });
    const row = item(/A new device of yours/);
    await open();
    await field.fill(MINE[0]);
    const before = (await calls('get')).length;
    await page.evaluate(() => { window.holds['myId.get'] = new Promise((done) => { window.oldRead = done; }); });
    await put({});
    await waitCalls('get', before + 1);
    await page.evaluate(() => { window.testPort.value = null; });
    await field.waitFor({ state: 'detached', timeout: 5000 });
    await page.evaluate(() => {
      window.holds['myId.get'] = new Promise((done) => { window.freshRead = done; });
      window.testPort.value = Symbol();
    });
    await waitCalls('get', before + 2);
    assert.equal(await row.count(), 0, 'not enabled by a new port alone');
    await page.evaluate(() => { window.holds = {}; window.freshRead(); });
    await row.click();
    assert.equal(await field.inputValue(), '');
    await answer('get', { result: none('ask') });
    await page.evaluate(() => window.oldRead());
    await settled();
    await see('Enter its two numbers.');
    assert.equal((await calls('enter')).length, 0);

    await answer('enter', { result: { ok: true, device: 'Old PC' } });
    await page.evaluate(() => { window.holds['myId.enter'] = new Promise((done) => { window.release = done; }); });
    await field.fill(MINE.slice(0, 2));
    await see('Checking…');
    await page.evaluate(() => { window.testPort.value = Symbol(); }); // open to open, same group
    await row.click();
    await field.fill(MINE[0]);
    await page.evaluate(() => window.release());
    await settled();
    assert.equal(await field.inputValue(), MINE[0]);
    assert.equal((await calls('enter', 'cancel', 'decline')).length, 1);
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: a code on show goes at once with the connection, small and large, and only a fresh one comes back', async () => {
    const { page, open, button, popover, calls, waitCalls, settled, errors } = await start({ mine: inOne() });
    const small = button(SMALL);
    const large = page.getByRole('img', { name: 'QR code of My ID' });
    const gone = async (what) => {
      await popover.locator('.my-id-small-code img, .my-id-code img').waitFor({ state: 'detached', timeout: 5000 });
      assert.equal(await popover.getByText(grouped(MINE)).count(), 0, `${what}: no number either`);
    };
    await open();
    for (const [what, code] of [['small', small.locator('img')], ['large', large]]) {
      if (what === 'large') await small.click();
      await code.waitFor({ timeout: 5000 });
      const [read, drawn] = [(await calls('get')).length, (await calls('qr')).length];
      await page.evaluate(() => { window.testPort.value = null; });
      await gone(what);
      await page.evaluate(() => {
        window.holds['myId.get'] = new Promise((done) => { window.freshRead = done; });
        window.testPort.value = Symbol();
      });
      await waitCalls('get', read + 1);
      await settled();
      await gone(`${what}, before the new connection has answered`);
      assert.equal((await calls('qr')).length, drawn, 'and none is asked for');
      await page.evaluate(() => { window.holds = {}; window.freshRead(); });
      await waitCalls('qr', drawn + 1);
      await popover.locator('.my-id-small-code img, .my-id-code img').waitFor({ timeout: 5000 });
      if (what === 'large' && await button('Back').count()) await button('Back').click();
    }
    assert.deepEqual(errors, []);
  });

  await both('the code is asked for only while it stands on the screen; every other view and a hidden window end it', async (phone) => {
    const { page, errors, button, item, open, put, calls, waitCalls, settled } = await start({ phone, mine: inOne() });
    const small = button(SMALL).locator('img');
    const large = page.getByRole('img', { name: 'QR code of My ID' });
    const show = button('Open the QR code');
    const counts = async () => [(await calls('qr')).length, (await calls('qrClosed')).length];
    let [asked, ended] = [1, 0];
    let more = 0; // news each time: the list grows with every call
    const oneMore = () => ({ devices: [...devices(), ...Array.from({ length: ++more }, (_, i) => ({ key: `k-more-${i}`, name: 'One more', kind: 'pc', lastSeen: AT }))] });
    const none = async (what) => { // the code has ended, and news that would bring a fresh one asks for nothing
      await waitCalls('qrClosed', ++ended);
      const read = (await calls('get')).length;
      await put(oneMore());
      await waitCalls('get', read + 1);
      await settled();
      assert.deepEqual(await counts(), [asked, ended], what);
    };
    const fresh = async (size, code) => {
      await waitCalls('qr', ++asked);
      await code.waitFor({ timeout: 5000 });
      assert.deepEqual((await calls('qr')).at(-1).params, { size });
      assert.deepEqual(await counts(), [asked, ended], `one fresh code (${size})`);
    };
    await open();
    await small.waitFor({ timeout: 5000 });

    await button('Your account').click();
    await page.getByRole('dialog', { name: 'Your account' }).waitFor({ timeout: 5000 });
    await none('the account');
    await button('Add a device').click();
    await fresh('large', large);

    // From the large code to a request, and by its button back to the code.
    await put({ asking: asks({ count: 21, kind: 'phone', full: true }) });
    await item(/21 new phones want to join/).click();
    await show.waitFor({ timeout: 5000 });
    await none('a request');
    await show.click();
    await fresh('large', large);

    const hide = (hidden) => page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await hide(true);
    await none('a hidden window');
    assert.equal(await large.count(), 0);
    await hide(false);
    await fresh('large', large);

    // News in the same moment as the press, before the next paint: the code that just left is not renewed.
    const read = (await calls('get')).length;
    await page.evaluate((patch) => {
      document.querySelector('.popover button[aria-label="Your account"]').click();
      window.put(patch);
    }, oneMore());
    await waitCalls('get', read + 1);
    await waitCalls('qrClosed', ++ended);
    await settled();
    assert.deepEqual(await counts(), [asked, ended], 'news right after the press');
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: + › Connect speaks of a company’s code only, and sends a typed My ID to the profile menu', async () => {
    for (const on of [true, false]) {
      const { page, errors, button } = await start({ mine: inOne(), on });
      await page.evaluate(() => window.connectCompany());
      const field = page.getByPlaceholder('482 913 076');
      await field.waitFor({ timeout: 5000 });
      const said = await page.locator('.first-run-field', { has: field }).innerText();
      if (on) {
        assert.match(said, /^Company ID\s+On a device of that company: Company ID under Team, \+\./);
        assert.doesNotMatch(said, /My ID/);
      } else assert.match(said, /^Company ID or My ID\s/);
      await field.fill(MINE);
      await page.getByText(on ? 'This is a My ID, not the code of a company. Use it under My ID in the profile menu.' : 'A digit is off – check the code', { exact: true }).waitFor({ timeout: 5000 });
      assert.equal(await button('Connect').isDisabled(), true);
      await field.fill(COMPANY);
      await page.locator('.first-run-field .remote-error').waitFor({ state: 'detached', timeout: 5000 });
      assert.deepEqual(errors, []);
    }
  });

  await t.test('Android: My ID is typed and scanned on the native keys, and only a press of the pad on show counts', async () => {
    const last = (page, wanted) => page.waitForFunction((want) => {
      const pad = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
      return pad && Object.entries(want).every(([key, value]) => (pad[key] ?? null) === value) ? pad : false;
    }, wanted, { timeout: 5000 }).then((found) => found.jsonValue());
    const press = (page, id, call, value) => page.evaluate((said) => window.toPage({ t: 'myId.pressed', ...said }), { id, call, value });

    const first = await start({ phone: true, pad: true, mine: none('ask') });
    await first.open();
    await first.button('No, connect it to my other device').click();
    const { id, x, y, width, height, from, to } = await last(first.page, { mode: 'connect', scan: true, busy: false, instead: false });
    assert.equal(await first.popover.getByRole('textbox').count(), 0, 'the page has no field of its own: the app would refuse its digits');
    for (const name of ['Connect', 'Scan']) assert.equal(await first.button(name).count(), 0, name);
    await first.settled();
    await first.fits('the place for the keys');
    assert.ok(width > 200 && height === 312 && x >= 0 && y >= 0, 'room for the keys');
    assert.ok(from <= 0 && to >= height, 'and all of it can be seen');
    // Android draws the keys, not the page. The picture gets a plain sheet where the app was told to put them.
    if (shots) {
      const sheet = await last(first.page, { id });
      await first.page.evaluate(({ x, y, width, height }) => {
        const keys = document.body.appendChild(document.createElement('div'));
        keys.id = 'stand-in';
        keys.textContent = 'The app draws its number keys here';
        keys.style.cssText = `position:fixed;z-index:9999;left:${x}px;top:${y}px;width:${width}px;height:${height}px;box-sizing:border-box;border:2px dashed #888;display:grid;place-items:center;font:14px sans-serif;color:#666`;
      }, sheet);
      await first.shoot('phone-pad-connect');
      await first.page.evaluate(() => document.getElementById('stand-in').remove());
    }
    await press(first.page, 'another', 'connect', MINE);
    await press(first.page, id, 'enter', MINE.slice(0, 2));
    await press(first.page, id, 'connect', `${MINE.slice(0, 8)}${(Number(MINE[8]) + 1) % 10}`);
    await first.see(/A digit is off|This is a Company ID/);
    assert.deepEqual(await first.calls('connect', 'enter', 'scan', 'again'), [], 'an old pad, another key and a wrong number ask for nothing');
    await press(first.page, id, 'connect', MINE);
    await first.waitCalls('connect', 1);
    assert.deepEqual((await first.calls('connect')).map(({ params }) => params), [{ number: MINE }]);
    await first.page.getByRole('img', { name: 'Your two numbers: 4 8' }).waitFor({ timeout: 5000 });
    await last(first.page, { mode: null }); // the keys leave with their view
    assert.deepEqual(first.errors, []);

    // A device that gives up its My ID says so with each press: the app compares it with its own key.
    for (const [call, value, params] of [['connect', OTHER, { number: OTHER, instead: true }], ['scan', '', { instead: true }]]) {
      const second = await start({ phone: true, pad: true, mine: inOne() });
      await second.open();
      await second.button('Your account').click();
      await second.button('Use another My ID').click();
      await second.button('No, connect it to my other device').click();
      const pad = await last(second.page, { mode: 'connect', scan: true, busy: false, instead: true });
      await press(second.page, pad.id, call, value);
      await second.waitCalls(call, 1);
      assert.deepEqual((await second.calls('connect', 'scan')).map(({ params: said }) => said), [params]);
      assert.deepEqual(second.errors, []);
    }
  });

  await t.test('Android: with the app of this version four numbers, the link to paste and to copy, and the yes for who comes with it', async () => {
    const pad = (page, wanted) => page.waitForFunction((want) => {
      const last = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
      return last && Object.entries(want).every(([key, value]) => (last[key] ?? null) === value) ? last.id : false;
    }, wanted, { timeout: 5000 }).then((found) => found.jsonValue());
    const press = (page, id, call, value) => page.evaluate((said) => window.toPage({ t: 'myId.pressed', ...said }), { id, call, value });
    const app = { phone: true, pad: true, four: true };

    const fresh = await start({ ...app, mine: none('ask') });
    await fresh.open();
    assert.deepEqual((await fresh.calls('get'))[0].params, { four: true }, 'the app hears what this page can show');
    await fresh.button('No, connect it to my other device').click();
    await fresh.answer('connect', { result: none('ask', { joining: { scanned: true } }), state: { joining: { scanned: true } } });
    await press(fresh.page, await pad(fresh.page, { mode: 'connect', paste: true, busy: false }), 'connect', LINK);
    await fresh.see('Waiting for your other device. If it asks, say yes there.');
    assert.deepEqual((await fresh.calls('connect')).map(({ params }) => params), [{ url: LINK }]);
    await fresh.fits('the new phone waits');
    await fresh.shoot('phone-link-pasted');
    await fresh.put({ joining: { digits: '4071', until: AT + 300_000 } });
    await fresh.page.getByRole('img', { name: 'Your four numbers: 4 0 7 1' }).waitFor({ timeout: 5000 });
    await fresh.fits('four digits');
    await fresh.shoot('phone-four');
    assert.deepEqual(fresh.errors, []);

    const here = await start({ ...app, mine: inOne({ asking: asks({ kind: 'phone', digits: 4, left: 3, entry: { group: 'g1' } }) }) });
    await here.open();
    await here.see('Enter its four numbers.');
    await here.answer('enter', { result: { no: 'no-match', left: 2 } });
    await press(here.page, await pad(here.page, { mode: 'enter', places: 4, group: 'g1', busy: false }), 'enter', '4072');
    await here.see('That did not match. Look at the numbers on the new device again. 2 tries left.');
    assert.deepEqual((await here.calls('enter')).map(({ params }) => params), [{ digits: '4072', group: 'g1' }]);
    await here.put({ asking: { count: 1, kind: 'phone', until: AT + 300_000, digits: 4, tap: { id: 'one', name: STRANGER } } });
    await here.see('Add this phone as your own?');
    await pad(here.page, { mode: null });
    await here.fits('the one tap');
    await here.shoot('phone-own');
    await here.answer('own', { result: { ok: true, device: 'New Phone' }, state: { asking: undefined } });
    await here.button('Yes').click();
    await here.see('New Phone was added.');
    assert.deepEqual((await here.calls('own')).map(({ params }) => params), [{ id: 'one', yes: true }]);
    assert.deepEqual(here.errors, []);

    for (const four of [true, false]) {
      const shows = await start({ ...app, four, mine: inOne() });
      const copy = shows.page.locator('.my-id-copy-link');
      await shows.open();
      await shows.button(SMALL).click();
      await shows.page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
      assert.equal(await copy.count(), four ? 1 : 0, 'an older app has no link');
      if (!four) continue;
      await shows.answer('link', { result: { url: LINK } });
      await copy.click();
      await shows.see('Copied. Paste it on the new device, then say yes here.');
      await shows.fits('the copied link');
      await shows.shoot('phone-link-copied');
      assert.deepEqual(shows.errors, []);
    }
  });

  await t.test('Android: the retry label follows the instruction, the key still asks for another try', async () => {
    const mine = none('left', { joining: { stop: 'late' } });
    const { page, errors, open, put, see, calls, waitCalls } = await start({ phone: true, pad: true, code: false, mine });
    const pad = async (label) => {
      const current = await page.waitForFunction((wanted) => {
        const last = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
        return last?.mode === 'again' && last.newNumbers === wanted && !last.busy ? last.id : false;
      }, label, { timeout: 5000 });
      return current.jsonValue();
    };
    await open();
    await see(/Tap New numbers to try again/);
    const first = await pad(true);
    await put({ joining: { stop: 'nobody' } });
    await pad(false);
    await put({ joining: { stop: 'late' } });
    const current = await pad(true);
    assert.notEqual(current, first);
    await page.evaluate((id) => window.toPage({ t: 'myId.pressed', id, call: 'again' }), current);
    await waitCalls('again', 1);
    assert.equal((await calls('again')).length, 1);
    assert.deepEqual(errors, []);
  });

  await t.test('Android: the native keys follow the current entry, a wait, and a committed try', async () => {
    const group = 'a'.repeat(32);
    const waiting = 'b'.repeat(32);
    const asking = asks({ entry: { group } });
    const { page, errors, open, put, answer, calls, waitCalls, see, button } = await start({ phone: true, pad: true, mine: inOne({ asking }) });
    const pad = async (busy) => {
      const current = await page.waitForFunction(([expected, held]) => {
        const last = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
        return last?.mode === 'enter' && last.group === expected && last.busy === held ? last.id : false;
      }, [group, busy], { timeout: 5000 });
      return current.jsonValue();
    };
    await open();
    await see('Enter its two numbers.');
    const id = await pad(false);
    await answer('enter', { result: { no: 'none' } });
    await page.evaluate(([id, value]) => {
      window.holds['myId.enter'] = new Promise((done) => { window.release = done; });
      window.toPage({ t: 'myId.pressed', call: 'enter', id, value });
    }, [id, MINE.slice(0, 2)]);
    await waitCalls('enter', 1);
    assert.deepEqual((await calls('enter')).map(({ params }) => params), [{ digits: MINE.slice(0, 2), group }]);
    await put({ asking: asks({ entry: { group, waiting } }) });
    await button('Cancel').waitFor({ timeout: 5000 });
    await pad(true);
    await answer('cancel', { state: { asking }, result: inOne({ asking }) });
    await button('Cancel').click();
    await waitCalls('cancel', 1);
    assert.deepEqual((await calls('cancel')).map(({ params }) => params), [{ waiting }]);
    await page.evaluate(() => window.release());
    await pad(false);
    await put({ asking: asks({ entry: { group, checking: true } }) });
    await see('Checking…');
    await pad(true);
    assert.equal(await button('Cancel').count(), 0);
    assert.deepEqual(errors, []);
  });

  await t.test('Android: Scan stays usable while the retry waits for its time', async () => {
    const mine = none('ask', { joining: { stop: 'busy', again: Date.now() + 120_000 } });
    const { page, errors, open, put, see, calls, waitCalls } = await start({ phone: true, pad: true, mine });
    const pad = async (waits) => {
      const current = await page.waitForFunction((wanted) => {
        const last = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
        return last?.mode === 'again' && last.scan && !last.busy && last.waits === wanted ? last.id : false;
      }, waits, { timeout: 5000 });
      return current.jsonValue();
    };
    const press = (id, call) => page.evaluate((said) => window.toPage({ t: 'myId.pressed', ...said }), { id, call });
    await open();
    await see(/^Could not connect\. Try again at /);
    const id = await pad(true);
    await press(id, 'again');
    await press(id, 'scan');
    await waitCalls('scan', 1);
    assert.deepEqual((await calls('again', 'scan')).map(({ method }) => method), ['myId.scan'], 'the retry waits, the scan does not');
    await put({ joining: { stop: 'busy', again: Date.now() - 1000 } });
    await press(await pad(false), 'again');
    await waitCalls('again', 1);
    assert.deepEqual(errors, []);
  });

  await t.test('Android: a new port of the app hears where the keys stand, though nothing moved', async () => {
    const { page, errors, open } = await start({ phone: true, pad: true, mine: inOne({ asking: asks() }) });
    await open();
    const id = await page.waitForFunction(() => {
      const last = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
      return last?.mode === 'enter' ? last.id : false;
    }, undefined, { timeout: 5000 }).then((found) => found.jsonValue());
    await page.evaluate(() => {
      const { port1, port2 } = new MessageChannel();
      window.onNewPort = [];
      port1.onmessage = ({ data }) => { window.onNewPort.push(JSON.parse(data)); };
      window.postMessage('autark-port', location.origin, [port2]);
    });
    await page.waitForFunction((wanted) => window.onNewPort.some((msg) => msg.t === 'myId.pad' && msg.id === wanted && msg.mode === 'enter'), id, { timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await t.test('Android: after a no the keys leave and the answer stays; the next request gets fresh keys', async () => {
    const [first, second] = ['a'.repeat(32), 'c'.repeat(32)];
    const request = (group) => asks({ entry: { group } });
    const { page, errors, open, put, answer, calls, waitCalls, see, text, button } = await start({ phone: true, pad: true, mine: inOne({ asking: request(first) }) });
    const last = (group) => page.waitForFunction((wanted) => {
      const pad = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
      return pad && (pad.group ?? null) === wanted && (wanted ? !pad.busy : !pad.mode) ? pad.id : false;
    }, group, { timeout: 5000 }).then((found) => found.jsonValue());
    await open();
    await see('Enter its two numbers.');
    const id = await last(first);
    // As the app does it: the tried request is gone before the answer comes.
    await answer('enter', { state: { asking: undefined }, result: { no: 'no-match' } });
    await page.evaluate((said) => window.toPage({ t: 'myId.pressed', ...said }), { id, call: 'enter', value: '48' });
    await waitCalls('enter', 1);
    await see(/did not match/);
    await last(null);
    assert.doesNotMatch(await text(), /Enter its two numbers|Checking/);
    assert.equal(await button('Decline').count(), 0, 'nothing left to decline');
    await put({ asking: request(second) });
    await see('Enter its two numbers.');
    const fresh = await last(second);
    assert.notEqual(fresh, id);
    assert.doesNotMatch(await text(), /did not match/);
    await answer('enter', { result: { no: 'none' } });
    await page.evaluate((said) => window.toPage({ t: 'myId.pressed', ...said }), { id: fresh, call: 'enter', value: '61' });
    await waitCalls('enter', 2);
    assert.deepEqual((await calls('enter')).map(({ params }) => params), [{ digits: '48', group: first }, { digits: '61', group: second }]);
    assert.deepEqual(errors, []);
  });

  await t.test('Android: while the answer is on its way and the request is gone, no keys stand under "Checking…"', async () => {
    const group = 'a'.repeat(32);
    const { page, errors, open, put, answer, waitCalls, see } = await start({ phone: true, pad: true, mine: inOne({ asking: asks({ entry: { group } }) }) });
    const pad = (mode) => page.waitForFunction((wanted) => {
      const last = window.shellMessages.filter((msg) => msg.t === 'myId.pad').at(-1);
      return last && (last.mode ?? null) === wanted ? last.id : false;
    }, mode, { timeout: 5000 }).then((found) => found.jsonValue());
    await open();
    await see('Enter its two numbers.');
    const id = await pad('enter');
    await page.evaluate(() => { window.holds['myId.enter'] = new Promise((done) => { window.release = done; }); });
    await answer('enter', { result: { no: 'no-match' } });
    await page.evaluate((said) => window.toPage({ t: 'myId.pressed', ...said }), { id, call: 'enter', value: '61' });
    await waitCalls('enter', 1);
    await see('Checking…');
    await put({ asking: undefined });
    await pad(null);
    await see('Checking…');
    await page.evaluate(() => window.release());
    await see(/did not match/);
    assert.deepEqual(errors, []);
  });

  await t.test('My devices says that each user of this PC has a My ID of their own, only where a PC offers users', async () => {
    for (const [phone, users] of [[false, true], [false, false], [true, false]]) {
      const { page, errors, button, open, text, fits, shoot } = await start({ phone, users, mine: inOne() });
      await open();
      await button('Your account').click();
      await page.getByRole('group', { name: 'My devices' }).waitFor({ timeout: 5000 });
      assert.equal((await text()).includes('Each user of this PC has a My ID of their own.'), users);
      await fits('My devices');
      if (users) await shoot('pc-devices-users');
      assert.deepEqual(errors, []);
    }
  });

  await t.test('the PC: only a waiting entry has Cancel, also after full; a scan needs both digits afresh', async () => {
    const asking = asks({ entry: { group: 'typed' } });
    const { page, errors, button, open, put, answer, calls, waitCalls, see, text } = await start({ phone: false, mine: inOne({ asking }) });
    const field = page.getByRole('textbox', { name: 'The two numbers' });
    await open();
    await see('Enter its two numbers.');
    await page.evaluate(() => { window.holds['myId.enter'] = new Promise((done) => { window.release = done; }); });
    await answer('enter', { result: { no: 'none' } });
    await field.fill(MINE.slice(0, 2));
    await waitCalls('enter', 1);
    assert.equal((await calls('enter'))[0].params.group, 'typed');
    await see('Checking…');
    assert.equal(await button('Cancel').count(), 0);
    const pending = { ...asking, entry: { group: 'typed', waiting: 'first' } };
    await put({ asking: pending });
    await button('Cancel').waitFor({ timeout: 5000 });
    await put({ asking: { ...pending, count: 2, full: true } });
    await page.getByRole('dialog', { name: '2 new PCs want to join' }).waitFor({ timeout: 5000 });
    await see('Checking…');
    assert.equal(await field.isEditable(), false);
    assert.doesNotMatch(await text(), /Too many devices/);
    await answer('cancel', { state: { asking }, result: inOne({ asking }) });
    await button('Cancel').click();
    await waitCalls('cancel', 1);
    assert.deepEqual((await calls('cancel')).map(({ params }) => params), [{ waiting: 'first' }]);
    assert.deepEqual(await calls('decline'), []);
    await page.evaluate(() => window.release());
    await see('Enter its two numbers.');
    assert.equal(await field.inputValue(), '');

    await field.fill(MINE.slice(0, 1));
    const scan = asks({ scanned: true, kind: 'phone', entry: { group: 'scan' } });
    await put({ asking: scan });
    await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
    assert.equal(await field.inputValue(), '', 'no digit carried over');
    await field.fill(MINE.slice(0, 2));
    await waitCalls('enter', 2);
    assert.equal((await calls('enter'))[1].params.group, 'scan');
    await see('New Laptop was added.');
    assert.deepEqual(errors, []);
  });

  await t.test('the PC: a scan or a disconnect takes back the waiting entry', async () => {
    const asking = asks({ entry: { group: 'typed', waiting: 'first' } });
    const { page, open, put, button, see, calls } = await start({ mine: inOne({ asking }) });
    await open();
    await see('Checking…');
    await button('Cancel').waitFor({ timeout: 5000 });
    await put({ asking: asks({ scanned: true, entry: { group: 'scan' } }) });
    await see('Enter its two numbers.');
    assert.equal(await button('Cancel').count(), 0);
    const field = page.getByRole('textbox', { name: 'The two numbers' });
    assert.equal(await field.isEditable(), true);
    assert.equal(await field.inputValue(), '');
    await put({ asking: asks({ entry: { group: 'later', waiting: 'second' } }) });
    await button('Cancel').waitFor({ timeout: 5000 });
    await put({ asking: asks({ entry: { group: 'reconnected' } }) });
    await see('Enter its two numbers.');
    assert.equal(await button('Cancel').count(), 0);
    assert.deepEqual(await calls('enter', 'decline', 'cancel'), []);
  });

  for (const late of [{ result: { no: 'no-match' } }, { error: 'Could not check the earlier entry.' }, { result: { ok: true, device: 'Old PC' } }]) {
    await t.test(`the PC: a late ${late.error ? 'error' : late.result.ok ? 'success' : 'mismatch'} leaves the fresh scan alone`, async () => {
      const asking = asks({ entry: { group: 'typed' } });
      const { page, open, answer, put, calls, waitCalls, see, button, errors } = await start({ mine: inOne({ asking }) });
      const field = page.getByRole('textbox', { name: 'The two numbers' });
      await open();
      await page.evaluate(() => { window.holds['myId.enter'] = new Promise((done) => { window.release = done; }); });
      await answer('enter', late);
      await field.fill(MINE.slice(0, 2));
      await waitCalls('enter', 1);
      const scan = asks({ scanned: true, kind: 'phone', entry: { group: 'scan' } });
      await put({ asking: { ...scan, entry: { ...scan.entry, checking: true } } });
      await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
      await see('Checking…');
      assert.equal(await button('Cancel').count(), 0);
      assert.equal(await field.isEditable(), false);
      assert.equal(await field.inputValue(), '');

      // The desk finished the committed try, but the reply to its caller is still in flight.
      await put({ asking: scan });
      await see('Enter its two numbers.');
      await field.fill(MINE.slice(0, 1));
      const before = (await calls('get')).length;
      await page.evaluate(() => window.release());
      await waitCalls('get', before + 1);
      assert.equal(await field.inputValue(), MINE.slice(0, 1));
      assert.equal(await page.locator('.my-id-ask .my-id-error').innerText(), '');
      await field.press('End');
      await field.press(MINE[1]);
      await waitCalls('enter', 2);
      assert.equal((await calls('enter'))[1].params.group, 'scan');
      await see('New Laptop was added.');
      assert.deepEqual(errors, []);
    });
  }

  await t.test('the PC: the last request ends before its mismatch arrives, without a replacement', async () => {
    const asking = asks({ entry: { group: 'typed' } });
    const { page, open, answer, put, waitCalls, see } = await start({ mine: inOne({ asking }) });
    await open();
    await page.evaluate(() => { window.holds['myId.enter'] = new Promise((done) => { window.release = done; }); });
    await answer('enter', { result: { no: 'no-match' } });
    await page.getByRole('textbox', { name: 'The two numbers' }).fill(MINE.slice(0, 2));
    await waitCalls('enter', 1);
    await put({ asking: undefined });
    await see('Checking…');
    await page.evaluate(() => window.release());
    await see('That did not match. Tap New numbers on the new device.');
  });

  await t.test('the PC: reopening during a committed try offers neither Cancel nor Decline', async () => {
    const asking = asks({ entry: { group: 'typed', checking: true } });
    const { button, open, see } = await start({ phone: false, mine: inOne({ asking }) });
    await open();
    await see('Checking…');
    assert.equal(await button('Cancel').count(), 0);
    assert.equal(await button('Decline').isDisabled(), true);
  });

  await both('a request opens by itself once: over the QR code, from a notice; it goes when it was answered elsewhere', async (phone, at) => {
    const { page, errors, button, item, open, put, see, shoot } = await start({ phone, mine: inOne() });
    await open();
    await button(SMALL).click();
    await page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
    await put({ asking: asks({ kind: 'phone' }) });
    await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
    await put({ asking: undefined });
    await page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });

    await put({ asking: asks({ until: AT + 350_000 }) });
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.popover').count(), 0, 'no pop-up by itself');
    await page.evaluate(() => (window.phoneTest ? window.toPage({ t: 'myId.show' }) : window.app.showMyIdRequest()));
    await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await open();
    await item(/A new device of yours/).waitFor({ timeout: 5000 }); // seen: a line, not the view again
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.hide(); window.show(); }); // the shell drew itself anew: an old tap opens nothing
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.popover').count(), 0);

    // Three in a row came to nothing: no line of a request, one sentence that leads to the code.
    await put({ quiet: true, asking: asks({ until: AT + 360_000 }) });
    await open();
    await see('Requests no longer ring here. Open the QR code to see them.');
    assert.equal(await item(/device of yours/).count(), 0);
    await shoot(`${at}-quiet`);
    await item(/Requests no longer ring here/).click();
    await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await both('quiet requests, an entry and a full queue keep a way forward when a code is missing', async (phone) => {
    const { page, errors, button, item, open, see, put, answer, calls, text, replied } = await start({ phone, mine: inOne() });
    const show = button('Open the QR code');
    const without = async (line) => {
      await see(line);
      assert.equal(await show.count(), 0);
      assert.doesNotMatch(await text(), /QR code|scan/i);
    };
    for (const [i, failure] of ['none', 'error'].entries()) {
      await page.evaluate((value) => { window.noCode = { small: value, large: value }; window.qrReplies = []; }, failure);
      await put({ quiet: true, asking: asks({ kind: 'phone', until: AT + 310_000 + i }) });
      await open();
      await replied('small', failure);
      await without('Requests no longer ring here. They still show in this menu.');
      await item(/A new device of yours/).click();

      await answer('enter', { result: { no: 'scan' } });
      await page.getByRole('textbox', { name: 'The two numbers' }).fill(MINE.slice(0, 2));
      await without('That did not work. Tap New numbers on the new device. If it fails again, wait 5 minutes.');
      // No code stands under a request, so none is asked for there: the rows find out that it is back.
      await page.evaluate(() => { delete window.noCode.small; });
      await page.keyboard.press('Escape');
      await replied('small', 'ok');
      await item(/Requests no longer ring here\. Open the QR code/).click();
      await replied('large', failure); // the small picture worked; this one did not
      await see('The code is not here yet. Type My ID instead.');
      await without('On the new device, type My ID.');
      await item(/A new device of yours/).waitFor({ timeout: 5000 });

      await put({ asking: asks({ count: 21, kind: 'phone', full: true, until: AT + 370_000 + i }) });
      await page.locator('.my-id-ask').waitFor({ timeout: 5000 }); // the large code says the same sentence until the request opens
      await without('Too many devices are asking. Put both devices on the same Wi-Fi, or try again in 5 minutes.');
      await page.evaluate(() => { window.noCode = {}; });
      await page.keyboard.press('Escape'); // to the large code, asked for anew
      await replied('large', 'ok');
      await see('On the new device, scan this or type My ID.');
      await item(/21 new phones want to join/).click();
      await see('Too many devices are asking. Open the QR code here and scan it with the new device.');
      await show.click();
      await page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
      await button('Back').click();
      await see('Requests no longer ring here. Open the QR code to see them.');
      assert.equal(await item(/want to join/).count(), 0);
      assert.equal((await calls('enter')).length, i + 1, 'a new picture never repeats an entry');
      await page.keyboard.press('Escape');
      await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    }
    assert.deepEqual(errors, []);
  });

  await both('a previous picture cannot hide a request or decide how to answer it while its replacement is coming', async (phone) => {
    const { page, errors, button, item, open, see, put, answer, calls, waitCalls, settled } = await start({ phone, mine: inOne({ quiet: true, asking: asks({ kind: 'phone' }) }) });
    const show = button('Open the QR code');
    const hold = () => page.evaluate(() => { window.holds['myId.qr'] = new Promise((done) => { window.release = done; }); });
    await open();
    await button(SMALL).waitFor({ timeout: 5000 });
    await hold();
    await put({ number: OTHER });
    await waitCalls('qr', 2);
    await page.getByRole('button', { name: `My ID ${grouped(OTHER)}. Show My ID large`, exact: true }).waitFor({ timeout: 5000 });
    await see('Requests no longer ring here. They still show in this menu.');
    assert.equal(await page.locator('.my-id-small-code img').count(), 0);
    await item(/A new device of yours/).click();

    await answer('enter', { result: { no: 'scan' } });
    await page.getByRole('textbox', { name: 'The two numbers' }).fill(MINE.slice(0, 2));
    // The way to a code is offered without one standing here; the picture that comes late now is for nobody.
    await see('Open the QR code here and scan it with the new device.');
    await show.waitFor({ timeout: 5000 });
    await page.evaluate(() => window.release());

    // The result still stands, also when the number changes. The press asks for the code of the number that holds then.
    await hold();
    await put({ number: MINE });
    await settled();
    await see('Open the QR code here and scan it with the new device.');
    assert.equal((await calls('qr')).length, 2, 'none is asked for under a request');
    await show.click();
    await waitCalls('qr', 3);
    assert.deepEqual((await calls('qr')).at(-1).params, { size: 'large' });
    await see(grouped(MINE));
    const large = page.getByRole('img', { name: 'QR code of My ID' });
    assert.equal(await large.count(), 0, 'and no older picture stands there meanwhile');
    await page.evaluate(() => window.release());
    await large.waitFor({ timeout: 5000 });
    assert.equal((await calls('enter')).length, 1);
    assert.deepEqual(errors, []);
  });

  await both('a full request still has a way forward when only one size of the picture works', async (phone) => {
    const asking = asks({ count: 21, kind: 'phone', full: true });
    const { page, errors, button, item, open, put, see, text, replied, calls } = await start({ phone, mine: inOne({ asking }) });
    const row = item(/new phones want to join/);
    await page.evaluate(() => { window.noCode.large = window.phoneTest ? 'none' : 'error'; });
    await open();
    await button('Open the QR code').waitFor({ timeout: 5000 });
    assert.deepEqual(await calls('qr'), [], 'the request alone asks for no code');
    await button('Open the QR code').click();
    await replied('large', phone ? 'none' : 'error');
    await see('Too many devices are asking. Put both devices on the same Wi-Fi, or try again in 5 minutes.');
    await row.waitFor({ timeout: 5000 });
    await button('Copy My ID').waitFor({ timeout: 5000 });
    assert.doesNotMatch(await text(), /type My ID|scan this/i);

    await page.evaluate(() => { window.noCode = { small: 'error' }; });
    await put({ quiet: true });
    await replied('large', 'ok');
    await see('On the new device, scan this or type My ID.');
    await button('Back').click();
    await replied('small', 'error');
    await see('Requests no longer ring here. They still show in this menu.');
    await row.waitFor({ timeout: 5000 });
    assert.doesNotMatch(await text(), /QR code|scan/i);
    assert.deepEqual(await calls('enter', 'decline'), []);
    assert.deepEqual(errors, []);
  });

  await both('when the large picture fails after a full queue arrives, the request opens without another update', async (phone) => {
    const { page, errors, button, item, open, put, see, waitCalls, replied } = await start({ phone, mine: inOne() });
    await open();
    await button(SMALL).waitFor({ timeout: 5000 });
    await page.evaluate(() => {
      window.noCode = { small: 'none', large: 'error' };
      window.holds['myId.qr'] = new Promise((done) => { window.release = done; });
    });
    await button(SMALL).click();
    await waitCalls('qr', 2);
    await put({ asking: asks({ count: 21, kind: 'phone', full: true }) });
    await item(/21 new phones want to join/).waitFor({ timeout: 5000 });
    await page.evaluate(() => window.release());
    await replied('large', 'error');
    await see('Too many devices are asking. Put both devices on the same Wi-Fi, or try again in 5 minutes.');
    assert.equal(await button('Open the QR code').count(), 0);
    assert.deepEqual(errors, []);
  });

  await both('too many ask at once: the QR code stays, with the request as a line above it', async (phone, at) => {
    const { page, errors, button, item, open, put, see, fits, shoot } = await start({ phone, mine: inOne() });
    const code = page.getByRole('img', { name: 'QR code of My ID' });
    const field = page.getByRole('textbox', { name: 'The two numbers' });
    await open();
    await button(SMALL).click();
    await code.waitFor({ timeout: 5000 });
    await put({ asking: asks({ count: 21, kind: 'phone', full: true, until: AT + 370_000 }) });
    await item(/21 new phones want to join/).waitFor({ timeout: 5000 });
    await page.waitForTimeout(200);
    assert.equal(await code.count(), 1, 'the way that helps stays open');
    assert.equal(await field.count(), 0);
    await fits('the code under the line');
    await shoot(`${at}-qr-full`);
    await item(/21 new phones want to join/).click();
    await see('Too many devices are asking. Open the QR code here and scan it with the new device.');
    await page.keyboard.press('Escape');
    await code.waitFor({ timeout: 5000 });
    await put({ asking: asks({ kind: 'phone', until: AT + 380_000 }) });
    await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
    await field.waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await t.test('a tap on "A new device of yours" opens the request on every screen of the phone frame', async () => {
    const chat = { view: 'chat', id: 'c-1' };
    const tasks = { view: 'tasks' };
    const mine = inOne({ asking: asks() });
    const seen = async ({ page, errors }, view) => {
      await page.getByRole('dialog', { name: 'A new device of yours' }).waitFor({ timeout: 5000 });
      await hasFocus(page.getByRole('textbox', { name: 'The two numbers' }), 'typing works at once');
      assert.equal(await page.evaluate(() => window.app.route.value.view), view);
      assert.deepEqual(errors, []);
    };
    const inChat = async ({ page, button }) => {
      await page.getByText('Words of a chat').waitFor({ timeout: 5000 });
      assert.equal(await button('Profile menu').count(), 0, 'a pushed screen has no profile menu');
    };
    const tap = ({ page }) => page.evaluate(() => (window.phoneTest ? window.toPage({ t: 'myId.show' }) : window.app.showMyIdRequest()));

    const open = await start({ phone: true, at: chat, mine });
    await inChat(open);
    await tap(open);
    await seen(open, 'chats');
    await open.fits('the request over the chats');
    await open.shoot('phone-asks-from-a-chat');
    await open.page.keyboard.press('Escape');
    await open.page.keyboard.press('Escape');
    await open.page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    await open.page.evaluate((to) => window.app.navigate(to), chat); // one tap, one time: the chat stays from now on
    await inChat(open);
    await open.page.waitForTimeout(200);
    await inChat(open);

    const cold = await start({ phone: true, at: chat, mine, late: true }); // the tap started the app: it comes before the app's 'status'
    await tap(cold);
    await cold.page.waitForTimeout(200);
    await inChat(cold);
    await cold.page.evaluate(() => window.online());
    await seen(cold, 'chats');

    const tab = await start({ phone: true, at: tasks, mine });
    await tab.page.getByText('Words of a tab').waitFor({ timeout: 5000 });
    await tap(tab);
    await seen(tab, 'tasks');

    const without = await start({ phone: true, at: chat, mine, can: false }); // an app without My ID: the tap moves nobody
    await inChat(without);
    await tap(without);
    await without.page.waitForTimeout(200);
    await inChat(without);

    const narrow = await start({ at: chat, mine, width: 420 });
    await inChat(narrow);
    await tap(narrow);
    await seen(narrow, 'chats');

    const sheet = await start({ at: tasks, mine, width: 420 });
    await sheet.page.evaluate(() => { window.app.phonePaneOpen.value = true; });
    await sheet.page.locator('.phone-pane').waitFor({ timeout: 5000 });
    await tap(sheet);
    await seen(sheet, 'tasks');
    assert.equal(await sheet.page.locator('.phone-pane').count(), 0, 'the browser sheet does not lie over it');
  });

  await t.test('another window speaks for the key: this one only shows, and "Show" opens that one', async () => {
    const elsewhere = { company: 'c-north' };
    const { page, errors, button, open, see, text, put, fits, shoot, calls } = await start({ mine: inOne({ elsewhere, asking: asks() }) });
    const opened = () => page.evaluate(() => window.rpcCalls.filter(({ method }) => method === 'companies.open').map(({ params }) => params));
    const signs = async (what) => {
      assert.equal(await page.getByRole('textbox', { name: /two numbers|Type My ID/ }).count(), 0, `${what}: no field`);
      assert.equal(await page.getByRole('button', { name: /^(Remove .*|Remove|Decline|Yes|No, connect.*|Use another My ID|New numbers|Set up again)$/ }).count(), 0, `${what}: no button that signs`);
    };
    await open();
    await see('A new PC asks to join');
    assert.doesNotMatch(await text(), /code 48|Enter its two numbers/);
    await signs('the rows');
    await fits('elsewhere');
    await shoot('pc-elsewhere');
    await page.getByRole('menuitem', { name: 'Show Northlight Studio' }).click();
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await opened(), [{ id: 'c-north' }]);
    await open();
    await button('Your account').click();
    await see('To change this, open Northlight Studio');
    await signs('the devices');
    await shoot('pc-elsewhere-devices');
    await button('Back').click();
    await button(SMALL).click(); // reading is for every window
    await page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
    await signs('the code');
    await button('Back').click();
    for (const is of ['ask', 'left', 'out', 'finished', 'lost', 'copied', 'sealed']) {
      await put({ is, number: undefined, devices: [], asking: undefined });
      await page.getByRole('group', { name: 'My ID' }).getByRole('button', { name: 'Show Northlight Studio' }).waitFor({ timeout: 5000 });
      await signs(is);
      if (is === 'ask') await shoot('pc-elsewhere-first');
    }
    await put({ is: 'ask', joining: { until: AT + 300_000 } });
    await see('This device is connecting to your My ID.');
    await signs('joining');
    assert.deepEqual(await calls('first', 'connect', 'again', 'cancel', 'enter', 'decline', 'remove', 'falls'), []);

    // The first company of a PC has no id: it is null, and null is a window like any other.
    await put({ ...inOne(), joining: undefined, elsewhere: { company: null }, asking: asks() });
    await see('A new PC asks to join');
    await signs('the rows, the first company speaking');
    await page.getByRole('menuitem', { name: 'Show Harbor Lab' }).click();
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual((await opened()).at(-1), { id: null });
    assert.deepEqual(errors, []);
  });

  await t.test('the phone: only the app answers for My ID, and without it there is nothing of it', async () => {
    const old = await start({ phone: true, can: false, mine: inOne({ asking: asks() }) });
    await old.open();
    assert.doesNotMatch(await old.text(), /My ID|wants to join|device of yours/);
    await old.button('Your account').click();
    assert.equal(await old.page.locator('.popover [class*="my-id"]').count(), 0);
    assert.deepEqual(await old.page.evaluate(() => [window.myIdCalls, window.shellMessages.filter(({ t: kind }) => kind === 'myId'), window.rpcCalls.filter(({ method }) => method.startsWith('myId.'))]), [[], [], []], 'neither the app nor a PC is asked');

    const { page, errors, button, open, see, calls, answer } = await start({ phone: true, mine: none('ask', { companies: 2 }) });
    await open();
    await button('No, connect it to my other device').click();
    await answer('scan', { result: null });
    await button('Scan').click();
    await page.waitForFunction(() => window.myIdCalls.filter(({ method }) => method === 'myId.scan').length === 1, undefined, { timeout: 5000 });
    await page.getByRole('textbox', { name: 'Type My ID' }).waitFor({ timeout: 5000 }); // the camera was closed: as before
    await page.waitForFunction(() => ![...document.querySelectorAll('.popover button')].find((one) => one.textContent.includes('Scan')).disabled, undefined, { timeout: 5000 });
    await button('Scan').click();
    await page.getByRole('img', { name: 'Your two numbers: 3 5' }).waitFor({ timeout: 5000 });
    assert.equal((await calls('scan')).length, 2);
    // An answer with another shape changes nothing and breaks nothing.
    await answer('get', { result: { is: 'in', number: '12', devices: 'none' } }, { result: 'nonsense' });
    await page.evaluate(() => { window.toPage({ t: 'myId.updated' }); window.toPage({ t: 'myId.updated' }); });
    await page.waitForTimeout(300);
    await page.getByRole('img', { name: 'Your two numbers: 3 5' }).waitFor({ timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => window.rpcCalls.filter(({ method }) => method.startsWith('myId.'))), [], 'a PC, which may be another person’s, is never asked');
    assert.deepEqual(errors, []);
  });

  // ---- My ID without a QR code in this build: nothing of a code stands anywhere, and no sentence sends somebody to one.
  /** Everything the menu says, to the eye and to a screen reader. */
  const allSaid = (page) => page.evaluate(() => { const menu = document.querySelector('.popover.profile-menu'); return [menu.innerText, ...[...menu.querySelectorAll('[aria-label], [title], [alt], [placeholder]')].flatMap((el) => ['aria-label', 'title', 'alt', 'placeholder'].map((name) => el.getAttribute(name) ?? ''))].join('\n'); });
  const noCodeAt = async ({ page, popover }, what) => {
    assert.doesNotMatch(await allSaid(page), /\bQR\b|\bscan/i, `${what}: no word of a QR code or of scanning`);
    assert.equal(await popover.locator('.my-id-small-code, .my-id-code').count(), 0, `${what}: no place kept for one`);
  };

  await both('without a QR code the number stands under the name, and a press shows it large with Copy', async (phone, at) => {
    const view = await start({ phone, code: false, mine: inOne() });
    const { page, errors, button, popover, item, open, text, see, fits, shoot, calls } = view;
    await open();
    const small = button(PLAIN);
    await small.waitFor({ timeout: 5000 });
    await noCodeAt(view, 'the rows');
    assert.equal(await small.locator('img').count(), 0, 'and no picture');
    assert.equal(await small.innerText().then((said) => said.replace(/\s+/g, ' ').trim()), `My ID ${grouped(MINE)}`);
    const [name, face, number, press, next] = await Promise.all([popover.locator('.profile-name').first(), button('Your account'), small.locator('.my-id-number'), small, rowBelow(phone, popover, item)].map((one) => one.boundingBox()));
    assert.ok(name.y + name.height <= number.y && face.y + face.height <= press.y + .5, 'first the person with the gear, then the number');
    assert.ok(press.height >= 28 && press.height <= 56, `one row, no empty place (${press.height})`);
    assert.ok(next.y > press.y, 'the rows follow');
    await fits('the rows');
    await shoot(`${at}-plain-rows`);
    await shoot(`${at}-plain-rows-dark`, 'dark');
    const large = page.getByRole('dialog', { name: 'My ID' });
    const show = async () => {
      await small.click();
      await large.waitFor({ timeout: 5000 });
      await see('On the new device, type My ID.');
    };
    await show();
    await focusIs(page, 'On the new device, type My ID.', 'what stands here is read out first');
    await noCodeAt(view, 'the large view');
    assert.equal((await text()).split(grouped(MINE)).length, 2, 'the number stands once');
    const big = await popover.locator('.my-id-large .my-id-number').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(big >= 24, `large (${big}px)`);
    await fits('the large view');
    await shoot(`${at}-plain-large`);
    await shoot(`${at}-plain-large-dark`, 'dark');
    await button('Copy My ID').click();
    await page.getByRole('status').filter({ hasText: 'Copied' }).waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), grouped(MINE));
    for (const leave of [() => button('Back').click(), () => page.keyboard.press('Escape')]) {
      if (!await large.count()) await show();
      await leave();
      await small.waitFor({ timeout: 5000 });
      await rowBelow(phone, popover, item).waitFor({ timeout: 5000 });
      await focusIs(page, PLAIN, 'the focus is back on the number');
    }
    await button('Your account').click();
    await page.getByRole('button', { name: 'Add a device', exact: true }).click();
    await see('On the new device, type My ID.');
    await noCodeAt(view, 'the large view from the devices');
    await page.waitForTimeout(200);
    assert.deepEqual(await calls('qr', 'qrClosed'), [], 'no code is asked for');
    assert.deepEqual(errors, []);
  });

  await both('without a QR code this device joins by its number, and every stop names another way', async (phone, at) => {
    const view = await start({ phone, code: false, mine: none('ask', { companies: 2 }) });
    const { page, errors, button, open, see, put, shoot, fits } = view;
    await open();
    await noCodeAt(view, 'the first question');
    await button('No, connect it to my other device').click();
    const field = page.getByRole('textbox', { name: 'Type My ID' });
    await field.waitFor({ timeout: 5000 });
    await button('Connect').waitFor({ timeout: 5000 });
    await noCodeAt(view, 'the empty field');
    await field.fill(OTHER);
    await page.keyboard.press('Enter');
    await page.getByRole('img', { name: 'Your two numbers: 4 8' }).waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.app.digitsSince.value = Date.now() - 20_000; });
    await see('Nothing arrives? Open the profile menu on your other device.');
    await noCodeAt(view, 'the digits');
    await shoot(`${at}-plain-digits-late`);
    for (const [stop, line, next] of [
      ['no-match', 'That did not match. If you had not typed yet, somebody else answered.', 'New numbers'],
      ['late', 'Nobody typed the numbers in time, or the connection broke off.', 'New numbers'],
      ['declined', 'Your other device declined.', 'New numbers'],
      ['nobody', 'No device answers under this number. Open Autark on your other device.', 'Try again'],
      ['offline', 'Connect to the internet first.', 'Try again'],
      ['full', 'Other devices are asking right now. Put both devices on the same Wi-Fi, or try again in 5 minutes.', 'Try again'],
      ['old-app', 'Update Autark on both devices, then try again. Keep your existing companies and pairings.', 'Try again'],
      ['busy', 'Could not connect. You can try again now.', 'Try again'],
      ['two-ids', 'Two different My IDs answer to this number. On your other device choose “Use another My ID”, then type the new number here.'],
      ['rest', 'Another device keeps answering for this My ID. On your other device choose “Use another My ID”, then type the new number here.'],
      ['scan', 'Your other device did not answer. Type its My ID again.'],
      ['removed', 'The device that answered has removed this one. Try with another of your devices.'],
      ['finished', 'That My ID has reached its limit. Take another one.'],
    ]) {
      await put({ joining: { stop } });
      await see(line);
      if (next) assert.equal(await button(next).isEnabled(), true, `${stop}: ${next} goes on`);
      else await field.waitFor({ timeout: 5000 });
      await noCodeAt(view, stop);
      await fits(stop);
    }
    assert.deepEqual(errors, []);
  });

  await both('without a QR code a new device is let in by its two digits, also when requests are silent or too many', async (phone, at) => {
    const view = await start({ phone, code: false, mine: inOne({ quiet: true, asking: asks({ kind: 'phone', until: AT + 300_000 }) }) });
    const { page, errors, button, item, open, see, put, shoot, fits, answer } = view;
    const field = page.getByRole('textbox', { name: 'The two numbers' });
    await open();
    await see('Requests no longer ring here. They still show in this menu.');
    await item(/A new device of yours/).waitFor({ timeout: 5000 });
    await noCodeAt(view, 'silent requests');
    await fits('silent requests');
    await shoot(`${at}-plain-quiet`);
    await item(/A new device of yours/).click();
    await field.waitFor({ timeout: 5000 });
    await answer('enter', { result: { no: 'scan' } });
    await field.fill('12');
    await see('That did not work. Tap New numbers on the new device. If it fails again, wait 5 minutes.');
    await noCodeAt(view, 'after wrong entries');
    await page.keyboard.press('Escape');
    // Too many ask: the large view has nothing that helps more, so the request opens over it and says what does.
    await put({ quiet: false });
    await button(PLAIN).click();
    await see('On the new device, type My ID.');
    await put({ asking: asks({ count: 21, kind: 'phone', full: true, until: AT + 370_000 }) });
    await see('Too many devices are asking. Put both devices on the same Wi-Fi, or try again in 5 minutes.');
    await noCodeAt(view, 'too many');
    await shoot(`${at}-plain-full`);
    await put({ asking: asks({ kind: 'phone', until: AT + 380_000 }) });
    await field.fill('48');
    await see('New Laptop was added.');
    await noCodeAt(view, 'added');
    assert.deepEqual(errors, []);
  });

  await t.test('the code rows of the small windows under Team: with My ID in the profile menu no word there names it, the Company ID stays', async () => {
    const { page, errors, put } = await start({ mine: inOne({ number: undefined, waits: 'soon' }), rows: true });
    await page.locator('#root').getByText('Company ID', { exact: true }).waitFor({ timeout: 5000 });
    const devicesArea = () => page.evaluate(() => { const root = document.getElementById('root'); return `${root.innerText} ${[...root.querySelectorAll('[aria-label], [title], [placeholder]')].map((el) => ['aria-label', 'title', 'placeholder'].map((name) => el.getAttribute(name) ?? '').join(' ')).join(' ')}`; });
    assert.doesNotMatch(await devicesArea(), /My ID/i, 'also before there is a number');
    await put({ number: MINE, waits: undefined });
    await page.waitForTimeout(200);
    assert.doesNotMatch(await devicesArea(), /My ID/i);
    assert.match(await devicesArea(), /Company ID/);
    assert.deepEqual(errors, []);
  });

  await t.test('200 % text: every view still fits and can be reached', async () => {
    // The PC's zoom: half the room for the same words. The phone's own text size: every letter twice as high.
    const twice = (page) => page.evaluate(() => {
      const all = [...document.querySelectorAll('.popover, .popover *')].filter((el) => !el.closest('svg'));
      const own = (window.ownSizes ??= new WeakMap()); // twice its own size, not twice the last view's
      for (const el of all) { if (!own.has(el)) own.set(el, el.style.fontSize); el.style.fontSize = own.get(el); }
      const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
      all.forEach((el, index) => { el.style.fontSize = `${sizes[index] * 2}px`; });
    });
    for (const phone of [false, true]) {
      const at = phone ? 'phone' : 'pc';
      const size = phone ? { phone } : { width: 380, height: 360, zoom: 2 };
      const look = async (view, name) => {
        if (phone) await twice(view.page);
        await view.fits(`${at} ${name}`);
        await view.shoot(`${at}-200-${name}`);
      };
      const bar = await start({ ...size, mine: inOne() });
      await bar.open();
      await bar.stands(MINE);
      await look(bar, 'rows');
      await bar.button(SMALL).click();
      await bar.page.getByRole('img', { name: 'QR code of My ID' }).waitFor({ timeout: 5000 });
      await look(bar, 'large');
      await bar.page.keyboard.press('Escape');
      const plain = await start({ ...size, code: false, mine: inOne() });
      await plain.open();
      await plain.see(grouped(MINE));
      await look(plain, 'plain-rows');
      await plain.button(PLAIN).click();
      await plain.see('On the new device, type My ID.');
      await look(plain, 'plain-large');
      await bar.button('Your account').click();
      await bar.page.getByRole('group', { name: 'My devices' }).waitFor({ timeout: 5000 });
      await look(bar, 'devices');
      const ask = await start({ ...size, mine: inOne({ asking: asks() }) });
      await ask.open();
      await ask.see('Enter its two numbers.');
      await look(ask, 'asks');
      if (!phone) {
        const four = await start({ ...size, mine: inOne({ asking: asks({ digits: 4 }) }) });
        await four.open();
        await four.see('Enter its four numbers.');
        await look(four, 'asks-four');
        const shown = await start({ ...size, mine: none('ask', { joining: { digits: '4071', until: AT + 300_000 } }) });
        await shown.open();
        await shown.see('Older version? Type the first two.');
        await look(shown, 'four');
      }
      await ask.button('Decline').scrollIntoViewIfNeeded();
      await ask.button('Decline').click({ timeout: 5000 });
      const company = await start({ ...size, on: false });
      await link(company.page, phone ? 'device' : 'owner', OWN);
      await company.open();
      await company.button(shownAs(OWN)).locator('img').waitFor({ timeout: 5000 });
      await look(company, 'company-code');
      await company.button(shownAs(OWN)).click();
      await company.page.getByRole('img', { name: 'QR code of Device code' }).waitFor({ timeout: 5000 });
      await look(company, 'company-code-large');
      await company.popover.getByText(grouped(OWN), { exact: true }).scrollIntoViewIfNeeded();
      await company.button('Copy Device code').scrollIntoViewIfNeeded();
      await company.button('Copy Device code').click({ timeout: 5000 });
      await company.page.getByRole('status').filter({ hasText: 'Copied' }).waitFor({ timeout: 5000 });
      const first = await start({ ...size, mine: none('ask', { companies: 5 }) });
      await first.open();
      await first.see('Is this your first device?');
      await look(first, 'first');
      await first.button('No, connect it to my other device').click();
      await first.see(/Every device of that My ID/);
      await look(first, 'type');
    }
  });
});

function viewportOf(page) { return page.viewportSize(); }
/** The focus comes a frame after the view is drawn: it is given a moment, no press. */
async function hasFocus(field, what) {
  await field.waitFor({ timeout: 5000 });
  assert.equal(await field.evaluate(async (el) => {
    for (let round = 0; el !== document.activeElement && round < 40; round += 1) await new Promise((done) => { setTimeout(done, 50); });
    return el === document.activeElement;
  }), true, what);
}
/** The same by what has it: its label, else its words. */
async function focusIs(page, wanted, what) {
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '');
  const there = (now) => (typeof wanted === 'string' ? now === wanted : wanted.test(now));
  for (let round = 0; round < 40 && !there(await focused()); round += 1) await page.waitForTimeout(50);
  const now = await focused();
  assert.ok(there(now), `${what}: ${wanted}, not ${now}`);
}
