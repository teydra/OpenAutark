// The first start on a device without a company: the real window (Shell.tsx) with its real styles in a real renderer, and a
// stand-in that plays the runtime. What it holds: the terms come first, then "Who uses this device?", then the name or the
// connection to the other device, then the user's menu without a company; no rail, chats or pane on the way; Back returns
// and keeps what was typed; a start in the middle opens the same screen again; Settings opens from the menu with the pages
// that need no company and closes to it; "New company" leads to the AI card and Back to the menu, the last card asks for no
// user name again; an open request to join holds a second company back; with homes off today's first card stands there.
// Both switches are turned on in the page only. Made-up names and numbers.
// SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { defaultSettings } from '../../src/runtime/settings/defaults.ts';
import { validRemoteId } from '../../src/shared/model/remote.ts';
import { isPersonNumber } from '../../src/shared/person/proof.ts';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const NUMBER = [...'0123456789'].map((last) => `48291307${last}`).find((one) => isPersonNumber(one));
/** A number that can be a company's and is nobody's My ID. */
const COMPANY_ID = Array.from({ length: 200 }, (_, more) => String(482913000 + more)).find((one) => validRemoteId(one) && !isPersonNumber(one));
const base = { devices: [], companies: 0, news: [] };
const nobody = (home = {}) => ({ ...base, is: 'ask', home });
const alex = { ...base, is: 'in', number: NUMBER, home: { name: 'Alex Berger' }, devices: [{ key: 'k-here', name: 'New PC', kind: 'pc', here: true }] };

/** Runs in the page before the app's script: the bridge of the PC window and the stand-in's memory. */
function setUp(company) {
  window.workforce = { connect() {}, platform: 'win32', files: { pickFolder: async () => undefined }, ...(company ? { holdsCompany: true } : {}) };
  window.rpcCalls = [];
  window.refuse = {}; // method → the error it answers with, once
  window.down = []; // methods that fail until they are taken out
  window.held = {}; // method → let the waiting call go on; put there as true, it waits
  window.slow = []; // methods whose every call stays open until the test answers it: out[method][n].done(value) or .fail(text)
  window.out = {};
}

/** The test page runs on http, not on the Electron app's origin: the My ID door gets the claimed port it would have there. */
const port = {
  name: 'port',
  setup(esbuild) {
    esbuild.onResolve({ filter: /\/lib\/rpc\.ts$/ }, ({ importer }) => (/my-id[\\/]door\.ts$/.test(importer) ? { path: 'port', namespace: 'port' } : undefined));
    esbuild.onLoad({ filter: /.*/, namespace: 'port' }, () => ({ resolveDir: root, contents: `
      import { signal } from '@preact/signals';
      export { rpc } from './src/ui/lib/rpc.ts';
      export const desktopPort = window.testPort = signal(Symbol());
    ` }));
  },
};

test('the first start asks for the user, then shows the menu without a company', { timeout: 300_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
    external: ['mermaid', 'onnxruntime-web', 'pdfjs-dist'], // loaded only on use, never here: with them each case reads 18 MB first
  });
  const { outputFiles: [script] } = await bundle({ plugins: [port], stdin: { resolveDir: root, contents: `
    import { h, render } from 'preact';
    import { userHomes } from './src/shared/model/my-id.ts';
    import { isMobile } from './src/ui/lib/platform.ts';
    import { navigate, route, startRouter } from './src/ui/lib/router.ts';
    import { rpc } from './src/ui/lib/rpc.ts';
    import { paletteOpen } from './src/ui/lib/shell-state.ts';
    import { loaded, settings } from './src/ui/lib/store.ts';
    import { Shell } from './src/ui/shell/Shell.tsx';
    import { myIdOn } from './src/ui/shell/my-id/door.ts';
    const heard = {};
    const say = (event, data) => { for (const fn of heard[event] ?? []) fn(data); };
    const merged = (one, two) => (two && typeof two === 'object' && !Array.isArray(two) ? { ...one, ...Object.fromEntries(Object.entries(two).map(([key, value]) => [key, merged(one?.[key], value)])) } : two);
    const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
    rpc.on = (event, fn) => { (heard[event] ??= new Set()).add(fn); return () => heard[event].delete(fn); };
    const remoteState = () => ({ self: { ceo: true }, hosts: [], incoming: [], ...(window.outgoing ? { outgoing: window.outgoing } : {}), ...(window.starting ? { starting: true } : {}) });
    rpc.call = async (method, params) => {
      window.rpcCalls.push({ method, params: copy(params) });
      if (window.refuse[method]) { const error = window.refuse[method]; delete window.refuse[method]; throw new Error(error); }
      if (window.slow.includes(method)) return copy(await new Promise((done, fail) => { (window.out[method] ??= []).push({ done, fail: (text) => fail(new Error(text)) }); }));
      if (window.down.includes(method)) throw new Error('no answer');
      if (window.held[method]) await new Promise((done) => { window.held[method] = () => { delete window.held[method]; done(); }; });
      switch (method) {
        case 'terms.state': return { accepted: window.accepted };
        case 'terms.accept': window.accepted = true; return { accepted: true };
        case 'settings.get': return copy(settings.peek());
        case 'settings.update': return merged(copy(settings.peek()), params);
        case 'companies.list': return { companies: [{ id: null, label: '', folder: 'workspace', current: true, role: 'owner', linkedPcs: [], profile: { id: 'p-me', name: settings.peek().profile.name } }] };
        case 'companies.offers': return { offers: [] };
        case 'remote.state': return remoteState();
        case 'remote.cancel': window.outgoing = undefined; say('remote.updated', remoteState()); return { ok: true };
        case 'remote.relay': return { status: 'connected' };
        case 'accounts.detect': return { clis: ['codex', 'claude'].map((provider) => ({ provider })), localServers: [], envKeys: [] };
        case 'myId.get': return copy(window.mine);
        case 'myId.newUser':
          window.mine = { ...window.after, home: { name: params.name } };
          settings.value = merged(copy(settings.peek()), { profile: { name: params.name } });
          return copy(window.mine);
        case 'myId.connect': window.mine = { ...window.mine, home: { begin: 'connect' }, joining: { digits: '48', until: Date.now() + 300_000 } }; return copy(window.mine);
        case 'myId.cancel': window.mine = { ...window.mine, home: window.mine.home.name ? { name: window.mine.home.name } : {}, joining: undefined }; return copy(window.mine);
        case 'myId.qr': return null;
        case 'myId.companies': return [];
        case 'myId.friends': return { is: window.mine.home.name ? 'in' : 'no', friends: [] };
        case 'myId.loads': return { loads: [], waiting: [] };
        case 'agents.activity': case 'calendar.sources': return [];
        case 'calls.live': case 'calls.recent': return { calls: [] };
        default: return /(?:^|\\.)list$/.test(method) ? [] : { ok: true };
      }
    };
    window.put = (patch) => { window.mine = { ...window.mine, ...patch }; say('myId.updated', { at: Date.now() }); };
    window.asks = (out) => { window.outgoing = out; say('remote.updated', remoteState()); };
    window.app = { navigate, route, settings, paletteOpen };
    window.show = (given) => {
      Object.assign(window, { mine: given.mine, after: given.after, accepted: given.accepted, down: given.down, slow: given.slow, starting: given.starting, held: Object.fromEntries(given.held.map((method) => [method, true])) });
      userHomes.on = given.on;
      myIdOn.value = given.on;
      isMobile.value = given.narrow;
      settings.value = given.settings;
      loaded.value = given.loaded;
      rpc.status.value = 'open';
      startRouter();
      navigate({ view: 'tasks' });
      render(h(Shell, {}), document.getElementById('app'));
    };
  ` } });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  const start = async (test, { mine = nobody(), on = true, accepted = true, name = '', step = 'tour', width = 1100, height = 760, down = [], held = [], slow = [], starting = false, unset = false, company = false, loaded = true } = {}) => {
    const context = await browser.newContext({ viewport: { width, height } });
    test.after(() => context.close());
    const page = await context.newPage();
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) } : { contentType: 'text/html', body: '<!doctype html><body><div id="app"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
    await page.clock.install(); // it runs on as usual; a test can jump ahead
    await page.addInitScript(setUp, company);
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    const settings = defaultSettings();
    settings.profile = { ...settings.profile, name, company: '' };
    settings.onboarding = { ...settings.onboarding, step };
    await page.evaluate((given) => { document.documentElement.dataset.theme = 'light'; window.show(given); }, { mine, after: alex, on, accepted, settings: unset ? null : settings, narrow: width < 700, down, held, slow, starting, loaded });
    /** Waits for it; when it does not come, the message says what the page shows and which errors it had. */
    const shows = (wanted) => wanted.waitFor({ timeout: 10_000 }).catch(async (error) => {
      const text = await page.evaluate(() => document.body.innerText.slice(0, 600));
      throw new Error([error.message, 'The page shows: ' + JSON.stringify(text), ...errors].join('\n'));
    });
    const card = (id) => page.locator(`#${id}, [data-card="${id}"], section[aria-labelledby="${id}-title"]`).first();
    return {
      page, errors, card, settings,
      /** The time a question gets is over. */
      late: () => page.clock.fastForward(11_000),
      /** Waits until so many calls of a slow method are open, then answers one of them. */
      asked: (method, times) => page.waitForFunction(([name, wanted]) => window.out[name]?.length >= wanted, [method, times], { timeout: 5000 }),
      answer: (method, at, value) => page.evaluate(async ([name, one, given]) => { window.out[name][one].done(given); await new Promise((done) => setTimeout(done, 50)); }, [method, at, value]),
      fail: (method, at, words) => page.evaluate(async ([name, one, given]) => { window.out[name][one].fail(given); await new Promise((done) => setTimeout(done, 50)); }, [method, at, words]),
      button: (label) => page.getByRole('button', { name: label }),
      item: (label) => page.getByRole('menuitem', { name: label }),
      title: (words) => shows(page.getByRole('heading', { name: words, exact: true })),
      menu: () => shows(page.locator('.home-menu')),
      works: () => page.evaluate(() => { window.down = []; }),
      calls: (method) => page.evaluate((wanted) => window.rpcCalls.filter((one) => one.method === wanted).map((one) => one.params), method),
      /** Nothing of a company stands beside the screen, and nothing runs past the window. */
      alone: async (what) => {
        assert.deepEqual(errors, [], what); // an error in the middle of drawing leaves old parts standing: it is the cause, not they
        const seen = await page.evaluate(() => ({
          beside: ['.rail', '.sidebar', '.global-pane', '.mobile-shell', '[data-cell="workspace"]'].filter((one) => document.querySelector(one)),
          past: document.documentElement.scrollWidth > innerWidth,
          narrow: document.querySelector('.app-frame').getBoundingClientRect().width < innerWidth - 2,
          // each button that shows answers a press in its middle: nothing lies over it
          covered: [...document.querySelectorAll('.first-run-column button')].filter((one) => {
            const { left, top, width, height } = one.getBoundingClientRect();
            const [x, y] = [left + width / 2, top + height / 2];
            return width && y > 0 && y < innerHeight && !one.contains(document.elementFromPoint(x, y));
          }).map((one) => one.textContent),
        }));
        assert.deepEqual(seen, { beside: [], past: false, narrow: false, covered: [] }, what);
      },
      shoot: async (file) => {
        if (!shots) return;
        for (const theme of ['light', 'dark']) {
          await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
          await page.waitForTimeout(250);
          await page.screenshot({ path: path.join(shots, `${file}-${theme}.png`) });
        }
        await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      },
    };
  };

  await t.test('terms, the question, the name, the menu', async (test) => {
    const { page, errors, button, item, title, menu, calls, alone, shoot } = await start(test, { accepted: false });
    await title('Before you use Autark');
    assert.equal(await page.getByText('Who uses this device?').count(), 0, 'the terms come before the question');
    await alone('terms');
    await button('Accept and continue').click();
    await title('Who uses this device?');
    await alone('the question');
    await shoot('1-who');
    await button('Create a new user').click();
    await title('Create a new user');
    const name = page.getByRole('textbox', { name: 'Name' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('autocomplete') === 'name', undefined, { timeout: 5000 }); // the name can be typed at once
    assert.equal(await button('Create user').isDisabled(), true, 'no user without a name');
    await name.fill('Alex');
    await button('Back').click();
    await title('Who uses this device?');
    await button('Create a new user').click();
    assert.equal(await name.inputValue(), 'Alex', 'Back keeps what was typed');
    await name.fill('  Alex Berger ');
    await shoot('2-name');
    await page.evaluate(() => { window.refuse['myId.newUser'] = 'disk full'; });
    await name.press('Enter');
    await page.getByText('Could not save. Try again.').waitFor({ timeout: 5000 });
    assert.equal(await name.inputValue(), '  Alex Berger ', 'a failed save loses nothing');
    await name.press('Enter');
    await menu();
    assert.deepEqual((await calls('myId.newUser')).at(-1), { name: 'Alex Berger' });
    await alone('the menu');
    // "No company yet" only once the look on the person's other devices has ended, which takes 6 seconds.
    for (const words of ['Alex Berger', 'No company yet']) await page.locator('.home-menu').getByText(words, { exact: true }).waitFor({ timeout: 15_000 });
    for (const label of [/New company/, /Connect to an existing company/, /Settings/]) assert.equal(await item(label).count(), 1, `${label} stands there once`);
    assert.equal(await page.locator('.home-menu').evaluate((one) => getComputedStyle(one).overflowX), 'clip', 'the line under the user bar ends at the menu’s edge');
    await shoot('3-menu');
    await page.keyboard.press('Escape');
    await menu();
    await page.keyboard.press('Control+k');
    assert.equal(await page.getByRole('dialog').count(), 0, 'no search over a company that is not there');
    assert.deepEqual(errors, []);
  });

  await t.test('the other device: its number, two digits, Back, and the devices come', async (test) => {
    const { page, errors, button, title, menu, calls, alone, shoot } = await start(test);
    await title('Who uses this device?');
    await button('Connect to my other device').click();
    await title('Connect to my other device');
    await page.getByRole('textbox', { name: 'Type My ID' }).fill(NUMBER);
    await button('Connect').last().click();
    await page.getByLabel('Your two numbers').waitFor({ timeout: 5000 });
    await alone('the two numbers');
    await shoot('4-two-numbers');
    assert.equal((await calls('myId.connect'))[0].number, NUMBER);
    await button('Back').click();
    await title('Who uses this device?');
    assert.equal((await calls('myId.cancel')).length, 1, 'Back ends the request');
    await button('Connect to my other device').click();
    await page.getByRole('textbox', { name: 'Type My ID' }).fill(NUMBER);
    await button('Connect').last().click();
    await page.getByLabel('Your two numbers').waitFor({ timeout: 5000 });
    await page.evaluate(() => window.put({ joining: { proved: true } }));
    await page.getByText('Your other device said yes. Connecting… This can take a moment.').waitFor({ timeout: 5000 });
    assert.equal(await button('Back').count(), 0, 'a proved connection cannot be taken back');
    await page.evaluate((state) => window.put({ ...state, joining: undefined }), alex);
    await menu();
    assert.deepEqual(errors, []);
  });

  await t.test('a cancel that failed says so and can be tried again; a Company ID is not a My ID', async (test) => {
    const { page, errors, button, title, calls, works } = await start(test);
    await title('Who uses this device?');
    await button('Connect to my other device').click();
    await page.getByText('On your other device, open your profile and find My ID.').waitFor({ timeout: 5000 });
    const field = page.getByRole('textbox', { name: 'Type My ID' });
    await field.fill(COMPANY_ID);
    await page.getByText('To join a company, create a user first.').waitFor({ timeout: 5000 });
    assert.equal(await button('Connect').last().isDisabled(), true);
    await field.fill(NUMBER);
    await button('Connect').last().click();
    await page.getByLabel('Your two numbers').waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.down = ['myId.cancel']; });
    await button('Back').click();
    await title('Who uses this device?');
    const failed = page.getByText('Could not cancel. Your request to connect may still be open.');
    await failed.waitFor({ timeout: 5000 });
    await works();
    await button('Try again').click();
    await failed.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal((await calls('myId.cancel')).length, 2);
    assert.deepEqual(errors, []);
  });

  for (const [method, words] of [['myId.get', 'who uses the device'], ['terms.state', 'whether the terms are accepted']]) {
    await t.test(`without an answer to ${words} nothing is asked, and Try again asks for it`, async (test) => {
      const { page, errors, button, title, alone, works } = await start(test, { down: [method] });
      await title('Autark could not start here yet');
      await alone('the held start');
      assert.equal(await page.getByText('Who uses this device?').count(), 0);
      await page.keyboard.press('Control+,');
      await title('Autark could not start here yet');
      assert.equal(await page.getByRole('navigation', { name: 'Settings pages' }).count(), 0);
      await works();
      await button('Try again').click();
      await title('Who uses this device?');
      assert.deepEqual(errors, []);
    });
  }

  await t.test('a runtime that comes back is asked again, and what was typed is still there', async (test) => {
    const { page, errors, button, title, calls, alone } = await start(test);
    await title('Who uses this device?');
    await button('Create a new user').click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Alex Berger');
    const before = (await calls('myId.get')).length;
    await page.evaluate(() => { window.testPort.value = null; });
    await page.locator('.first-run-hold').waitFor({ timeout: 5000 });
    await alone('while the runtime is away');
    await page.evaluate(() => { window.testPort.value = Symbol(); });
    await title('Create a new user');
    assert.equal(await page.getByRole('textbox', { name: 'Name' }).inputValue(), 'Alex Berger');
    assert.ok((await calls('myId.get')).length > before);
    assert.deepEqual(errors, []);
  });

  await t.test('slow terms come before the question, and there are no settings before there is a user', async (test) => {
    const { page, errors, title } = await start(test, { accepted: false, held: ['terms.state'] });
    await page.locator('.first-run-hold').waitFor({ timeout: 10_000 });
    assert.equal(await page.getByText('Who uses this device?').count(), 0);
    await page.waitForFunction(() => typeof window.held['terms.state'] === 'function', undefined, { timeout: 5000 });
    await page.evaluate(() => window.held['terms.state']());
    await title('Before you use Autark');
    await page.getByRole('button', { name: 'Accept and continue' }).click();
    await title('Who uses this device?');
    await page.keyboard.press('Control+,');
    await title('Who uses this device?');
    assert.equal(await page.getByRole('navigation', { name: 'Settings pages' }).count(), 0);
    assert.deepEqual(errors, []);
  });

  for (const [begin, words] of [['new', 'Create a new user'], ['connect', 'Connect to my other device']]) {
    await t.test(`a start in the middle opens "${words}" again`, async (test) => {
      const { errors, title, alone } = await start(test, { mine: nobody({ begin }) });
      await title(words);
      await alone(words);
      assert.deepEqual(errors, []);
    });
  }

  await t.test('Settings opens with its list and closes to the menu', async (test) => {
    const { page, errors, item, button, menu, shoot } = await start(test, { mine: alex, name: 'Alex Berger' });
    await menu();
    await page.evaluate(() => { const { settings } = window.app; settings.value = { ...settings.value, preferences: { ...settings.value.preferences, sidebarOpen: false } }; });
    await item(/Settings/).click();
    const pages = page.getByRole('navigation', { name: 'Settings pages' });
    await pages.waitFor({ timeout: 10_000 });
    assert.equal(await pages.getByText('Agents', { exact: true }).count(), 0, 'nothing of a company to set');
    assert.equal(await page.locator('.rail').count(), 0);
    await shoot('5-settings');
    await button('Back to your menu').click();
    await menu();
    assert.deepEqual(errors, []);
  });

  await t.test('in a narrow window the settings are one column: the list, a page, and each Back to where it says', async (test) => {
    const { page, errors, item, button, menu, alone, shoot } = await start(test, { mine: alex, name: 'Alex Berger', width: 420, height: 720 });
    await menu();
    await item(/Settings/).click();
    const pages = page.getByRole('navigation', { name: 'Settings pages' });
    await pages.waitFor({ timeout: 10_000 });
    await alone('the list');
    await shoot('8-narrow-settings');
    await pages.getByRole('button', { name: 'General' }).click();
    await button('All settings').waitFor({ timeout: 10_000 });
    assert.equal(await pages.count(), 0, 'the page has the window to itself');
    await alone('a page');
    await button('All settings').click();
    await pages.waitFor({ timeout: 10_000 });
    await button('Back to your menu').click();
    await menu();
    assert.deepEqual(errors, []);
  });

  await t.test('New company: the AI card, Back to the menu; the last card asks only for the company', async (test) => {
    const { page, errors, item, button, title, menu, alone, shoot } = await start(test, { mine: alex, name: 'Alex Berger' });
    await menu();
    await item(/New company/).click();
    await title('AI');
    await alone('the AI card');
    await button('Back').click();
    await menu();
    await page.evaluate(() => { const { settings } = window.app; settings.value = { ...settings.value, onboarding: { ...settings.value.onboarding, step: 'about' } }; });
    await title('Your new company');
    // exact: the text of "Trust AI" says "in your name" too
    const nameField = page.getByLabel('Your name', { exact: true });
    assert.equal(await nameField.count(), 0, 'the user has a name already');
    const named = (name) => page.evaluate((given) => { const { settings } = window.app; settings.value = { ...settings.value, profile: { ...settings.value.profile, name: given } }; }, name);
    await named('');
    await nameField.waitFor({ timeout: 5000 }); // the look above finds the field where there is one
    await named('Alex Berger');
    await title('Your new company');
    assert.equal(await nameField.count(), 0);
    assert.equal(await button('Start').isDisabled(), true, 'no company without a name');
    await page.getByLabel('Company name').fill('Harbor Lab');
    assert.equal(await button('Start').isDisabled(), false);
    await shoot('6-company');
    assert.deepEqual(errors, []);
  });

  await t.test('while a request to join a company is open, no other company is begun', async (test) => {
    const { page, errors, item, button, title, menu, calls } = await start(test, { mine: alex, name: 'Alex Berger' });
    await menu();
    await page.evaluate(() => window.asks({ status: 'waiting', name: 'Northlight Studio' }));
    await page.getByText('Waiting for the company').waitFor({ timeout: 5000 });
    await item(/New company/).click();
    await page.getByText('You asked to join a company. Cancel that first.').waitFor({ timeout: 5000 });
    await button('Cancel').click();
    await item(/New company/).waitFor({ timeout: 5000 });
    assert.equal((await calls('remote.cancel')).length, 1);
    await item(/New company/).click();
    await title('AI');
    assert.deepEqual(errors, []);
  });

  await t.test('each state of a request to join a company holds "New company" in its own words', async (test) => {
    const { page, errors, item, button, title, menu, works } = await start(test, { mine: alex, name: 'Alex Berger', down: ['remote.state'] });
    const says = (words) => page.locator('.home-menu').getByText(words).waitFor({ timeout: 5000 });
    await menu();
    await says('Autark could not check whether this device is joining a company.');
    assert.equal(await item(/New company/).count(), 0, 'not known yet, so none is begun');
    await works();
    await button('Try again').click();
    await item(/New company/).waitFor({ timeout: 5000 });
    await item(/Connect to an existing company/).click();
    await title('Connect to an existing company');
    await page.getByText('On a device of that company: Company ID under Team, +. Enter it here.').waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.held['remote.connect'] = true; });
    await page.getByRole('textbox', { name: 'Code' }).fill(COMPANY_ID);
    await button('Join').click();
    await button('Back').click();
    await says('Looking for the company');
    await item(/New company/).click();
    await says('Autark is still looking for the company you want to join.');
    assert.equal(await button('Cancel').count(), 0, 'nothing to cancel yet');
    await page.evaluate(() => { window.asks({ status: 'confirm' }); window.held['remote.connect'](); });
    await says('Waiting for your yes');
    await says('You asked to join a company. Cancel that first.');
    await page.evaluate(() => window.asks({ status: 'accepted' }));
    await says('This device is joining the company. It opens in a moment.');
    assert.equal(await button('Cancel').count(), 0);
    assert.equal(await item(/New company/).count(), 0);
    assert.deepEqual(errors, []);
  });

  await t.test('a code that is being looked for is sent once, also after Back; its failure waits in the menu until OK', async (test) => {
    const { page, errors, item, button, title, menu, calls, asked, fail } = await start(test, { mine: alex, name: 'Alex Berger', slow: ['remote.connect'] });
    const inMenu = (words) => page.locator('.home-menu').getByText(words);
    await menu();
    await item(/Connect to an existing company/).click();
    await title('Connect to an existing company');
    const field = page.getByRole('textbox', { name: 'Code' });
    await field.fill(COMPANY_ID);
    await field.press('Enter');
    await field.press('Enter');
    await asked('remote.connect', 1);
    await button('Back').click();
    await inMenu('Looking for the company').waitFor({ timeout: 5000 });
    await item(/Connect to an existing company/).click();
    await page.getByText('Looking for the company').waitFor({ timeout: 5000 });
    assert.equal(await field.evaluate((one) => one.readOnly), true, 'no second code while one is looked for');
    await field.press('Enter');
    assert.equal((await calls('remote.connect')).length, 1);
    await button('Back').click();
    await menu();
    await fail('remote.connect', 0, 'No device of this company answered.');
    const failed = inMenu('Could not connect to the company. No device of this company answered.');
    await failed.waitFor({ timeout: 5000 });
    assert.equal(await item(/New company/).isEnabled(), true, 'nothing is open any more');
    await button('OK').click();
    await failed.waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await t.test('a window that was loaded again knows that a company is being looked for', async (test) => {
    const { page, errors, item, button, title, menu } = await start(test, { mine: alex, name: 'Alex Berger', starting: true });
    await menu();
    await page.locator('.home-menu').getByText('Looking for the company').waitFor({ timeout: 5000 });
    await item(/New company/).click();
    await page.getByText('Autark is still looking for the company you want to join.').waitFor({ timeout: 5000 });
    await item(/Connect to an existing company/).click();
    await title('Connect to an existing company');
    const field = page.getByRole('textbox', { name: 'Code' });
    await page.locator('input[readonly]').waitFor({ timeout: 5000 }); // the card asks for itself
    assert.equal(await field.evaluate((one) => one.readOnly), true);
    await page.evaluate(() => { window.starting = false; window.asks(undefined); });
    await page.getByText('On a device of that company: Company ID under Team, +. Enter it here.').waitFor({ timeout: 5000 });
    assert.equal(await field.evaluate((one) => one.readOnly), false);
    await button('Back').click();
    await item(/New company/).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  });

  await t.test('no answer whether a company is being joined: the menu says so and asks again; news wins over an older answer', async (test) => {
    const { page, errors, item, button, menu, asked, answer, late } = await start(test, { mine: alex, name: 'Alex Berger', slow: ['remote.state'] });
    const says = (words) => page.locator('.home-menu').getByText(words).waitFor({ timeout: 5000 });
    await menu();
    await asked('remote.state', 1);
    assert.equal(await item(/New company/).isDisabled(), true, 'not before it is known');
    await late();
    await says('Autark could not check whether this device is joining a company.');
    await button('Try again').click();
    await asked('remote.state', 2);
    await page.evaluate(() => window.asks({ status: 'waiting', name: 'Northlight Studio' }));
    await says('Waiting for the company');
    await answer('remote.state', 1, { self: { ceo: true }, hosts: [], incoming: [] });
    await says('Waiting for the company');
    await item(/New company/).click();
    await says('You asked to join a company. Cancel that first.');
    assert.deepEqual(errors, []);
  });

  for (const [method, first, second] of [['terms.state', { accepted: false }, { accepted: true }], ['myId.get', { ...alex, home: { name: 'Somebody Else' } }, nobody()]]) {
    await t.test(`${method} without an answer ends the waiting, and an older answer changes nothing later`, async (test) => {
      const { page, errors, button, title, alone, asked, answer, late } = await start(test, { slow: [method] });
      await page.locator('.first-run-hold').waitFor({ timeout: 10_000 });
      await asked(method, 1);
      await late();
      await title('Autark could not start here yet');
      await alone('the held start');
      // A second reader can queue a refresh when the first request times out.
      // Answer the new request from Try again, not that already pending refresh.
      const before = await page.evaluate((name) => window.out[name].length, method);
      await button('Try again').click();
      await asked(method, before + 1);
      await answer(method, before, second);
      await title('Who uses this device?');
      for (let at = 0; at < before; at++) await answer(method, at, first);
      await title('Who uses this device?');
      assert.equal(await page.getByText('Before you use Autark').count(), 0);
      assert.deepEqual(errors, []);
    });
  }

  await t.test('a user’s menu says when a request to another device could not be cancelled', async (test) => {
    const { page, errors, button, menu, calls, works, shoot } = await start(test, { mine: { ...alex, joining: { digits: '48', until: Date.now() + 300_000 } }, name: 'Alex Berger' });
    await menu();
    await page.getByLabel('Your two numbers').waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.down = ['myId.cancel']; });
    await button('Back').click();
    const failed = page.locator('.home-menu').getByText('Could not cancel. Your request to connect may still be open.');
    await failed.waitFor({ timeout: 5000 });
    await shoot('9-not-cancelled');
    await works();
    await button('Try again').click();
    await failed.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal((await calls('myId.cancel')).length, 2);
    assert.deepEqual(errors, []);
  });

  for (const [how, away] of [['gets no answer', false], ['loses the runtime', true]]) {
    await t.test(`a cancel that ${how} says that the request may still be open`, async (test) => {
      const { page, errors, button, title, asked, late } = await start(test);
      await title('Who uses this device?');
      await button('Connect to my other device').click();
      await page.getByRole('textbox', { name: 'Type My ID' }).fill(NUMBER);
      await button('Connect').last().click();
      await page.getByLabel('Your two numbers').waitFor({ timeout: 5000 });
      await page.evaluate(() => { window.slow = ['myId.cancel']; });
      await button('Back').click();
      await title('Who uses this device?');
      await asked('myId.cancel', 1);
      const failed = page.getByText('Could not cancel. Your request to connect may still be open.');
      assert.equal(await failed.count(), 0, 'the answer may still come');
      if (away) {
        await page.evaluate(() => { window.testPort.value = null; });
        await page.locator('.first-run-hold').waitFor({ timeout: 5000 });
        await page.evaluate(() => { window.testPort.value = Symbol(); });
      } else await late();
      await failed.waitFor({ timeout: 5000 });
      await page.evaluate(() => { window.slow = []; });
      await button('Try again').click();
      await failed.waitFor({ state: 'detached', timeout: 5000 });
      await button('Connect to my other device').click();
      await page.getByRole('textbox', { name: 'Type My ID' }).waitFor({ timeout: 5000 });
      assert.equal(await page.getByLabel('Your two numbers').count(), 0);
      assert.deepEqual(errors, []);
    });
  }

  for (const [how, away] of [['gets no answer', false], ['loses the runtime', true]]) {
    await t.test(`a cancel that ${how} while a new user is typed says so there too`, async (test) => {
      const { page, errors, button, title, asked, late, alone, shoot } = await start(test);
      await title('Who uses this device?');
      await button('Connect to my other device').click();
      await page.getByRole('textbox', { name: 'Type My ID' }).fill(NUMBER);
      await button('Connect').last().click();
      await page.getByLabel('Your two numbers').waitFor({ timeout: 5000 });
      await page.evaluate(() => { window.slow = ['myId.cancel']; });
      await button('Back').click();
      await asked('myId.cancel', 1);
      await button('Create a new user').click();
      await title('Create a new user');
      if (away) {
        await page.evaluate(() => { window.testPort.value = null; });
        await page.locator('.first-run-hold').waitFor({ timeout: 5000 });
        await page.evaluate(() => { window.testPort.value = Symbol(); });
      } else await late();
      await title('Create a new user');
      const failed = page.getByText('Could not cancel. Your request to connect may still be open.');
      await failed.waitFor({ timeout: 5000 });
      await alone('create with the notice');
      if (!away) await shoot('10-create-not-cancelled');
      await page.evaluate(() => { window.slow = []; });
      await button('Try again').click();
      await failed.waitFor({ state: 'detached', timeout: 5000 });
      await title('Create a new user');
      assert.deepEqual(errors, []);
    });
  }

  await t.test('before the settings are here nothing of a company is drawn', async (test) => {
    const { page, errors, title, alone, late, settings } = await start(test, { unset: true });
    await page.locator('.first-run-hold').waitFor({ timeout: 10_000 });
    await alone('no settings yet');
    for (const keys of ['Control+k', 'Control+,', 'Control+b']) await page.keyboard.press(keys);
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.getByRole('navigation', { name: 'Settings pages' }).count(), 0);
    await late();
    await title('Autark could not start here yet');
    await page.evaluate((given) => { window.app.settings.value = given; }, settings);
    await title('Who uses this device?');
    assert.deepEqual(errors, []);
  });

  await t.test('a folder with a company keeps its frame before the settings are here; a search left open does not stay over a first start', async (test) => {
    const { page, errors, title, alone, settings, asked, answer } = await start(test, { unset: true, company: true, slow: ['myId.get'] });
    await page.locator('.rail').waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('.first-run-hold').count(), 0);
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog').waitFor({ timeout: 5000 });
    await page.evaluate((given) => { window.app.settings.value = given; }, settings); // the hint was wrong
    await asked('myId.get', 1);
    await answer('myId.get', 0, nobody());
    await title('Who uses this device?');
    assert.deepEqual(await page.getByRole('dialog').evaluateAll((all) => all.map((one) => one.outerHTML.slice(0, 200))), []);
    await page.waitForFunction(() => !window.app.paletteOpen.value, undefined, { timeout: 5000 }); // nor does it come back with a company
    await alone('the question');
    assert.deepEqual(errors, []);
  });

  for (const unset of [true, false]) {
    await t.test(`the first load gets no answer, ${unset ? 'and no settings came' : 'but the settings came by themselves'}: the window offers to ask again`, async (test) => {
      const { page, errors, button, title, alone, asked, answer, late, settings } = await start(test, { unset, loaded: false, slow: ['settings.get'] });
      await page.locator('.first-run-hold').waitFor({ timeout: 10_000 });
      await late();
      await title('Autark could not start here yet');
      await alone('the first load');
      await button('Try again').click();
      await asked('settings.get', 1);
      await answer('settings.get', 0, settings);
      await title('Who uses this device?');
      assert.deepEqual(errors, []);
    });
  }

  await t.test('a picture that is still read holds the save, also after Back; then the user is saved once, with it', async (test) => {
    const { page, errors, button, title, menu, calls } = await start(test);
    await title('Who uses this device?');
    await page.evaluate(() => {
      const read = window.createImageBitmap.bind(window);
      window.createImageBitmap = (file) => new Promise((done) => { window.picture = () => done(read(file)); });
    });
    await button('Create a new user').click();
    const name = page.getByRole('textbox', { name: 'Name' });
    await name.fill('Alex Berger');
    const chooser = page.waitForEvent('filechooser', { timeout: 5000 });
    await button('Add photo').click();
    await (await chooser).setFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    await page.waitForFunction(() => typeof window.picture === 'function', undefined, { timeout: 5000 });
    await button('Back').click();
    await title('Who uses this device?');
    await button('Create a new user').click();
    assert.equal(await button('Create user').isDisabled(), true, 'the picture is still on its way');
    await name.press('Enter');
    assert.deepEqual(await calls('myId.newUser'), []);
    await page.evaluate(() => window.picture());
    await button('Change photo').waitFor({ timeout: 5000 });
    await name.press('Enter');
    await menu();
    const saved = await calls('myId.newUser');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, 'Alex Berger');
    assert.match(saved[0].picture, /^data:image\/jpeg/);
    assert.deepEqual(errors, []);
  });

  await t.test('a narrow window holds the same menu', async (test) => {
    const { errors, menu, alone, shoot } = await start(test, { mine: alex, name: 'Alex Berger', width: 420, height: 720 });
    await menu();
    await alone('narrow');
    await shoot('7-narrow');
    assert.deepEqual(errors, []);
  });

  await t.test('with homes off today’s first card stands there, and nobody asks who uses the device', async (test) => {
    const { page, errors, button, calls } = await start(test, { on: false, mine: null });
    await button('Set up my team').waitFor({ timeout: 10_000 });
    assert.equal(await page.getByText('Who uses this device?').count(), 0);
    assert.deepEqual(await calls('myId.get'), []);
    assert.deepEqual(errors, []);
  });
});
