// Stanislaus 23.12.2026 – the profile menu is one menu for the PC and the phone: the user bar (picture, name, gear), a small
// plus in the curve of the line under it, the companies, Settings; the gear shows the account in the same place. The real menu
// and its real styles in a real renderer, with test companies and a stand-in RPC, on the phone a stand-in app over the port
// (company-leave-menu.test.mjs does the same). What it holds: every way to add a company and Settings, Export… and Delete…
// stay reachable; the account opens and closes in place and nothing jumps; only who may change the name, the picture and the
// devices gets the controls; the bar keeps room for a second line under the name and a 40 px square before the gear (My ID).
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

test('the profile menu: one menu for the PC and the phone', { timeout: 240_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { ProfileButton } from './src/ui/shell/ProfileMenu.tsx';
      import { ConfirmHost } from './src/ui/lib/dialog.tsx';
      import { deviceList } from './src/ui/lib/devices.ts';
      import { people } from './src/ui/lib/people.ts';
      import { isMobile } from './src/ui/lib/platform.ts';
      import { route } from './src/ui/lib/router.ts';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { session } from './src/ui/lib/session.ts';
      import { settings, usage } from './src/ui/lib/store.ts';
      import { startNativePort } from './src/ui/pwa/native-port.ts';
      import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
      import { companyList } from './src/ui/settings/settings-lists.ts';
      window.rpcCalls = [];
      window.fixture = { companies: [], devices: [], ceo: true };
      rpc.call = async (method, params) => {
        window.rpcCalls.push({ method, params });
        const { fixture } = window;
        if (method === 'companies.list' && fixture.failing) throw new Error('not now');
        if (method === 'companies.list') return { companies: fixture.companies };
        if (method === 'devices.list') return fixture.devices;
        if (method === 'remote.state') return { self: { ceo: fixture.ceo }, hosts: [], incoming: [] };
        if (method === 'companies.export') return { path: params.dir + '\\\\Export', secrets: 2 };
        if (method === 'settings.update') return { ...settings.value, profile: { ...settings.value.profile, ...params.profile } };
        if (method === 'profiles.save') {
          for (const entry of fixture.companies) if (entry.current) entry.profile = { ...entry.profile, ...params };
          settings.value = { ...settings.value, profile: { ...settings.value.profile, ...params } };
        }
        if (method === 'devices.revoke') fixture.devices = fixture.devices.filter((one) => one.id !== params.id);
        return { ok: true };
      };
      window.app = { deviceList, people, route, session, settings, usage, companyList };
      if (window.phoneTest) { startNativePort(); startPhoneShell(); isMobile.value = true; }
      rpc.status.value = 'open';
      window.show = () => render(h('div', { class: window.phoneTest ? 'mobile-shell' : undefined, style: 'padding:24px' }, h(ProfileButton, { placement: 'bottom-end' }), h(ConfirmHost, {})), document.getElementById('root'));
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

  const pcFixture = ({ devices, name = 'Test Person', picture = true, only, failing }) => {
    const { portrait, logo, app, fixture } = window;
    fixture.failing = failing;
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
    assert.equal(await menu.locator('.profile-pair').first().locator('.company-pic').count(), 2, 'the company’s and the person’s picture side by side');
    await shoot('pc-list');
    await shoot('pc-list-dark', 'dark');

    // The plus: small, inside the pocket of the line, and no part of the first row under it.
    const [plus, row] = await Promise.all([button('Add a company').boundingBox(), page.getByRole('menuitemcheckbox', { name: /Harbor Lab/ }).boundingBox()]);
    assert.ok(plus.width <= 32 && plus.height <= 32, `a small plus (${plus.width}×${plus.height})`);
    const more = await button('More for Harbor Lab').boundingBox();
    assert.ok(Math.max(row.x + row.width, more.x + more.width) <= plus.x, 'the first row and its ⋯ end before the plus');

    const add = async (choice) => { await button('Add a company').click(); await page.getByRole('menuitem', { name: choice }).click(); };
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
    assert.equal(await button('Add a company').count(), 0, 'no plus here');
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
    // Not every browser says "blur" for a field that leaves the page while it has the focus: only one the menu asks for counts here.
    await page.evaluate(() => {
      const { blur } = HTMLElement.prototype;
      let asked = false;
      HTMLElement.prototype.blur = function () { asked = true; blur.call(this); asked = false; };
      for (const kind of ['blur', 'focusout']) addEventListener(kind, (event) => { if (!asked) event.stopImmediatePropagation(); }, true);
    });
    await field.fill('Test Meadow');
    await page.keyboard.press('Escape');
    await menu.getByRole('button', { name: 'Test Meadow', exact: true }).waitFor({ timeout: 5000 });
    assert.deepEqual(await calls('profiles.save'), [{ method: 'profiles.save', params: { name: 'Test Orchard' } }, { method: 'profiles.save', params: { name: 'Test Meadow' } }]);

    // The picture: with one there it asks which; the question lies over the account and closes alone.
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

  await t.test('the PC: Remove asks the question of Settings › Devices, and only a yes removes; this device and other people’s have none', async () => {
    const { page, errors, account, button, gear, calls, open } = await start(false, pcFixture, { devices: pcDevices() });
    await open();
    await gear.click();
    await button('Remove Laptop').waitFor({ timeout: 5000 });
    const text = await account.innerText();
    assert.match(text, /Desk PC\s+This device/);
    assert.match(text, /Test Phone\s+Last seen/);
    assert.doesNotMatch(text, /Kim/, 'only my own devices');
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 2);
    assert.equal(await button('Remove Desk PC').count(), 0, 'this device has no Remove');
    await button('Remove Laptop').click();
    const question = account.getByRole('alert');
    assert.match(await question.innerText(), /^Remove Laptop\? It leaves the company on every device at once\. It comes back only after Accept/);
    await account.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.deepEqual(await calls('devices.revoke'), [], 'Cancel removes nothing');
    await button('Remove Laptop').click();
    await account.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'devices.revoke'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('devices.revoke'), [{ method: 'devices.revoke', params: { id: 'pc-2' } }]);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the PC: a user who is no CEO has the same Remove', async () => {
    const { page, account, button, gear, open } = await start(false, pcFixture, { devices: pcDevices() });
    await page.evaluate(() => { window.fixture.ceo = false; });
    await open();
    await gear.click();
    await button('Remove Laptop').waitFor({ timeout: 5000 });
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 2);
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
    assert.equal(await one.button('Add a company').count(), 1);
    await one.shoot('pc-one-company');
    await one.gear.click();
    // Without a picture there is nothing to ask: the press goes straight to the files.
    const [chooser] = await Promise.all([one.page.waitForEvent('filechooser', { timeout: 5000 }), one.button('Change your picture').click()]);
    assert.ok(chooser);
    assert.deepEqual(one.errors, []);

    // A test profile knows no list: a straight line, no plus, and Settings.
    const none = await start(false, pcFixture, { devices: pcDevices(), only: 0 });
    await none.open();
    assert.equal(await none.button('Add a company').count(), 0);
    assert.equal(await none.page.getByRole('menuitem', { name: /^Settings/ }).count(), 1);
    await none.shoot('pc-no-list');
    assert.deepEqual(none.errors, []);

    // On a real PC the list always has the open company; while it is read, or when that failed, the plus is there all the same.
    const failed = await start(false, pcFixture, { devices: pcDevices(), only: 0, failing: true });
    await failed.open();
    await failed.button('Add a company').click();
    await failed.page.getByRole('menuitem', { name: /^New company/ }).waitFor({ timeout: 5000 });
  });

  const OWNER = ['devices.list', 'devices.revoke', 'files.upload', 'files.uploadChunk', 'profiles.save', 'remote.state', 'settings.update', 'usage.list'];
  const phoneFixture = ({ devices, methods, plans, name = 'Test Person', list = 3 }) => {
    const { portrait, logo, app, fixture } = window;
    app.session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: methods };
    app.settings.value = { profile: { name, company: 'Harbor Lab' } };
    app.usage.value = plans;
    fixture.devices = devices;
    const me = portrait('#cfe3dc', '#2f5d50', '#5b3a26');
    window.toPage({ t: 'status', connected: true, leave: true });
    window.toPage({ t: 'companies', list: [
      { id: 'harbor', name: 'Harbor Lab', current: true, person: name, avatar: me, logo: logo('#23303f', '#ffd27a') },
      { id: 'north', name: 'Northlight Studio', person: 'Kim Berger', avatar: portrait('#f1d9c0', '#8c4a2f', '#1f1a17'), logo: logo('#7a3e9d', '#ffffff') },
      { id: 'field', name: 'Fieldnotes', person: 'Test Person' },
    ].slice(0, list) });
  };
  const plans = [usage('a1', 'claude', 'Studio', 62), usage('a2', 'claude', 'Home', 18), usage('a3', 'codex', 'Studio', 91)];

  await t.test('the phone: the same bar and plus; the plus opens the app’s scanner; the rings stand right above Settings', async () => {
    const { page, errors, menu, button, open, shoot } = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans });
    await open();
    await page.getByRole('menuitemcheckbox', { name: /Fieldnotes/ }).waitFor({ timeout: 5000 });
    assert.deepEqual(await inside(page), [], 'nothing runs out of the sheet');
    const text = await menu.innerText();
    assert.doesNotMatch(text, /online|PCs/, 'no count of devices');
    assert.equal(await page.getByRole('menuitem', { name: /Add a company/ }).count(), 0, 'the row is gone');
    const [last, rings, settingsRow] = await Promise.all([page.getByRole('menuitemcheckbox', { name: /Fieldnotes/ }), menu.locator('.profile-quota'), page.getByRole('menuitem', { name: /^Settings/ })].map((el) => el.boundingBox()));
    assert.ok(last.y + last.height <= rings.y && rings.y + rings.height <= settingsRow.y, 'companies, rings, Settings');
    assert.ok(rings.height > 20, 'the rings are there');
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

  await t.test('the phone: the account in the same sheet; the PC that answers it has a Remove too, this phone has none', async () => {
    const { page, errors, menu, account, button, gear, calls, open, shoot } = await start(true, phoneFixture, { devices: pcDevices(), methods: OWNER, plans });
    await open();
    const before = await barBox(page);
    await gear.click();
    await account.waitFor({ timeout: 5000 });
    await button('Remove Laptop').waitFor({ timeout: 5000 });
    assert.deepEqual(await barBox(page), before, 'the bar, the picture and the gear stay where they are');
    assert.equal(await page.locator('.popover').count(), 1, 'one sheet');
    assert.deepEqual(await inside(page), [], 'nothing runs out of the sheet');
    assert.match(await account.innerText(), /Test Phone\s+This device/);
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 2, 'the laptop and the PC this phone is connected to');
    assert.equal(await button('Remove Desk PC').count(), 1);
    assert.equal(await button('Remove Test Phone').count(), 0, 'this device has no Remove here');
    assert.equal(await account.locator('.profile-quota').count(), 0, 'no rings here');
    await shoot('phone-account');
    await shoot('phone-account-dark', 'dark');
    await page.getByRole('textbox', { name: 'Your name', exact: true }).fill('Test Meadow');
    await account.getByRole('button', { name: 'Back', exact: true }).click();
    await menu.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'settings.update'), undefined, { timeout: 5000 });
    assert.deepEqual(await calls('settings.update'), [{ method: 'settings.update', params: { profile: { name: 'Test Meadow' } } }]);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the phone: without the right to it, no field, no pencil and no Remove; an empty list keeps the plus', async () => {
    const { page, errors, menu, account, button, gear, open } = await start(true, phoneFixture, { devices: pcDevices(), methods: ['devices.list', 'remote.state'], plans: [], name: LONG, list: 0 });
    await open();
    assert.equal(await button('Add a company').count(), 1);
    assert.equal(await menu.getByRole('menuitem', { name: /^Settings/ }).count(), 1);
    await gear.click();
    await account.getByText('Laptop', { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(200); // the answer that would bring the buttons
    assert.equal(await page.getByRole('textbox').count(), 0);
    assert.equal(await button('Change your picture').count(), 0);
    assert.equal(await account.getByRole('button', { name: /^Remove / }).count(), 0);
    assert.deepEqual(await inside(page), [], 'a long name stays in the bar');
    assert.deepEqual(errors, [], 'no page errors');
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
