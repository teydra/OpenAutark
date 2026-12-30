// Stanislaus 23.12.2026 – the profile menu is one menu for the PC and the phone: the user bar (picture, name, gear), a small
// plus in the curve of the line under it, the companies, Settings; the gear shows the account in the same place. The real menu
// and its real styles in a real renderer, with test companies and a stand-in RPC, on the phone a stand-in app over the port
// (company-leave-menu.test.mjs does the same). What it holds: every way to add a company and Settings, Export… and Delete…
// stay reachable; the account opens and closes in place and nothing jumps; only who may change the name, the picture and the
// devices gets the controls; the bar keeps room for a second line under the name and a 40 px square before the gear (My ID);
// the companies on the person's other devices stand as tiles under the companies: what each says, adds and opens, and who sees none.
// SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const LONG = 'Maximiliana Hohenberger-Winterfeld von der Sonnenalm';
const LONG_COMPANY = 'Weingut Sonnenhang & Söhne Familienbetrieb Gesellschaft mbH';

/** Runs in the page before the app's script: drawn test pictures, and the bridge of the PC window or a stand-in Android app. */
function setUp({ phone }) {
  const drawn = (paint) => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 96; paint(canvas.getContext('2d')); return canvas.toDataURL('image/jpeg', 0.85); };
  const disc = (c, color, x, y, r) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
  window.portrait = (back, shirt, hair) => drawn((c) => { c.fillStyle = back; c.fillRect(0, 0, 96, 96); disc(c, shirt, 48, 104, 38); disc(c, hair, 48, 38, 23); disc(c, '#e8b796', 48, 45, 18); });
  window.logo = (back, front) => drawn((c) => { c.fillStyle = back; c.fillRect(0, 0, 96, 96); c.fillStyle = front; c.fillRect(24, 26, 48, 10); c.fillRect(43, 26, 10, 46); });
  window.picked = [];
  if (!phone) window.workforce = { connect() {}, platform: 'win32', files: { pickFolder: async (use) => { window.picked.push(use); return `C:\\test\\${use}`; } } };
  window.phoneTest = phone;
}

const usage = (id, provider, name, left) => ({ accountId: id, provider, label: name, name, active: true, weeklyRemainingPercent: left });
const device = (id, name, kind, more = {}) => ({ id, name, kind, role: 'peer', user: 1, userName: 'Test Person', fingerprint: id, addresses: [], caps: {}, status: 'offline', self: false, ...more });

test('the profile menu: one menu for the PC and the phone', { timeout: 420_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { ProfileButton } from './src/ui/shell/ProfileMenu.tsx';
      import { ConfirmHost } from './src/ui/lib/dialog.tsx';
      import { PanelHost } from './src/ui/lib/panel.tsx';
      import { deviceList } from './src/ui/lib/devices.ts';
      import { people } from './src/ui/lib/people.ts';
      import { isMobile } from './src/ui/lib/platform.ts';
      import { route } from './src/ui/lib/router.ts';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { session } from './src/ui/lib/session.ts';
      import { settings, usage } from './src/ui/lib/store.ts';
      import { startBack } from './src/ui/pwa/back.ts';
      import { startNativePort } from './src/ui/pwa/native-port.ts';
      import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
      import { companyList } from './src/ui/settings/settings-lists.ts';
      window.rpcCalls = [];
      window.fixture = { companies: [], devices: [], offers: [], ceo: true };
      rpc.call = async (method, params) => {
        window.rpcCalls.push({ method, params });
        const { fixture } = window;
        if (method === 'system.info') return { deviceId: 'desk', dataDir: 'Harbor', seat: !!fixture.seat };
        if (method === 'companies.list' && fixture.failing) throw new Error('not now');
        if (method === 'companies.list') return { companies: fixture.companies };
        if (method === 'devices.list') return fixture.devices;
        if (method === 'remote.state') return { self: { ceo: fixture.ceo }, hosts: [], incoming: [] };
        if (method === 'companies.export') return { path: (params.dir ?? 'Downloads') + '\\\\Export', secrets: 2 };
        if (method === 'settings.update') return { ...settings.value, profile: { ...settings.value.profile, ...params.profile } };
        if (method === 'profiles.save') {
          for (const entry of fixture.companies) if (entry.current) entry.profile = { ...entry.profile, ...params };
          settings.value = { ...settings.value, profile: { ...settings.value.profile, ...params } };
        }
        if (method === 'companies.offers') {
          if (fixture.looking) await new Promise((done) => { fixture.found = done; });
          if (fixture.lookFails) throw new Error(fixture.lookFails);
          return { offers: fixture.offers };
        }
        if (method === 'companies.addHere') {
          if (fixture.hold) await new Promise((done) => { fixture.release = done; });
          if (fixture.refusal) throw new Error(fixture.refusal);
          const row = fixture.offers.find(({ key }) => key === params.key);
          if (row.ask) return { ask: true, code: '000000000' };
          fixture.offers = fixture.offers.filter((offer) => offer !== row);
          fixture.companies = [...fixture.companies, { id: 'c-added', label: row.name, folder: 'company-9', current: false, role: 'owner', linkedPcs: [], logo: row.icon, profile: { id: 'p-me', name: 'Test Person' } }];
          return { ok: true, id: 'c-added' };
        }
        if (method === 'devices.elsewhere') {
          if (fixture.asking) await new Promise((done) => { fixture.answered = done; });
          return fixture.elsewhere ?? { companies: [], maybe: [] };
        }
        if (method === 'devices.revoke') fixture.devices = fixture.devices.filter((one) => one.id !== params.id);
        return { ok: true };
      };
      window.app = { deviceList, people, route, session, settings, usage, companyList };
      if (window.phoneTest) { startNativePort(); startPhoneShell(); startBack(); isMobile.value = true; }
    window.narrowWindow = () => { isMobile.value = true; }; // a PC window narrow enough for the phone's frame
      rpc.status.value = 'open';
      window.show = () => render(h('div', { class: window.phoneTest ? 'mobile-shell' : undefined, style: 'padding:24px' }, h(ProfileButton, { placement: 'bottom-end' }), h(ConfirmHost, {}), h(PanelHost, {})), document.getElementById('root'));
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  /** A window or phone page with the menu closed. `fixture` runs in the page and puts the test data in place. */
  const start = async (phone, fixture, data = {}) => {
    const context = await browser.newContext(phone ? { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, hasTouch: true, userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' } : { viewport: { width: 760, height: 720 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    // Only the fixture and the app's own icons; no other traffic.
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(setUp, { phone });
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    if (phone) await page.evaluate(() => {
      const { port1, port2 } = new MessageChannel();
      window.shellMessages = [];
      port1.onmessage = ({ data: said }) => window.shellMessages.push(JSON.parse(said));
      window.toPage = (message) => port1.postMessage(JSON.stringify(message)); // the app sends JSON strings
      window.postMessage('autark-port', location.origin, [port2]);
    });
    await page.evaluate(fixture, data);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; window.show(); });
    const menu = page.getByRole('menu', { name: 'Profile', exact: true });
    const account = page.getByRole('dialog', { name: 'Your account' });
    const button = (name) => page.getByRole('button', { name, exact: true });
    return {
      page, errors, menu, account, button,
      gear: button('Your account'),
      calls: (...methods) => page.evaluate((wanted) => window.rpcCalls.filter(({ method }) => wanted.includes(method)), methods),
      open: async () => {
        await button('Profile menu').click();
        await menu.waitFor({ timeout: 5000 });
        await page.evaluate(() => Promise.all(document.querySelector('.popover').getAnimations().map((one) => one.finished))); // the phone's sheet slides in
      },
      shoot: async (name, theme = 'light') => {
        if (!shots) return;
        await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await page.mouse.move(2, 2);
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(shots, `${name}.png`) });
        await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      },
    };
  };
  const inside = (page) => page.evaluate(() => {
    const box = document.querySelector('.popover.profile-menu').getBoundingClientRect();
    return [...document.querySelectorAll('.popover.profile-menu *')].filter((el) => !el.closest('svg')).filter((el) => { const own = el.getBoundingClientRect(); return own.width && (own.right > box.right + .5 || own.left < box.left - .5); }).map((el) => el.className);
  });
  /** Where the bar, the picture and the gear stand: the same in both views. */
  const barBox = (page) => page.evaluate(() => ['.profile-head-row', '.profile-own .avatar', '.profile-gear button'].map((what) => {
    const { x, y, width, height } = document.querySelector(what).getBoundingClientRect();
    return { what, x: Math.round(x), y: Math.round(y), width, height }; // the sheet stands on an eighth of a pixel
  }));

  const pcFixture = ({ devices, name = 'Test Person', picture = true, only, failing, offers = [], session }) => {
    const { portrait, logo, app, fixture } = window;
    fixture.failing = failing;
    fixture.offers = offers.map(({ paint, ...row }) => ({ ...row, ...(paint ? { icon: logo(...paint) } : {}) }));
    if (session) app.session.value = session;
    const photo = picture ? portrait('#cfe3dc', '#2f5d50', '#5b3a26') : undefined;
    app.settings.value = { profile: { name, company: 'Harbor Lab', ...(picture ? { avatarFileId: 'file-me' } : {}) } };
    fixture.companies = [
      { id: null, label: 'Harbor Lab', folder: 'workspace', current: true, role: 'owner', linkedPcs: [{ name: 'Laptop', online: true }], logo: logo('#23303f', '#ffd27a'), profile: { id: 'p-me', name, username: 'test.person', ...(photo ? { photo, photoOf: 'file-me' } : {}) } },
      { id: 'c-north', label: 'Northlight Studio', folder: 'company-2', current: false, running: true, role: 'employee', linkedPcs: [{ name: 'Studio PC', online: true }], logo: logo('#7a3e9d', '#ffffff'), profile: { id: 'p1', name: 'Kim Berger', username: 'kim.berger', photo: portrait('#f1d9c0', '#8c4a2f', '#1f1a17') } },
      { id: 'c-field', label: 'Fieldnotes', folder: 'company-3', current: false, role: 'owner', linkedPcs: [], profile: { id: 'p2', name: 'Test Person', username: 'test.person2' } },
    ].slice(0, only ?? 3);
    fixture.devices = devices;
    app.companyList.items.value = fixture.companies;
  };
  const pcDevices = () => [
    device('pc-1', 'Desk PC', 'pc', { self: true, status: 'online' }),
    device('ph-1', 'Test Phone', 'phone', { lastSeenAt: Date.now() - 3 * 86_400_000 }),
    device('pc-2', 'Laptop', 'pc', { status: 'online', lastSeenAt: Date.now() }),
    device('pc-9', 'Kim’s PC', 'pc', { status: 'online', user: 2, userName: 'Kim Berger' }),
  ];

  await t.test('the PC: plus, company rows, their ⋯ and Settings do what they did', async () => {
    const { page, errors, menu, button, calls, open, shoot } = await start(false, pcFixture, { devices: pcDevices() });
    await open();
    assert.deepEqual(await inside(page), [], 'nothing runs out of the menu');
    const text = await menu.innerText();
    assert.match(text, /Test Person/);
    assert.match(text, /Northlight Studio\s+Kim Berger/, 'the person’s name stands under the company');
    assert.doesNotMatch(text, /@/, 'without the @name');
    assert.equal(await page.getByRole('menuitemcheckbox', { name: /Northlight Studio/ }).getAttribute('title'), 'Kim Berger · @kim.berger', 'which the row says when pointed at');
    assert.doesNotMatch(text, /online|PCs/, 'no count of devices');
    assert.match(text, /On your other devices\s+No other companies found\./, 'nothing to add: one line says so');
    assert.equal(await menu.locator('.company-tile').count(), 0, 'and no tiles');
    const pictures = (company) => page.getByRole('menuitemcheckbox', { name: company }).locator('.profile-pair .company-pic').count();
    assert.equal(await pictures(/Harbor Lab/), 1, 'the person stands once, on top');
    assert.equal(await pictures(/Northlight Studio/), 2, 'another name in a company: its person’s picture beside the logo');
    await shoot('pc-list');
    await shoot('pc-list-dark', 'dark');

    // The plus: small, inside the pocket of the line, and no part of the first row under it.
    const [plus, row] = await Promise.all([button('Add').boundingBox(), page.getByRole('menuitemcheckbox', { name: /Harbor Lab/ }).boundingBox()]);
    assert.ok(plus.width <= 32 && plus.height <= 32, `a small plus (${plus.width}×${plus.height})`);
    const more = await button('More for Harbor Lab').boundingBox();
    assert.ok(Math.max(row.x + row.width, more.x + more.width) <= plus.x, 'the first row and its ⋯ end before the plus');

    const add = async (choice) => { await button('Add').click(); await page.getByRole('menuitem', { name: choice }).click(); };
    await add(/^New company/);
    await page.getByRole('dialog', { name: 'New company' }).waitFor({ timeout: 5000 });
    await button('Cancel').click();
    await open();
    await add(/^Connect to an existing company/);
    await page.getByRole('dialog', { name: 'Connect to an existing company' }).waitFor({ timeout: 5000 });
    await button('Cancel').click();
    await open();
    await add(/^Import a company/);
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'companies.import'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('companies.import'), [{ method: 'companies.import', params: { path: 'C:\\test\\restore' } }]);

    await open();
    await page.getByRole('menuitemcheckbox', { name: /Northlight Studio/ }).click();
    assert.deepEqual(await calls('companies.open'), [{ method: 'companies.open', params: { id: 'c-north' } }]);
    await open();
    await button('More for Northlight Studio').click();
    await page.getByRole('menuitem', { name: /Delete…/ }).waitFor({ timeout: 5000 });
    await page.getByRole('menuitem', { name: /Export/ }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'companies.export'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('companies.export'), [{ method: 'companies.export', params: { id: 'c-north', dir: 'C:\\test\\backup' } }]);
    await open();
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
    assert.equal(await page.evaluate(() => window.app.route.value.view), 'settings');
    await open();
    await button('Test Person').click();
    assert.equal(await page.evaluate(() => window.app.route.value.personId), 'human', 'the own page is a press on the name away');
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: the gear shows the account in the same place; name, Back, Escape and a press outside', async () => {
    const { page, errors, menu, account, button, gear, calls, open, shoot } = await start(false, pcFixture, { devices: pcDevices() });
    await open();
    const [before, height] = [await barBox(page), (await menu.boundingBox()).height];
    await gear.click();
    await account.waitFor({ timeout: 5000 });
    await account.getByText('Laptop', { exact: true }).waitFor({ timeout: 5000 });
    await button('Remove Laptop').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('.popover').count(), 1, 'one menu, no pop-up');
    assert.deepEqual(await barBox(page), before, 'the bar, the picture and the gear stay where they are');
    assert.ok((await account.boundingBox()).height >= height - .5, 'never shorter than the list');
    assert.deepEqual(await inside(page), [], 'nothing runs out of the menu');
    assert.equal(await button('Add').count(), 0, 'no plus here');
    assert.equal(await page.getByRole('menuitem', { name: /^Settings/ }).count(), 0, 'no Settings row here');
    assert.equal(await gear.getAttribute('aria-pressed'), 'true');
    await shoot('pc-account');
    await shoot('pc-account-dark', 'dark');

    // One step back, with the focus on the gear; from the list Escape closes the menu.
    await page.keyboard.press('Escape');
    await menu.waitFor({ timeout: 5000 });
    assert.equal(await gear.evaluate((el) => el === document.activeElement), true, 'the focus is on the gear');
    await page.keyboard.press('Enter');
    await account.waitFor({ timeout: 5000 });
    await account.getByRole('button', { name: 'Back', exact: true }).click();
    await menu.waitFor({ timeout: 5000 });
    assert.equal(await gear.evaluate((el) => el === document.activeElement), true, 'the focus is on the gear');
    await page.keyboard.press('Escape');
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });

    // The name: saved on Enter, and also when the view is left with it still in the field.
    await open();
    await gear.click();
    const field = page.getByRole('textbox', { name: 'Your name', exact: true });
    assert.equal(await field.inputValue(), 'Test Person');
    await field.fill('Test Orchard');
    await field.press('Enter');
    await page.waitForFunction(() => window.rpcCalls.filter(({ method }) => method === 'profiles.save').length === 1, undefined, { timeout: 5000 });
    // Escape takes a half-typed name back and stays; the next one is the step back, and nothing was saved.
    const saved = async () => (await calls('profiles.save')).map(({ params }) => params.name);
    await field.fill('Test Mea');
    await page.keyboard.press('Escape');
    assert.equal(await account.count(), 1, 'still the account');
    assert.equal(await field.inputValue(), 'Test Orchard', 'the saved name is back');
    assert.equal(await field.evaluate((el) => el === document.activeElement), true, 'and the field is ready to type');
    await page.keyboard.press('Escape');
    await menu.getByRole('button', { name: 'Test Orchard', exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(200);
    assert.deepEqual(await saved(), ['Test Orchard'], 'Escape saves nothing');
    // Back, the gear and a press outside keep what is typed.
    const names = ['Test Orchard'];
    for (const [name, leave] of [['Test Meadow', () => account.getByRole('button', { name: 'Back', exact: true }).click()], ['Test Hill', () => gear.click()], ['Test Brook', () => page.mouse.click(20, 700)]]) {
      if (!await page.locator('.popover').count()) await open();
      await gear.click();
      await field.fill(name);
      await leave();
      names.push(name);
      await page.waitForFunction((count) => window.rpcCalls.filter(({ method }) => method === 'profiles.save').length === count, names.length, { timeout: 5000 });
      assert.deepEqual(await saved(), names);
    }

    // The picture: with one there it asks which; the question lies over the account and closes alone.
    await open();
    await gear.click();
    await button('Change your picture').click();
    const steps = page.getByRole('menu', { name: 'Your picture' });
    await steps.getByRole('menuitem', { name: 'Change picture' }).waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await steps.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await account.count(), 1, 'the account stays open under it');
    await button('Change your picture').click();
    await steps.getByRole('menuitem', { name: 'Remove picture' }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method, params }) => method === 'settings.update' && params.profile && 'avatarFileId' in params.profile), undefined, { timeout: 5000 });
    assert.equal(await account.count(), 1, 'and after it');

    // A press outside closes the whole menu, and the next opening begins with the companies.
    await page.mouse.click(20, 700);
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    await open();
    assert.equal(await account.count(), 0);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: Remove asks the question of Settings › Devices, and only a yes removes; other people’s devices are not there', async () => {
    const { page, errors, menu, account, button, gear, calls, open } = await start(false, pcFixture, { devices: pcDevices() });
    await open();
    await gear.click();
    await button('Remove Laptop').waitFor({ timeout: 5000 });
    const text = await account.innerText();
    assert.match(text, /Desk PC\s+This device/);
    assert.match(text, /Test Phone\s+Last seen/);
    assert.doesNotMatch(text, /Kim/, 'only my own devices');
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 3, 'this device too');
    await button('Remove Laptop').click();
    const question = account.getByRole('alert');
    await account.getByText('It comes back with one tap only from another company of yours that still has it. Otherwise it has to be let in again.').waitFor({ timeout: 5000 });
    assert.match(await question.innerText(), /^Remove Laptop\? It leaves the company on every device at once\. It comes back with one tap only/);
    assert.equal(await account.getByRole('checkbox').count(), 0, 'no other company here has it');
    await account.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.deepEqual(await calls('devices.revoke'), [], 'Cancel removes nothing');
    // Escape is Cancel here: only the question goes, and the focus is back on its button. The next one leaves the account.
    await button('Remove Laptop').click();
    await question.waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await question.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await account.count(), 1, 'the account stays');
    const focused = () => page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Remove Laptop', undefined, { timeout: 5000 });
    await focused();
    // The same where Escape comes before the question was painted.
    assert.equal(await page.evaluate(async () => {
      document.activeElement.click();
      document.activeElement.blur();
      const asked = () => document.querySelector('.own-device [role=alert]') !== null;
      for (let i = 0; i < 50 && !asked(); i++) await Promise.resolve();
      const was = asked();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return was;
    }), true, 'the question stood there');
    await question.waitFor({ state: 'detached', timeout: 5000 });
    await focused();
    await page.keyboard.press('Escape');
    await menu.waitFor({ timeout: 5000 });
    assert.deepEqual(await calls('devices.revoke'), [], 'nor does Escape');
    await gear.click();
    await button('Remove Laptop').click();
    await account.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'devices.revoke'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('devices.revoke'), [{ method: 'devices.revoke', params: { id: 'pc-2' } }]);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: Remove names the other companies that have the device, and only the ticked box takes it out of them too', async () => {
    const { page, errors, account, button, gear, calls, open, shoot } = await start(false, pcFixture, { devices: pcDevices() });
    await page.evaluate(() => { window.fixture.elsewhere = { companies: [{ folder: 'company-2', name: 'Northlight Studio' }, { folder: 'company-3', name: 'Fieldnotes' }], maybe: [] }; });
    await open();
    await gear.click();
    const box = account.getByRole('checkbox', { name: /^Also remove it from these companies/ });
    const yes = account.getByRole('button', { name: 'Remove', exact: true });
    const revoked = (count) => page.waitForFunction((want) => window.rpcCalls.filter(({ method }) => method === 'devices.revoke').length === want, count, { timeout: 5000 });
    await button('Remove Laptop').click();
    await account.getByText('This PC is still in Northlight Studio and Fieldnotes. From there it can come back with one tap.').waitFor({ timeout: 5000 });
    assert.equal(await box.isChecked(), false, 'not ticked');
    assert.match(await account.locator('.remove-also').innerText(), /Northlight Studio, Fieldnotes$/);
    assert.deepEqual(await inside(page), [], 'nothing runs out of the menu');
    await shoot('pc-remove-also');
    await yes.click();
    await revoked(1);
    await button('Remove Laptop').waitFor({ state: 'detached', timeout: 5000 });
    await button('Remove Test Phone').click();
    await account.getByText('This phone is still in Northlight Studio and Fieldnotes.').waitFor({ timeout: 5000 });
    await box.check();
    await account.getByText('This phone is still in').waitFor({ state: 'detached', timeout: 5000 });
    await account.getByText('A company you have only on another PC keeps it until you remove it there.').waitFor({ timeout: 5000 });
    assert.deepEqual(await inside(page), [], 'nor with the box ticked');
    await yes.click();
    await revoked(2);
    assert.deepEqual((await calls('devices.revoke')).map(({ params }) => params), [{ id: 'pc-2' }, { id: 'ph-1', companies: ['company-2', 'company-3'] }]);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: Remove can be pressed once the other companies have answered, or after 8 s without an answer; Cancel at any time', async () => {
    const { page, errors, account, button, gear, calls, open } = await start(false, pcFixture, { devices: pcDevices() });
    await page.evaluate(() => { window.fixture.asking = true; window.fixture.elsewhere = { companies: [{ folder: 'company-2', name: 'Northlight Studio' }], maybe: ['Fieldnotes'] }; });
    await open();
    await gear.click();
    const yes = account.getByRole('button', { name: 'Remove', exact: true });
    const cancel = account.getByRole('button', { name: 'Cancel', exact: true });
    const checking = account.getByText('Checking your other companies');
    await button('Remove Laptop').click();
    await checking.waitFor({ timeout: 5000 });
    assert.deepEqual([await yes.isEnabled(), await cancel.isEnabled()], [false, true], 'while they are asked');
    await page.evaluate(() => window.fixture.answered());
    await account.getByText('This PC is still in Northlight Studio. From there it can come back with one tap. It may be in Fieldnotes too.').waitFor({ timeout: 5000 });
    assert.equal(await yes.isEnabled(), true, 'they answered');
    await cancel.click();
    await button('Remove Test Phone').click();
    await checking.waitFor({ timeout: 5000 });
    assert.equal(await yes.isEnabled(), false, 'asked again');
    await checking.waitFor({ state: 'detached', timeout: 12_000 });
    assert.equal(await yes.isEnabled(), true, 'no company answered');
    assert.deepEqual(await calls('devices.revoke'), []);
    await yes.click();
    await button('Remove Test Phone').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual((await calls('devices.revoke')).map(({ params }) => params), [{ id: 'ph-1' }]);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: Remove on this device takes the open company off it, after one question; the other devices are left alone', async () => {
    const { page, errors, menu, account, button, gear, calls, open, shoot } = await start(false, pcFixture, { devices: pcDevices() });
    await open();
    await gear.click();
    const remove = button('Remove Desk PC');
    await remove.click();
    const question = account.getByRole('alert');
    assert.match(await question.innerText(), /^Remove this device from Harbor Lab\? .*Its agents, chats, tasks and files on this device go to the recycle bin\./);
    assert.deepEqual(await inside(page), [], 'the question stays in the menu');
    await shoot('pc-remove-here');
    await shoot('pc-remove-here-dark', 'dark');
    await account.getByRole('button', { name: 'Cancel', exact: true }).click();
    await question.waitFor({ state: 'detached', timeout: 5000 });
    await remove.click();
    await question.waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await question.waitFor({ state: 'detached', timeout: 5000 });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Remove Desk PC', undefined, { timeout: 5000 });
    assert.deepEqual(await calls('companies.remove'), [], 'neither Cancel nor Escape removes it');
    await remove.click();
    await account.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'companies.remove'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('companies.remove'), [{ method: 'companies.remove', params: { id: null } }], 'the open company, on this device');
    assert.deepEqual([await calls('devices.revoke'), await calls('companies.leave')], [[], []], 'no other device and no other company');
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: a user who is no CEO has the same Remove', async () => {
    const { page, account, button, gear, open } = await start(false, pcFixture, { devices: pcDevices() });
    await page.evaluate(() => { window.fixture.ceo = false; });
    await open();
    await gear.click();
    await button('Remove Laptop').waitFor({ timeout: 5000 });
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 3, 'the device in use, the phone and the other PC');
    assert.equal(await button('Change your picture').count(), 1, 'the own name and picture are theirs');
  });

  await t.test('the PC: long names, no picture, one company, and no list at all', async () => {
    const long = await start(false, ({ name, company, devices }) => {
      const { app, fixture } = window;
      app.settings.value = { profile: { name, company } };
      fixture.companies = Array.from({ length: 14 }, (_, i) => ({ id: i ? `c-${i}` : null, label: i ? `Company ${i}` : company, folder: `company-${i}`, current: !i, role: 'owner', linkedPcs: [], profile: { id: `p${i}`, name, username: 'maximiliana.hohenberger.winterfeld' } }));
      fixture.devices = devices;
      app.companyList.items.value = fixture.companies;
    }, { name: LONG, company: LONG_COMPANY, devices: [device('pc-1', 'Desk PC of the first floor, the one beside the window', 'pc', { self: true, status: 'online' }), ...Array.from({ length: 9 }, (_, i) => device(`d${i}`, `A device with a rather long name number ${i}`, i % 2 ? 'pc' : 'phone'))] });
    await long.open();
    assert.deepEqual(await inside(long.page), [], 'long names stay in the menu');
    assert.deepEqual(await long.menu.getByRole('menuitemcheckbox').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height).filter((height, _, all) => height !== all[1])), [], 'every row is as high as the others: no name wraps, also not beside the plus');
    await long.shoot('pc-list-long');
    await long.gear.click();
    await long.button('Remove A device with a rather long name number 0').waitFor({ timeout: 5000 });
    assert.deepEqual(await inside(long.page), [], 'long names stay in the account');
    await long.button('Remove A device with a rather long name number 0').click();
    assert.deepEqual(await inside(long.page), [], 'and so does the question');
    await long.shoot('pc-account-long');
    assert.deepEqual(long.errors, []);

    const one = await start(false, pcFixture, { devices: pcDevices(), only: 1, picture: false });
    await one.open();
    assert.equal(await one.button('Add').count(), 1);
    await one.shoot('pc-one-company');
    await one.gear.click();
    // Without a picture there is nothing to ask: the press goes straight to the files.
    const [chooser] = await Promise.all([one.page.waitForEvent('filechooser', { timeout: 5000 }), one.button('Change your picture').click()]);
    assert.ok(chooser);
    assert.deepEqual(one.errors, []);

    // A test profile knows no list: a straight line, no plus, and Settings.
    const none = await start(false, pcFixture, { devices: pcDevices(), only: 0 });
    await none.open();
    assert.equal(await none.button('Add').count(), 0);
    assert.equal(await none.page.getByRole('menuitem', { name: /^Settings/ }).count(), 1);
    await none.shoot('pc-no-list');
    await none.page.evaluate(() => window.narrowWindow()); // its gear has no room at 400 px (plan-rings.css): the row stays
    assert.equal(await none.page.getByRole('menuitem', { name: /^Settings/ }).count(), 1);
    assert.deepEqual(none.errors, []);

    // On a real PC the list always has the open company; while it is read, or when that failed, the plus is there all the same.
    const failed = await start(false, pcFixture, { devices: pcDevices(), only: 0, failing: true });
    await failed.open();
    await failed.button('Add').click();
    await failed.page.getByRole('menuitem', { name: /^New company/ }).waitFor({ timeout: 5000 });
  });

  const OWNER = ['devices.elsewhere', 'devices.list', 'devices.revoke', 'files.upload', 'files.uploadChunk', 'profiles.save', 'remote.state', 'settings.update', 'usage.list'];
  const phoneFixture = ({ devices, methods, plans, name = 'Test Person', list = 3, offers, older, leave = true }) => {
    const { portrait, logo, app, fixture } = window;
    app.session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: methods };
    app.settings.value = { profile: { name, company: 'Harbor Lab' } };
    app.usage.value = plans;
    fixture.devices = devices;
    const me = portrait('#cfe3dc', '#2f5d50', '#5b3a26');
    window.toPage({ t: 'status', connected: true, ...(leave ? { leave: true } : {}), ...(older ? {} : { offers: true }) });
    if (offers) window.toPage({ t: 'offers', list: offers.map(({ paint, ...row }) => ({ ...row, ...(paint ? { icon: logo(...paint) } : {}) })) });
    window.toPage({ t: 'companies', list: [
      { id: 'harbor', name: 'Harbor Lab', current: true, person: name, avatar: me, logo: logo('#23303f', '#ffd27a') },
      { id: 'north', name: 'Northlight Studio', person: 'Kim Berger', avatar: portrait('#f1d9c0', '#8c4a2f', '#1f1a17'), logo: logo('#7a3e9d', '#ffffff') },
      { id: 'field', name: 'Fieldnotes', person: 'Test Person' },
    ].slice(0, list) });
  };
  const plans = [usage('a1', 'claude', 'Studio', 62), usage('a2', 'claude', 'Home', 18), usage('a3', 'codex', 'Studio', 91)];

  await t.test('the phone: the same bar and plus; the plus opens the app’s scanner; no plans and no Settings in the sheet', async () => {
    const { page, errors, menu, button, open, shoot } = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans });
    await open();
    await page.getByRole('menuitemcheckbox', { name: /Fieldnotes/ }).waitFor({ timeout: 5000 });
    assert.deepEqual(await inside(page), [], 'nothing runs out of the sheet');
    const text = await menu.innerText();
    assert.doesNotMatch(text, /online|PCs/, 'no count of devices');
    assert.equal(await page.getByRole('menuitem', { name: /Add a company/ }).count(), 0, 'the row is gone');
    assert.equal(await menu.locator('.profile-quota, .usage-badge').count(), 0, 'the plans are in the top row');
    assert.equal(await page.getByRole('menuitem', { name: /^Settings/ }).count(), 0, 'Settings is the gear in the top row');
    await shoot('phone-list');
    await shoot('phone-list-dark', 'dark');
    await button('Add a company').click();
    await page.waitForFunction(() => window.shellMessages.some(({ t: kind }) => kind === 'add'), undefined, { timeout: 5000 });
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    await open();
    await page.getByRole('menuitemcheckbox', { name: /Northlight Studio/ }).click();
    await page.waitForFunction(() => window.shellMessages.some(({ t: kind, id }) => kind === 'switch' && id === 'north'), undefined, { timeout: 5000 });
    await open();
    await button('More for Northlight Studio').click();
    await page.getByRole('menuitem', { name: /Delete…/ }).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the phone: the account in the same sheet; the PC that answers it has a Remove too', async () => {
    const { page, errors, menu, account, button, gear, calls, open, shoot } = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans });
    await open();
    // The sheet stands on the screen's foot. The list is short since the plans and Settings went to the top row, so the account
    // may need more room: then the sheet grows upwards, and in it the bar, the picture and the gear stay where they are (popover.tsx Menu).
    const inSheet = async () => {
      const sheet = await page.locator('.popover').boundingBox();
      return { foot: Math.round(sheet.y + sheet.height), height: sheet.height, bar: (await barBox(page)).map((box) => ({ ...box, y: Math.round(box.y - sheet.y) })) };
    };
    const before = await inSheet();
    await gear.click();
    await account.waitFor({ timeout: 5000 });
    await button('Remove Laptop').waitFor({ timeout: 5000 });
    const after = await inSheet();
    assert.deepEqual([after.foot, after.bar], [before.foot, before.bar], 'the sheet keeps its foot, its bar, picture and gear their places in it');
    assert.ok(after.height >= before.height, 'the account never makes the sheet shorter');
    assert.equal(await page.locator('.popover').count(), 1, 'one sheet');
    assert.deepEqual(await inside(page), [], 'nothing runs out of the sheet');
    assert.match(await account.innerText(), /Test Phone\s+This device/);
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 3, 'the laptop, this phone and the PC that answers');
    assert.equal(await button('Remove Desk PC').count(), 1, 'the PC that answers');
    await shoot('phone-account');
    await shoot('phone-account-dark', 'dark');
    // The phone's Back with the question open: only the question goes.
    const back = () => page.evaluate(() => window.autarkBack());
    await button('Remove Laptop').click();
    await account.getByRole('alert').waitFor({ timeout: 5000 });
    assert.equal(await back(), true);
    await account.getByRole('alert').waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await account.count(), 1, 'the account stays');
    assert.deepEqual(await calls('devices.revoke'), [], 'nothing is removed');
    // The focus is back on Remove a frame later: typing before that would lose the field to it, with a "blur" nobody asked for.
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Remove Laptop', undefined, { timeout: 5000 });
    // And with a name in the field: it goes back to the companies, and the name is kept.
    // Not every browser says "blur" for a field that leaves the page while it has the focus: only one the menu asks for counts here.
    await page.evaluate(() => {
      const { blur } = HTMLElement.prototype;
      let asked = false;
      HTMLElement.prototype.blur = function () { asked = true; blur.call(this); asked = false; };
      for (const kind of ['blur', 'focusout']) addEventListener(kind, (event) => { if (!asked) event.stopImmediatePropagation(); }, true);
    });
    await page.getByRole('textbox', { name: 'Your name', exact: true }).fill('Test Meadow');
    await back();
    await menu.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'settings.update'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('settings.update'), [{ method: 'settings.update', params: { profile: { name: 'Test Meadow' } } }]);
    await back();
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the phone: Remove on this phone takes the open company off it, after one question; an app that cannot leave has no such button', async () => {
    const { page, errors, account, button, gear, calls, open, shoot } = await start(true, phoneFixture, { devices: pcDevices(), methods: ['devices.list', 'remote.state'], plans });
    const left = () => page.evaluate(() => window.shellMessages.filter(({ t: kind }) => kind === 'leave'));
    await open();
    await gear.click();
    const remove = button('Remove Test Phone');
    await remove.click();
    const question = account.getByRole('alert');
    assert.match(await question.innerText(), /^Remove this device from Harbor Lab\? Your other devices keep it\. If they run a current Autark, you can add it to this device again\./);
    assert.deepEqual(await inside(page), [], 'the question stays in the sheet');
    const under = await question.evaluate((node) => { const row = node.closest('.own-device'); return row.querySelector('.set-row-control').getBoundingClientRect().top - row.querySelector('.set-row-text').getBoundingClientRect().bottom; });
    assert.ok(under >= 0, 'the question has the whole width, its buttons stand under it');
    await shoot('phone-remove-here');
    await shoot('phone-remove-here-dark', 'dark');
    assert.equal(await page.evaluate(() => window.autarkBack()), true);
    await question.waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await left(), [], 'Back is no yes');
    await remove.click();
    await account.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForFunction(() => window.shellMessages.some(({ t: kind }) => kind === 'leave'), undefined, { timeout: 5000 });
    assert.deepEqual(await left(), [{ t: 'leave', id: 'harbor', all: false }], 'the open company, on this phone alone');
    assert.deepEqual([await calls('devices.revoke'), await calls('companies.leave')], [[], []]);
    await page.evaluate(() => window.toPage({ t: 'status', connected: true, offers: true }));
    await page.waitForTimeout(200);
    await gear.click();
    await gear.click();
    await account.getByText('Test Phone', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await remove.count(), 0);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the phone: without the right to it, no field, no pencil and no Remove; an empty list keeps the plus', async () => {
    const { page, errors, menu, account, button, gear, open } = await start(true, phoneFixture, { devices: pcDevices(), methods: ['devices.list', 'remote.state'], plans: [], name: LONG, list: 0 });
    await open();
    assert.equal(await button('Add a company').count(), 1);
    assert.equal(await menu.getByRole('menuitem', { name: /^Settings/ }).count(), 0);
    await gear.click();
    await account.getByText('Laptop', { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(200); // the answer that would bring the buttons
    assert.equal(await page.getByRole('textbox').count(), 0);
    assert.equal(await button('Change your picture').count(), 0);
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 0);
    assert.deepEqual(await inside(page), [], 'a long name stays in the bar');
    assert.deepEqual(errors, [], 'no page errors');
  });

  const checkCompanyMenu = async (page, labels) => {
    const menu = page.getByRole('menu', { name: 'Harbor Lab', exact: true });
    const rows = menu.getByRole('menuitem');
    assert.equal(await rows.count(), labels.length);
    for (const label of labels) assert.equal(await rows.getByText(label, { exact: true }).count(), 1, label);
  };

  // The open company's ⋯ is where its name and logo are changed and where it is exported, on the phone as on the PC
  // (Stanislaus 27.12.2026). The picture is taken before the rows are asked for.
  await t.test('the phone: the open company’s ⋯ renames it and changes its logo, and exports it onto the PC', async () => {
    const { page, errors, button, calls, open, shoot } = await start(true, phoneFixture, { devices: pcDevices(), methods: [...OWNER, 'companies.export', 'files.uploadChunk'], plans });
    const row = (name) => page.getByRole('menuitem', { name });
    await open();
    await button('More for Harbor Lab').click();
    await row(/Delete…/).waitFor({ timeout: 5000 });
    await row(/Name and logo…/).waitFor({ timeout: 5000 });
    await checkCompanyMenu(page, ['Name and logo…', 'Export…', 'Delete…']);
    await shoot('phone-company-menu');
    await row(/Name and logo…/).click({ timeout: 5000 });
    const panel = page.getByRole('dialog', { name: 'Company', exact: true });
    await panel.waitFor({ timeout: 5000 });
    await panel.getByRole('button', { name: 'Change', exact: true }).waitFor({ timeout: 5000 });
    await shoot('phone-company-panel');
    const field = panel.getByRole('textbox', { name: 'Company name' });
    await field.fill('Harbor Works');
    await field.press('Enter');
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'settings.update'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('settings.update'), [{ method: 'settings.update', params: { profile: { company: 'Harbor Works' } } }]);
    await page.evaluate(() => window.autarkBack());
    await panel.waitFor({ state: 'detached', timeout: 5000 });
    await open();
    await button('More for Harbor Lab').click();
    await row(/Export…/).click();
    const question = page.getByRole('dialog', { name: 'Export Harbor Lab?' });
    await question.waitFor({ timeout: 5000 });
    assert.match(await question.innerText(), /secrets\.csv/);
    await shoot('phone-company-export');
    assert.deepEqual(await calls('companies.export'), [], 'nothing before the yes');
    await question.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'companies.export'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('companies.export'), [{ method: 'companies.export', params: {} }], 'the open company, into the PC’s own folder');
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the phone: without export or leave, the owner can still open the edit-only company menu', async () => {
    const { page, errors, button, open } = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans, leave: false });
    await open();
    await button('More for Harbor Lab').click({ timeout: 5000 });
    await page.getByRole('menuitem', { name: /Name and logo…/ }).waitFor({ timeout: 5000 });
    await checkCompanyMenu(page, ['Name and logo…']);
    assert.deepEqual(errors, [], 'no page errors');
  });

  for (const phone of [false, true]) await t.test((phone ? 'phone' : 'PC') + ': a joined PC uses the company name and logo without an editor', async () => {
    const { page, errors, button, open } = await start(phone, phone ? phoneFixture : pcFixture, { devices: pcDevices(), methods: [...OWNER, 'companies.export'], plans });
    await page.evaluate(() => { window.fixture.seat = true; });
    await open();
    await button('More for Harbor Lab').click();
    await page.getByRole('menuitem', { name: /Export…/ }).waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'system.info'), undefined, { timeout: 5000 });
    assert.equal(await page.getByRole('menuitem', { name: /Name and logo…/ }).count(), 0);
    assert.deepEqual(errors, []);
  });

  await t.test('the phone: without the rights the open company’s ⋯ has neither Name and logo… nor Export…', async () => {
    const { page, errors, button, open } = await start(true, phoneFixture, { devices: pcDevices(), methods: ['devices.list', 'remote.state'], plans: [] });
    await open();
    await button('More for Harbor Lab').click();
    await page.getByRole('menuitem', { name: /Delete…/ }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByRole('menuitem', { name: /Name and logo…|Export…/ }).count(), 0);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: the open company’s ⋯ has the same Name and logo…; the account view joins another profile', async () => {
    const { page, errors, account, button, gear, open, shoot } = await start(false, pcFixture, { devices: pcDevices() });
    await open();
    await button('More for Harbor Lab').click();
    await page.getByRole('menuitem', { name: /Delete…/ }).waitFor({ timeout: 5000 });
    await page.getByRole('menuitem', { name: /Name and logo…/ }).waitFor({ timeout: 5000 });
    await checkCompanyMenu(page, ['Name and logo…', 'Export…', 'Delete…']);
    await shoot('pc-company-menu');
    await page.getByRole('menuitem', { name: /Name and logo…/ }).click({ timeout: 5000 });
    const panel = page.getByRole('dialog', { name: 'Company', exact: true });
    await panel.getByRole('textbox', { name: 'Company name' }).waitFor({ timeout: 5000 });
    await shoot('pc-company-panel');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached', timeout: 5000 });
    await open();
    await gear.click();
    await account.waitFor({ timeout: 5000 });
    await account.getByRole('button', { name: 'Join another profile…' }).click({ timeout: 5000 });
    await page.getByRole('dialog', { name: /profile/i }).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, [], 'no page errors');
  });

  /** Companies that lie only on the person's other devices: an odd number, two of the same name, one whose device is off, one that wants an Accept. */
  const OFFERS = [
    { key: 'star', name: 'North Star', on: 'Kitchen PC', paint: ['#1f6f8b', '#ffffff'] },
    { key: 'shop', name: 'Side Shop', on: 'Office PC', off: true, paint: ['#2f7a4a', '#ffffff'] },
    { key: 'twin-1', name: 'Twin Oaks', on: 'Kitchen PC', paint: ['#b4432f', '#ffe9c9'] },
    { key: 'twin-2', name: 'Twin Oaks', on: 'Laptop' },
    { key: 'wine', name: LONG_COMPANY, on: 'Kitchen PC', ask: true, paint: ['#6b2540', '#ffffff'] },
  ];
  const SETTLED = 450; // the strip's button takes a pointer a moment after it opened (CompanyTiles.tsx SETTLE_MS)
  const tiles = ({ page, menu, calls }) => {
    const all = menu.locator('.company-tile');
    const strip = menu.locator('.company-strip');
    return {
      all, strip,
      add: strip.getByRole('menuitem', { name: 'Add to this device', exact: true }),
      tap: async (index) => { await all.nth(index).click(); await strip.waitFor({ timeout: 5000 }); },
      settle: () => page.waitForTimeout(SETTLED),
      opened: () => all.evaluateAll((list) => list.map((one, index) => (one.getAttribute('aria-expanded') === 'true' ? index : -1)).filter((index) => index >= 0)),
      boxes: () => Promise.all([0, 1, 2, 3, 4].map((index) => all.nth(index).boundingBox())),
      looks: async () => (await calls('companies.offers')).length,
    };
  };

  await t.test('the PC: companies on my other devices are tiles, two in a row; a press opens the one strip under its row', async () => {
    const view = await start(false, pcFixture, { devices: pcDevices(), offers: OFFERS });
    const { page, errors, menu, calls, open, shoot } = view;
    const { all, strip, add, tap, settle, opened, boxes } = tiles(view);
    assert.deepEqual(await calls('companies.offers'), [], 'nothing is asked before the menu opens');
    await open();
    await all.nth(4).waitFor({ timeout: 5000 });
    assert.equal(await all.count(), 5);
    assert.deepEqual(await all.allInnerTexts(), OFFERS.map(({ name, paint }) => (paint ? name : `T\n${name}`)), 'picture and name only (without a logo: its first letter)');
    assert.equal(await menu.getByText('On your other devices', { exact: true }).count(), 1);
    assert.deepEqual(await opened(), []);
    assert.equal(await strip.count(), 0);
    assert.deepEqual(await inside(page), [], 'nothing runs out of the menu');
    const before = await boxes();
    assert.ok(before[0].y === before[1].y && before[2].y === before[3].y && before[1].x > before[0].x + before[0].width, 'two next to each other');
    assert.ok(before[4].x === before[0].x && before[4].width === before[0].width && before[4].height === before[0].height, 'the odd one keeps its half, and a long name its one line');
    const [last, settingsRow] = await Promise.all([page.getByRole('menuitemcheckbox', { name: /Fieldnotes/ }), page.getByRole('menuitem', { name: /^Settings/ })].map((el) => el.boundingBox()));
    assert.ok(last.y + last.height <= before[0].y && before[4].y + before[4].height <= settingsRow.y, 'under the companies of this device, above Settings');
    assert.ok(before[0].height < last.height, 'smaller than a company here');
    await shoot('pc-tiles');
    await shoot('pc-tiles-dark', 'dark');

    // The left one of the first row: the strip has the width of both and pushes the rest down.
    await tap(0);
    assert.deepEqual(await opened(), [0]);
    assert.match(await strip.innerText(), /^On Kitchen PC\s+Add to this device$/);
    const [box, after] = [await strip.boundingBox(), await boxes()];
    assert.ok(box.y >= after[0].y + after[0].height && box.y + box.height <= after[2].y, 'under its row, above the next');
    assert.ok(Math.abs(box.x - after[0].x) < 1 && Math.abs(box.x + box.width - after[1].x - after[1].width) < 1, 'as wide as the row');
    assert.deepEqual(await inside(page), []);
    await shoot('pc-tiles-open');
    await shoot('pc-tiles-open-dark', 'dark');

    // Its device is off: only the line that says so.
    await tap(1);
    assert.deepEqual(await opened(), [1], 'one at a time');
    assert.equal(await strip.count(), 1);
    assert.equal((await strip.innerText()).trim(), 'Offline now. Turn on Office PC to add Side Shop.');
    assert.equal(await strip.getByRole('menuitem').count(), 0, 'nothing to press');
    await shoot('pc-tiles-offline');
    await shoot('pc-tiles-offline-dark', 'dark');

    // Two of the same name: the strip says which device has which.
    await tap(2);
    assert.match(await strip.innerText(), /^On Kitchen PC/);
    await tap(3);
    assert.deepEqual(await opened(), [3]);
    assert.match(await strip.innerText(), /^On Laptop/);

    // The odd one, removed from here on another device: a sentence of several lines and the button have room, and Add asks there.
    await tap(4);
    assert.match(await strip.innerText(), /^This device was removed from .+ Adding it again shows a code: type it on a device that is in the company\.\s+Add to this device$/);
    const [low, tile] = [await strip.boundingBox(), await all.nth(4).boundingBox()];
    assert.ok(low.y >= tile.y + tile.height, 'under it');
    assert.deepEqual(await inside(page), []);
    await shoot('pc-tiles-accept');
    await settle();
    await add.click();
    await strip.getByText('Go on in the window that just opened.').waitFor({ timeout: 5000 });
    assert.equal(await add.isEnabled(), true, 'that window may be closed: the button stays');
    assert.deepEqual((await calls('companies.addHere', 'profiles.createCompany')).map(({ params }) => params), [{ key: 'wine' }, { start: 'join', code: '000000000', own: true, profileId: 'p-me' }], 'the join as the same user, with the code');
    assert.doesNotMatch(await menu.innerText(), /000000000/, 'which is shown nowhere');

    // The same tile again closes its strip.
    await all.nth(4).click();
    await strip.waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await opened(), []);
    assert.doesNotMatch(await menu.innerText(), /this (phone|PC)/i, 'a phone and a PC are both a device');
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: one press adds, never a double click; what comes of it stands in the strip, and Open opens it', async () => {
    const view = await start(false, pcFixture, { devices: pcDevices(), offers: OFFERS.slice(0, 2) });
    const { page, errors, menu, calls, open, shoot } = view;
    const { all, strip, add, tap, settle } = tiles(view);
    const added = async () => (await calls('companies.addHere')).map(({ params }) => params.key);
    await open();
    await all.first().waitFor({ timeout: 5000 });
    // The menu grows upwards as the strip opens, and the second press of a double click may lie on its button.
    await all.first().dblclick();
    await strip.waitFor({ timeout: 5000 });
    await add.dispatchEvent('click', { bubbles: true, detail: 2 });
    await page.waitForTimeout(150);
    assert.deepEqual(await added(), [], 'a double click on a tile adds nothing');

    // A refusal says why, and the button is there again.
    await page.evaluate(() => { window.fixture.refusal = 'North Star did not answer.'; });
    await settle();
    await add.click();
    await strip.getByText('North Star did not answer.').waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.fixture.refusal = ''; window.fixture.hold = true; });
    await add.click();
    await strip.getByText('Adding it to this device…', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await strip.getByRole('menuitem').count(), 0, 'on its way: only the line');
    assert.equal(await all.first().evaluate((el) => el === document.activeElement), true, 'the focus went to the tile');
    await shoot('pc-tiles-adding');
    assert.deepEqual(await added(), ['star', 'star'], 'one press, one call');

    await page.evaluate(() => { window.fixture.hold = false; window.fixture.release(); });
    await strip.getByText('Added to this device', { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.app.companyList.items.value.some(({ id }) => id === 'c-added'), undefined, { timeout: 5000 });
    const listed = page.getByRole('menuitemcheckbox', { name: /North Star/ });
    assert.equal(await listed.count(), 0, 'while its tile offers Open it is not in the list above too');
    assert.equal(await all.count(), 2, 'its tile stays until the menu closes');
    await shoot('pc-tiles-added');
    await strip.getByRole('menuitem', { name: 'Open', exact: true }).click();
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await calls('companies.open'), [{ method: 'companies.open', params: { id: 'c-added' } }]);
    await open();
    await page.waitForFunction(() => document.querySelectorAll('.company-tile').length === 1, undefined, { timeout: 5000 });
    assert.deepEqual(await all.allInnerTexts(), ['Side Shop'], 'then it is a company of this device only');
    await listed.waitFor({ timeout: 5000 });

    // By keyboard: the arrows reach the tiles and the strip's button, and a key needs no wait.
    await page.evaluate(() => { window.fixture.offers = [{ key: 'mill', name: 'Old Mill', again: true }]; });
    await page.keyboard.press('Escape');
    await open();
    await all.first().getByText('Old Mill').waitFor({ timeout: 5000 });
    await all.first().focus();
    await page.keyboard.press('Enter');
    await strip.getByText('You deleted it from this device', { exact: true }).waitFor({ timeout: 5000 });
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Add to this device');
    await page.keyboard.press('Enter');
    await strip.getByText('Added to this device', { exact: true }).waitFor({ timeout: 5000 });
    assert.doesNotMatch(await menu.innerText(), /this (phone|PC)/i);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: it looks again while the menu is open and not after; a session without the right sees no tiles and asks nothing', async () => {
    const view = await start(false, pcFixture, { devices: pcDevices(), offers: OFFERS.slice(0, 1) });
    const { page, open } = view;
    const { all, strip, tap, looks } = tiles(view);
    await page.clock.install();
    // The menu sets and clears its timer in an effect, just after a paint, and this clock drives the paint too: a jump before it would still count the old timer.
    const painted = () => page.clock.runFor(200);
    await open();
    await all.first().waitFor({ timeout: 5000 });
    await painted();
    const first = await looks();
    await page.clock.fastForward(20_000);
    assert.equal(await looks(), first + 1, 'every 20 seconds');
    // One on its way since before the menu opened: no button, and it looks every five seconds until it is in.
    await page.evaluate(() => { window.fixture.offers = window.fixture.offers.map((offer) => ({ ...offer, adding: 3000 })); });
    await page.clock.fastForward(20_000);
    await tap(0);
    await strip.getByText('Adding it to this device…', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await strip.getByRole('menuitem').count(), 0);
    await painted();
    const during = await looks();
    await page.clock.fastForward(5000);
    assert.equal(await looks(), during + 1, 'every five seconds');
    await page.keyboard.press('Escape');
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    await painted();
    const closed = await looks();
    for (let i = 0; i < 3; i++) await page.clock.fastForward(20_000);
    assert.equal(await looks(), closed, 'closed: it looks no more');

    const other = await start(false, pcFixture, { devices: pcDevices(), offers: OFFERS, session: { kind: 'device', secure: true, device: 'pc-9', allowedMethods: ['companies.list', 'devices.list'] } });
    await other.open();
    await other.page.waitForTimeout(300);
    assert.equal(await tiles(other).all.count(), 0);
    assert.doesNotMatch(await other.menu.innerText(), /other devices/);
    assert.equal(await tiles(other).looks(), 0, 'and nothing was asked');
  });

  await t.test('without a tile one line says how it stands: looking, none found, or why the look failed; it looks again by itself', async () => {
    const view = await start(false, pcFixture, { devices: pcDevices() });
    const { page, errors, menu, open, shoot } = view;
    const { all } = tiles(view);
    const line = menu.locator('.company-tiles-none');
    const says = (text) => line.getByText(text, { exact: true }).waitFor({ timeout: 5000 });
    await page.clock.install();
    await page.evaluate(() => { window.fixture.looking = true; });
    await open();
    await says('Looking on your other devices');
    assert.equal(await line.getAttribute('role'), 'status', 'a screen reader hears it change');
    await page.clock.runFor(200); // the timer is set just after a paint, which this clock drives too
    await page.evaluate(() => { window.fixture.looking = false; window.fixture.lookFails = 'This PC is starting. Try again in a moment.'; window.fixture.found(); });
    await says('This PC is starting. Try again in a moment.');
    assert.deepEqual(await inside(page), [], 'nothing runs out of the menu');
    await shoot('pc-tiles-look-failed');
    await page.evaluate(() => { window.fixture.lookFails = ''; });
    await page.clock.fastForward(20_000);
    await says('No other companies found.');
    await shoot('pc-tiles-none');
    await shoot('pc-tiles-none-dark', 'dark');
    await page.evaluate((offers) => { window.fixture.offers = offers; }, [{ key: 'mill', name: 'Old Mill', on: 'Laptop' }]);
    await page.clock.fastForward(20_000);
    await all.first().getByText('Old Mill').waitFor({ timeout: 5000 });
    assert.equal(await line.count(), 0, 'a tile takes its place');
    assert.deepEqual(errors, [], 'no page errors');

    const phone = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans });
    const quiet = phone.menu.locator('.company-tiles-none');
    await phone.open();
    await quiet.getByText('Looking on your other devices', { exact: true }).waitFor({ timeout: 5000 });
    await phone.page.evaluate(() => window.toPage({ t: 'offers', list: [] }));
    await quiet.getByText('No other companies found.', { exact: true }).waitFor({ timeout: 5000 });
    assert.deepEqual(await inside(phone.page), [], 'nothing runs out of the sheet');
    await phone.shoot('phone-tiles-none');
    assert.deepEqual(phone.errors, []);
  });

  await t.test('the phone: the same tiles under the companies; the app adds, one at a time; an older app shows none', async () => {
    const view = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans, offers: OFFERS });
    const { page, errors, menu, open, shoot } = view;
    const { all, strip, add, tap, settle, opened, boxes } = tiles(view);
    const said = (kind) => page.evaluate((wanted) => window.shellMessages.filter(({ t: one }) => one === wanted), kind);
    const say = (message) => page.evaluate((one) => window.toPage(one), message);
    await open();
    await all.nth(4).waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.shellMessages.some(({ t: kind }) => kind === 'offers'), undefined, { timeout: 5000 });
    assert.deepEqual(await inside(page), [], 'nothing runs out of the sheet');
    const [last, places] = await Promise.all([page.getByRole('menuitemcheckbox', { name: /Fieldnotes/ }).boundingBox(), boxes()]);
    assert.ok(last.y + last.height <= places[0].y, 'companies, then tiles');
    assert.ok(places.every(({ height }) => height >= 44), 'big enough for a thumb');
    assert.ok(places[0].y === places[1].y && places[4].x === places[0].x && places[4].width === places[0].width, 'two in a row, the odd one keeps its half');
    await shoot('phone-tiles');
    await shoot('phone-tiles-dark', 'dark');

    await tap(0);
    assert.match(await strip.innerText(), /^On Kitchen PC\s+Add to this device$/);
    assert.ok((await add.boundingBox()).height >= 40, 'big enough for a thumb');
    await shoot('phone-tiles-open');
    await shoot('phone-tiles-open-dark', 'dark');
    await tap(1);
    assert.equal((await strip.innerText()).trim(), 'Offline now. Turn on Office PC to add Side Shop.');
    assert.equal(await strip.getByRole('menuitem').count(), 0);
    await shoot('phone-tiles-offline');
    await shoot('phone-tiles-offline-dark', 'dark');

    // The one that wants an Accept, at the very end: in sight, and while it waits there is nothing to press.
    await tap(4);
    assert.deepEqual(await opened(), [4]);
    const [sheet, low] = [await page.locator('.popover').boundingBox(), await strip.boundingBox()];
    assert.ok(low.y + low.height <= sheet.y + sheet.height, 'in sight');
    assert.deepEqual(await inside(page), []);
    await shoot('phone-tiles-accept');
    await settle();
    await add.click();
    await strip.getByText('Adding it to this device…', { exact: true }).waitFor({ timeout: 5000 });
    await tap(2);
    assert.equal(await add.isDisabled(), true, 'one at a time');
    await tap(4);
    await say({ t: 'offerAdded', key: 'wine', asking: true });
    await strip.getByText(`Type the code this phone shows on one of your devices that is in ${LONG_COMPANY}.`, { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await strip.getByRole('menuitem').count(), 0, 'waiting: only the line');
    await shoot('phone-tiles-asking');

    // Its device went off as it was pressed; the next one comes in.
    await tap(2);
    await settle();
    await add.click();
    await say({ t: 'offerAdded', key: 'twin-1', off: true, on: 'Kitchen PC' });
    await strip.getByText('Offline now. Turn on Kitchen PC to add Twin Oaks.', { exact: true }).waitFor({ timeout: 5000 });
    await tap(3);
    await settle();
    await add.click();
    await page.waitForFunction(() => window.shellMessages.filter(({ t: kind }) => kind === 'offerAdd').length === 3, undefined, { timeout: 5000 });
    assert.deepEqual(await said('offerAdd'), ['wine', 'twin-1', 'twin-2'].map((key) => ({ t: 'offerAdd', key })));
    await say({ t: 'offerAdded', key: 'twin-2', ok: true, id: 'c-twin' });
    await strip.getByText('Added to this device', { exact: true }).waitFor({ timeout: 5000 });
    assert.doesNotMatch(await menu.innerText(), /this (phone|PC)/i, 'a phone and a PC are both a device');
    await shoot('phone-tiles-added');
    await strip.getByRole('menuitem', { name: 'Open', exact: true }).click();
    await page.waitForFunction(() => window.shellMessages.some(({ t: kind, id }) => kind === 'switch' && id === 'c-twin'), undefined, { timeout: 5000 });
    await page.locator('.popover').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(errors, [], 'no page errors');

    const old = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans, offers: OFFERS, older: true });
    await old.open();
    await old.page.waitForTimeout(300);
    assert.equal(await tiles(old).all.count(), 0);
    assert.doesNotMatch(await old.menu.innerText(), /other devices/);
    assert.deepEqual(await old.page.evaluate(() => window.shellMessages.filter(({ t: kind }) => kind === 'offers')), [], 'an older app is asked nothing');
    assert.deepEqual(old.errors, []);
  });

  await t.test('the bar has room for My ID: a second line under the name and a 40 px square before the gear move nothing', async () => {
    for (const [phone, fixture] of [[false, pcFixture], [true, phoneFixture]]) {
      const { page, open } = await start(phone, fixture, { devices: pcDevices(), methods: OWNER, plans });
      await open();
      const places = async () => [...await barBox(page), await page.getByRole('menuitemcheckbox').first().boundingBox()];
      const before = await places();
      await page.evaluate(() => {
        const line = document.createElement('span'); line.className = 'profile-company'; line.textContent = '000 000 000';
        document.querySelector('.profile-own-text').append(line);
        const square = document.createElement('span'); square.style.cssText = 'flex:none;width:40px;height:40px';
        document.querySelector('.profile-gear').before(square);
      });
      assert.deepEqual(await places(), before, phone ? 'on the phone' : 'on the PC');
    }
  });
});
