// Friends, from the first tap to the last word (shared/model/friends.ts): the real People screen in two real pages, the Android
// home without a company at 360 px and a PC's window, joined by a stand-in for both engines. It carries what one page asks to the
// other as the engines do, so the digits, the lines and a whole call with its sound go the way they go between two people.
// The phone's answers come over the app's port, the PC's over the RPC. Made-up names and numbers.
// SCREENSHOTS=<folder> keeps the pictures, light and dark.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import QRCode from 'qrcode';
import { TERMS_VERSION } from '../../src/shared/model/terms.ts';
import { isPersonNumber } from '../../src/shared/person/proof.ts';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const numberFrom = (eight) => [...'0123456789'].map((last) => eight + last).find((one) => isPersonNumber(one));
const APP = 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36 AutarkAndroid/0.3.77';
const RIGHT = '4816';

/** The switches on, and a claimed port for the My ID door: the page runs on http, not on the app's own address. */
const plugin = {
  name: 'friends-window',
  setup(esbuild) {
    esbuild.onLoad({ filter: /shared[\\/]model[\\/]my-id\.ts$/ }, async ({ path: file }) => ({
      loader: 'ts', contents: (await readFile(file, 'utf8')).replace(/const (MY_ID_ON|HOME_ON|MY_ID_QR_ON)(: boolean)? = (?:true|false)/g, 'const $1: boolean = true'),
    }));
    esbuild.onResolve({ filter: /\/lib\/rpc\.ts$/ }, ({ importer }) => (/my-id[\\/]door\.ts$/.test(importer) ? { path: 'port', namespace: 'my-id' } : undefined));
    esbuild.onLoad({ filter: /^port$/, namespace: 'my-id' }, () => ({ resolveDir: root, contents: `
      import { signal } from '@preact/signals';
      export { rpc } from './src/ui/lib/rpc.ts';
      export const desktopPort = window.isPhone ? undefined : signal(Symbol());
    ` }));
  },
};

const SCRIPT = `
  import { h, render } from 'preact';
  import { ConfirmHost } from './src/ui/lib/dialog.tsx';
  import { isMobile } from './src/ui/lib/platform.ts';
  import { rpc } from './src/ui/lib/rpc.ts';
  import { settings } from './src/ui/lib/store.ts';
  import { toasts } from './src/ui/lib/toasts.ts';
  import { startNativePort } from './src/ui/pwa/native-port.ts';
  import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
  import { startPhoneHome } from './src/ui/onboarding/PhoneHome.tsx';
  import { FriendsLayer } from './src/ui/shell/friends/FriendsLayer.tsx';
  import { ProfileButton } from './src/ui/shell/ProfileMenu.tsx';
  window.toastWords = () => toasts.value.map((one) => one.title);
  const open = window.RTCPeerConnection; // what still holds the network or the microphone at the end
  window.peers = [];
  window.RTCPeerConnection = class extends open { constructor(...given) { super(...given); window.peers.push(this); } };
  const media = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.mics = [];
  navigator.mediaDevices.getUserMedia = async (wanted) => {
    if (window.noMic) throw new DOMException('no', 'NotAllowedError');
    const stream = await media(wanted);
    window.mics.push(...stream.getTracks());
    return stream;
  };
  if (window.isPhone) {
    isMobile.value = true;
    startNativePort(); startPhoneShell(); startPhoneHome();
    window.phonePort();
  } else {
    const heard = {};
    rpc.on = (event, fn) => { (heard[event] ??= new Set()).add(fn); return () => heard[event].delete(fn); };
    window.hear = (event, data) => { for (const fn of heard[event] ?? []) fn(data); };
    rpc.call = async (method, params) => {
      if (method.startsWith('myId.')) {
        const answer = await window.engine(method.slice(5), params ?? {});
        if (answer.error) throw new Error(answer.error);
        return answer.result;
      }
      return { 'companies.list': { companies: [] }, 'devices.list': [], 'remote.state': { self: { ceo: true }, hosts: [], incoming: [] }, 'remote.relay': { status: 'connected' }, 'companies.offers': { offers: [] } }[method] ?? {};
    };
    settings.value = { profile: { name: window.myName, company: 'Harbor Lab' } };
    rpc.status.value = 'open';
    render(h('div', { style: 'position:fixed;inset:0;display:grid;grid-template-columns:240px 1fr;background:var(--bg)' },
      h('nav', { style: 'display:flex;align-items:end;padding:12px;border-right:1px solid var(--border)' }, h(ProfileButton, {})),
      h('main', { style: 'padding:24px' }, h('button', {}, 'The work behind it')),
      h(FriendsLayer, { busy: () => window.inCall === true }), h(ConfirmHost, {})), document.getElementById('app'));
  }
`;

/** Runs in the page before its script: the bridge of the PC's window, or the Android app at the other end of the port. */
function setUp({ phone, name, terms }) {
  window.isPhone = phone;
  window.myName = name;
  if (!phone) { window.workforce = { connect() {}, platform: 'win32', files: { pickFolder: async () => undefined }, armMedia: async () => {}, openExternal: (url) => { (window.opened ??= []).push(url); } }; return; }
  const look = () => ({ users: [{ slot: 0, name }], slot: 0, picking: false, adding: false, returnMenu: false, creating: false, paired: false, accepted: terms, app: '0.3.77', own: true, name });
  window.phonePort = () => {
    const { port1, port2 } = new MessageChannel();
    const send = (message) => port1.postMessage(JSON.stringify(message));
    window.told = [];
    window.hear = (event, data) => send(event === 'myId.friends' ? { t: event, state: data } : { t: event, ...data });
    port1.onmessage = async ({ data }) => {
      const message = JSON.parse(data);
      window.told.push(message);
      if (message.t === 'home') send({ t: 'home', id: message.id, result: message.call === 'look' || message.call === 'menu' ? look() : {} });
      else if (message.t === 'myId') send({ t: 'myId', id: message.id, ...await window.engine(message.call, message.params ?? {}) });
      else if (message.t === 'offers') send({ t: 'offers', list: [] });
      else if (message.t === 'usage' || message.t === 'beta') send({ t: message.t, on: false });
    };
    window.postMessage('autark-port', location.origin, [port2]);
    send({ t: 'status', connected: false, offers: true, myId: true, myIdFour: true, myIdFriends: true, home: true });
  };
}

/** Both engines in one: what each person has, and the way between them. `apart`: nothing arrives. */
class Engines {
  apart = false; deaf = false; lose = null; ringHeld = null;
  constructor(qr) { this.qr = qr; this.people = {}; }
  person(key, name, number, kind) {
    return this.people[key] = { key, id: `k-${key}`, name, number, kind, friends: [], lines: {}, adding: undefined, asking: undefined, added: undefined, calls: [] };
  }
  other(who) { return Object.values(this.people).find((one) => one !== who); }
  state(who) {
    const { number, friends, lines, adding, asking, added } = who;
    return { is: 'in', number, adding, asking, added, friends: friends.map((friend) => {
      const all = lines[friend.id] ?? [];
      const last = all.at(-1);
      const unread = all.filter((line) => !line.mine && !line.seen).length;
      return { ...friend, ...(last ? { last: { at: last.at, text: last.text, ...(last.mine ? { mine: true } : {}) } } : {}), ...(unread ? { unread } : {}) };
    }) };
  }
  async tell(who, event, data) { await who.page.evaluate(([name, value]) => window.hear(name, value), [event, data]); }
  changed(who) { return this.tell(who, 'myId.friends', this.state(who)); }
  async join(asker, asked) {
    const now = Date.now();
    asker.adding = undefined; asked.asking = undefined;
    asker.friends.push({ id: asked.id, name: asked.name }); asked.friends.push({ id: asker.id, name: asker.name });
    asker.added = { id: asked.id, name: asked.name, at: now }; asked.added = { id: asker.id, name: asker.name };
    delete asker.added.at;
    await this.changed(asker); await this.changed(asked);
  }
  deliver(who) { // every line of this person that waited has arrived
    const to = this.other(who);
    for (const line of who.lines[to.id] ?? []) if (line.mine && !line.got) { line.got = true; (to.lines[who.id] ??= []).push({ id: line.id, at: line.at, text: line.text }); }
    return Promise.all([this.tell(who, 'myId.friendLine', { id: to.id }), this.changed(who), this.tell(to, 'myId.friendLine', { id: who.id }), this.changed(to)]);
  }
  async ask(who, call, params) {
    const to = this.other(who);
    if (this.lose === call) { this.lose = null; throw new Error('Could not reach the engine'); }
    switch (call) {
      case 'get': return { is: 'in', number: who.number, home: { name: who.name }, companies: 0, news: [], devices: [{ key: `d-${who.key}`, name: who.kind, kind: who.kind, here: true }] };
      case 'companies': return who.kind === 'phone' ? { rows: [], older: [], loads: [] } : [];
      case 'loads': return { loads: [], waiting: [] };
      case 'qr': return null;
      case 'making': return { idle: true };
      case 'friends': return this.state(who);
      case 'friendAdd':
        if (params.number === who.number) who.adding = { until: Date.now(), stop: 'own' };
        else if (params.number !== to.number || this.deaf) { who.adding = { until: Date.now() + 300_000 }; setTimeout(() => { who.adding = { until: Date.now(), stop: 'silent' }; void this.changed(who); }, 400); }
        else { const until = Date.now() + 300_000; who.adding = { digits: RIGHT, until }; to.asking = { until, left: undefined }; await this.changed(to); }
        return this.state(who);
      case 'friendScan': await this.join(who, to); return this.state(who);
      case 'friendStop': if (to.asking) { to.asking = undefined; await this.changed(to); } who.adding = undefined; who.added = undefined; return this.state(who);
      case 'friendEnter': {
        if (!who.asking) return { no: 'ended' };
        if (params.digits === RIGHT) { const { name } = to; setTimeout(() => void this.join(to, who), 20); return { ok: true, name }; }
        const left = (who.asking.left ?? 3) - 1;
        who.asking = { ...who.asking, left };
        if (!left) { who.asking = undefined; to.adding = { until: Date.now(), stop: 'wrong' }; await this.changed(to); }
        await this.changed(who);
        return { no: 'wrong', left };
      }
      case 'friendNo': who.asking = undefined; to.adding = { until: Date.now(), stop: 'declined' }; await this.changed(to); return this.state(who);
      case 'friendTap': if (params.yes) await this.join(to, who); else who.asking = undefined; return this.state(who);
      case 'friendCode': return { url: 'https://example.test/friend#made-up', qrDataUrl: this.qr, until: Date.now() + 300_000 };
      case 'friendChat': {
        const all = (who.lines[params.id] ?? []).map(({ seen: _seen, ...line }) => line);
        const end = params.before ? all.findIndex((line) => line.id === params.before) : all.length;
        return { lines: all.slice(Math.max(0, end - 30), end), ...(end > 30 ? { more: true } : {}) };
      }
      case 'friendSend': {
        const line = { id: params.line, at: Date.now(), text: params.text, mine: true };
        const all = who.lines[params.id] ??= [];
        if (!all.some((one) => one.id === line.id)) all.push(line);
        if (!this.apart) setTimeout(() => void this.deliver(who), 30);
        return line;
      }
      case 'friendRead': for (const line of who.lines[params.id] ?? []) line.seen = true; await this.changed(who); return {};
      case 'friendRemove':
        who.friends = []; to.friends = []; who.lines = {};
        await this.changed(to);
        return this.state(who);
      case 'friendCall': {
        who.calls.push(params);
        const { id: _id, to: _to, ...step } = params;
        const sdp = this.block && step.sdp ? step.sdp.split('\r\n').filter((line) => !line.startsWith('a=candidate')).join('\r\n') : step.sdp;
        if (!this.apart) setTimeout(() => void this.tell(to, 'myId.friendCall', { ...step, ...(sdp ? { sdp } : {}), id: who.id, name: who.name, device: `d-${who.key}` }), 10);
        return {};
      }
      default: return {};
    }
  }
}

test('a friend by My ID, on a phone without a company and on a PC', { timeout: 300_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({ plugins: [plugin], stdin: { resolveDir: root, contents: SCRIPT } });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });
  const engines = new Engines(await QRCode.toDataURL('https://example.test/friend#made-up', { margin: 1, width: 480 }));
  const contexts = [];
  t.after(() => Promise.all(contexts.map((context) => context.close())));

  const start = async (who) => {
    const phone = who.kind === 'phone';
    const context = await browser.newContext(phone
      ? { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: APP }
      : { viewport: { width: 1180, height: 760 }, deviceScaleFactor: 1.5 });
    contexts.push(context);
    await context.grantPermissions(['microphone', 'clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1' });
    const page = who.page = await context.newPage();
    await page.route('**/*', (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/test.js') return route.fulfill({ contentType: 'application/javascript', body: script.text });
      if (pathname === '/test.css') return route.fulfill({ contentType: 'text/css', body: style.text });
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(pathname)?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/test.css"><script defer src="/test.js"></script><body><div id="app"></div></body></html>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
    await page.exposeFunction('engine', async (call, params) => {
      try { return { result: await engines.ask(who, call, params) }; } catch (error) { return { error: error.message }; }
    });
    await page.addInitScript(setUp, { phone, name: who.name, terms: TERMS_VERSION });
    await page.goto(`http://127.0.0.1${phone ? '/?home' : '/'}`);
    const shows = async (what, gone = false) => {
      const wanted = typeof what === 'string' ? page.getByText(what, { exact: true }).filter({ visible: true }).first() : what;
      await wanted.waitFor({ timeout: 10_000, state: gone ? 'hidden' : 'visible' }).catch(async (error) => {
        const text = await page.evaluate(() => document.body.innerText.slice(0, 700));
        const more = await page.evaluate(() => [window.toastWords(), window.peers.map((one) => [one.connectionState, one.iceConnectionState]), window.mics.map((one) => one.readyState)]);
        throw new Error([`${who.name}: ${error.message}`, `The page shows: ${JSON.stringify(text)}`, JSON.stringify(more), ...both.map((one) => one.who.calls.map((step) => `${step.do} ${step.why ?? ''} ${step.sdp?.length ?? ''}`).join(', ')), ...errors].join('\n'));
      });
    };
    const button = (label) => page.getByRole('button', { name: label, exact: true });
    return {
      who, page, errors, shows, button, gone: (what) => shows(what, true),
      layer: page.locator('.friends-layer'),
      menu: async () => {
        if (!phone) await page.getByRole('button', { name: /^Profile menu/ }).click();
        await page.getByRole('menuitem', { name: /^People/ }).click();
        await shows(page.getByRole('dialog', { name: 'People' }));
      },
      back: () => (phone ? page.evaluate(() => window.autarkBack()) : page.keyboard.press('Escape')),
      /** Nothing past the edge, every button of the layer free and named. */
      sound: async (where) => {
        assert.deepEqual(errors, [], where);
        assert.deepEqual(await page.evaluate(() => ({
          past: document.documentElement.scrollWidth > innerWidth,
          bad: [...document.querySelectorAll('.friends-layer button, .friend-request button, .incoming-call button')].filter((one) => {
            const { left, top, width, height } = one.getBoundingClientRect();
            if (!width || top < 0 || top > innerHeight) return false;
            const at = document.elementFromPoint(left + width / 2, Math.min(top + height / 2, innerHeight - 1));
            return !(one.getAttribute('aria-label') || one.textContent.trim()) || !one.contains(at);
          }).map((one) => one.getAttribute('aria-label') ?? one.textContent),
        })), { past: false, bad: [] }, where);
      },
      shoot: async (file) => {
        if (!shots) return;
        for (const theme of ['light', 'dark']) {
          await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
          await page.waitForTimeout(250);
          const take = () => page.screenshot({ path: path.join(shots, `${file}-${who.kind}-${theme}.png`) });
        await take().catch(take); // a tight PC can miss one
        }
      },
    };
  };

  const mia = await start(engines.person('mia', 'Mia Sommer', numberFrom('48291307'), 'phone'));
  const ben = await start(engines.person('ben', 'Ben Winter', numberFrom('73150264'), 'pc'));
  const both = [mia, ben];
  const sound = async (where) => { for (const one of both) await one.sound(where); };
  const field = (one) => one.page.getByRole('textbox', { name: 'Their My ID' });
  const type = async (one, digits) => { await one.page.getByRole('textbox', { name: 'The 4 digits on their screen' }).fill(digits); };

  await t.test('from the menu to an empty People, and Back', async () => {
    await mia.shows(mia.page.locator('[data-phone-home="home"]'));
    await mia.shoot('01-menu');
    await mia.menu(); await ben.menu();
    await mia.shows('No friends here yet');
    await sound('empty');
    await mia.shoot('02-empty'); await ben.shoot('02-empty');
    assert.equal(await mia.back(), true);
    await mia.gone(mia.layer);
    await ben.back();
    await ben.gone(ben.layer);
    await mia.menu();
  });

  await t.test('a number nobody answers', async () => {
    await mia.button('Add by My ID').click();
    await field(mia).fill('123');
    await sound('add');
    await mia.shoot('03-add');
    await field(mia).fill(numberFrom('55500012'));
    await mia.button('Add').click();
    await mia.shows('Nothing answered. Ask them to open Autark and check the number.');
    await mia.sound('silent');
    await mia.shoot('04-silent');
    await mia.button('Try again').click();
  });

  await t.test('digits: wrong three times, then the code; then right', async () => {
    const ask = async () => { await field(mia).fill(ben.who.number); await mia.button('Add').click(); };
    await ask();
    await mia.shows('Tell your friend these 4 digits');
    await ben.shows(ben.page.getByRole('alertdialog', { name: 'Somebody wants to be your friend' }));
    await sound('digits');
    await mia.shoot('05-digits'); await ben.shoot('05-request');
    await ben.button('Open').click();
    await ben.shoot('06-enter');
    await type(ben, '1111');
    await ben.shows(ben.page.getByText('That did not match. Ask them for the digits again. 2 tries left.').first());
    await ben.shoot('07-wrong');
    await type(ben, '2222');
    await ben.shows(ben.page.getByText('1 try left', { exact: false }).first());
    await type(ben, '3333');
    await ben.shows(ben.page.getByText('That did not match three times. Show them your code to scan instead.').first());
    await mia.shows(mia.page.getByText('The digits did not match three times. Scan their code instead.').first());
    await sound('three times');
    await mia.shoot('08-three'); await ben.shoot('08-three');
    await ben.button('Show my code').first().click();
    await ben.shows(ben.page.getByRole('img').first());
    await ben.sound('code');
    await ben.shoot('09-code');
    await ben.back();
    await mia.back();
    await mia.button('Add by My ID').click();
    await ask();
    await ben.button('Open').click();
    await type(ben, RIGHT);
    await ben.shows(ben.page.getByText('Mia Sommer was added.').first());
    await mia.shows(mia.page.getByText('Ben Winter was added.').first());
    await sound('added');
    await mia.shoot('10-added'); await ben.shoot('10-added');
  });

  await t.test('lines: the clock until they are there, unread, a link, one that did not go', async () => {
    await ben.button('Done').click();
    await ben.button('Close').click();
    await mia.button('Write to Ben Winter').click();
    const mine = mia.page.getByRole('textbox', { name: 'Write to Ben Winter' });
    await mia.shows('Write the first line to Ben Winter.');
    engines.apart = true;
    await mine.fill('Hi Ben, are you <b>there</b>?\nLook at https://example.test/plan and tell me.');
    await mia.button('Send').click();
    await mia.shows(mia.layer.getByText('On its way').first());
    assert.equal(await mine.inputValue(), '');
    await mia.sound('clock');
    await mia.shoot('11-clock');
    engines.apart = false;
    await engines.deliver(mia.who);
    await mia.gone(mia.layer.getByText('On its way').first());
    await ben.shows(ben.page.getByRole('button', { name: 'Profile menu, People: 1 new' }));
    await ben.shoot('12-unread-dot');
    await ben.page.getByRole('button', { name: /^Profile menu/ }).click();
    await ben.shows(ben.page.getByRole('menuitem', { name: /^People/ }));
    await ben.shoot('12-unread-menu');
    await ben.page.getByRole('menuitem', { name: /^People/ }).click();
    await ben.shows(ben.layer.getByText('Mia Sommer').first());
    await ben.shoot('13-list');
    await ben.layer.getByRole('button', { name: /Mia Sommer/ }).first().click();
    await ben.shows(ben.layer.getByText('<b>there</b>', { exact: false }));
    await ben.shows(ben.page.getByRole('button', { name: 'Profile menu', exact: true }));
    const theirs = ben.page.getByRole('textbox', { name: 'Write to Mia Sommer' });
    engines.lose = 'friendSend';
    await theirs.fill('Yes! One minute.');
    await theirs.press('Enter');
    await ben.shows(ben.layer.getByText('Not sent. Try again').first());
    await ben.shoot('14-not-sent');
    await ben.button('Not sent. Try again').click();
    await mia.shows(mia.layer.getByText('Yes! One minute.'));
    assert.equal(ben.who.lines[mia.who.id].filter((line) => line.mine).length, 1, 'one line, however often it is sent');
    for (let i = 0; i < 70; i++) ben.who.lines[mia.who.id].unshift({ id: `old-${i}`, at: Date.now() - 86_400_000 - i * 60_000, text: `An older line ${i}`, seen: true, ...(i % 3 ? {} : { mine: true, got: true }) });
    await engines.tell(ben.who, 'myId.friendLine', { id: mia.who.id });
    await ben.shows(ben.button('Older messages'));
    const oldest = await ben.layer.locator('.friend-lines .friend-text').first().innerText();
    const reading = ben.layer.getByText(oldest, { exact: true });
    await ben.button('Older messages').scrollIntoViewIfNeeded();
    const stood = (await reading.boundingBox()).y;
    await ben.button('Older messages').click();
    await ben.shows(ben.layer.getByText('An older line 40', { exact: true }));
    const stands = (await reading.boundingBox()).y;
    assert.ok(Math.abs(stands - stood) < 60, `the line being read stays: ${stood} → ${stands}`);
    await sound('chat');
    await mia.page.setViewportSize({ width: 360, height: 400 }); // the keyboard is open
    await mine.fill('A long answer that needs more than one line of the field, because there is so much to tell today.');
    await mia.sound('keyboard');
    await mia.shows(mia.button('Send'));
    await mia.shoot('15-keyboard');
    await mia.page.setViewportSize({ width: 360, height: 740 });
    await mine.fill('');
    await mia.shoot('16-chat'); await ben.shoot('16-chat');
  });

  await t.test('a call with its sound, and the microphone free after it', async () => {
    await mia.button('Call Ben Winter').click();
    await ben.shows(ben.page.getByRole('alertdialog', { name: /Mia Sommer/ }));
    await sound('ring');
    await mia.shoot('17-calling'); await ben.shoot('17-ring');
    await ben.button('Accept').click();
    for (const one of both) await one.shows(one.page.getByText(/^0:0[1-9]$/).first());
    await sound('talk');
    await mia.shoot('18-talk'); await ben.shoot('18-talk');
    for (const one of both) {
      await one.page.waitForFunction(async () => { let bytes = 0; for (const got of (await window.peers.at(-1).getStats()).values()) if (got.type === 'inbound-rtp') bytes += got.bytesReceived; return bytes > 500; }, undefined, { timeout: 10_000 });
      assert.equal(await one.page.evaluate(() => window.mics.some((track) => track.readyState === 'live')), true);
    }
    await mia.back(); // the call goes on outside the chat
    await mia.back();
    await mia.shows(mia.page.locator('.friend-call'));
    await mia.sound('outside');
    await mia.shoot('19-outside');
    await mia.button('Hang up').click();
    for (const one of both) {
      await one.gone(one.page.getByText(/^0:\d\d$/).first());
      assert.deepEqual(await one.page.evaluate(() => [window.mics.some((track) => track.readyState === 'live'), window.peers.some((peer) => peer.connectionState !== 'closed')]), [false, false]);
    }
    assert.deepEqual(await mia.page.evaluate(() => window.told.filter((one) => one.t === 'myId.friendTalk').map((one) => one.on)), [true, false]);
  });

  await t.test('declined, busy, no microphone, not reachable networks', async () => {
    await ben.button('Call Mia Sommer').click();
    await mia.shows(mia.page.getByRole('alertdialog', { name: /Ben Winter/ })); // over the menu, with People closed
    await mia.sound('ring on the menu');
    await mia.shoot('20-ring');
    await mia.button('Decline').click();
    await ben.shows(ben.page.getByText('Mia Sommer declined.').first());
    await ben.shoot('21-declined');

    await ben.page.evaluate(() => { window.inCall = true; });
    await mia.menu();
    await mia.layer.getByRole('button', { name: /Ben Winter/ }).first().click();
    await mia.button('Call Ben Winter').click();
    await mia.shows(mia.page.getByText('Busy in another call').first());
    await mia.shoot('22-busy');
    await ben.page.evaluate(() => { window.inCall = false; });

    engines.block = true;
    await mia.page.waitForTimeout(5_000); // the last call's word is gone
    await mia.button('Call Ben Winter').click();
    await ben.button('Accept').click();
    await ben.shows(ben.page.getByText('Connecting…').first());
    for (const one of both) await one.page.getByText('Your two networks block a direct call. Use Wi-Fi or switch on a PC.').first().waitFor({ timeout: 40_000 });
    await sound('blocked');
    await mia.shoot('23-blocked'); await ben.shoot('23-blocked');
    engines.block = false;
    for (const one of both) assert.equal(await one.page.evaluate(() => window.mics.some((track) => track.readyState === 'live')), false);
  });

  await t.test('removed in a call: asked once, the call ends for both, gone on both sides', async () => {
    await mia.page.waitForTimeout(6_500); // the last call's word is gone
    await mia.button('Call Ben Winter').click();
    await ben.button('Accept').click();
    for (const one of both) await one.shows(one.page.getByText(/^0:0[1-9]$/).first());
    await mia.button('Remove friend').click();
    await mia.shows('Remove Ben Winter?');
    await mia.shoot('24-remove');
    engines.lose = 'friendRemove';
    await mia.button('Remove').click();
    await ben.shows(ben.page.getByText('Call ended').first()); // a plain end, not a word about the friend
    for (const one of both) assert.equal(await one.page.evaluate(() => window.mics.some((track) => track.readyState === 'live')), false);
    await mia.shows(mia.page.getByText('Could not reach the engine').first()); // said over the open chat
    await mia.shoot('25-not-removed');
    await mia.button('Remove friend').click();
    await mia.button('Remove').click();
    await mia.shows('No friends here yet');
    await ben.shows('No friends here yet');
    await sound('removed');
  });

  await t.test('a scanned code: no digits at all', async () => {
    await mia.button('Add by My ID').click();
    await mia.button('Scan their code').click();
    await mia.shows(mia.page.getByText('Ben Winter was added.').first());
    await mia.sound('scanned');
  });
});
