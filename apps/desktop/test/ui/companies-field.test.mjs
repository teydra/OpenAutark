// Stanislaus 23.12.2026 – "Companies" at the bottom of Settings › Devices, on the PC and in the phone app: folded first, then every
// company on the person's other devices with its icon and "Add to this device" – one tap. The real Devices page in a real
// renderer, with a stand-in RPC (no runtime) and a stand-in Android shell over the port (no phone). Checks what is shown and
// what each tap sends: companies.addHere, companies.open, the join with its code where an Accept is needed, the app's
// {t:'offerAdd', key}; an offline holder has no button; an older app has no field; nothing scrolls sideways.
// SCREENSHOTS=<folder> keeps the pictures (light and dark).
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const LONG = 'Weingut Sonnenhang & Söhne Familienbetrieb Gesellschaft mbH';

const fixture = `
  import { h, render } from 'preact';
  import { DevicesGroup } from './src/ui/settings/DevicesGroup.tsx';
  import { ConfirmHost } from './src/ui/lib/dialog.tsx';
  import { rpc } from './src/ui/lib/rpc.ts';
  import { session } from './src/ui/lib/session.ts';
  import { platform } from './src/ui/lib/platform.ts';
  import { startNativePort } from './src/ui/pwa/native-port.ts';
  import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
  const desktop = platform === 'desktop';
  const now = Date.now();
  const device = (n, id, name, kind, extra) => ({ id, n, user: 1, userName: 'Kim Berger', name, kind, role: kind === 'pc' ? 'home' : 'client', fingerprint: String(n).padEnd(64, '0'),
    addresses: [], caps: kind === 'pc' ? { version: '0.3.76' } : {}, status: 'offline', self: false, pairedAt: now - n * 864e5, ...extra });
  const answers = {
    'devices.list': () => [device(1, 'dev_office', 'Office PC', 'pc', { self: true, status: 'online' }), device(2, 'dev_laptop', 'Laptop', 'pc', { status: 'online', via: 'direct' }),
      device(3, 'dev_phone', 'Samsung Galaxy S9', 'phone', { lastSeenAt: now - 60e3 })],
    'companies.list': () => ({ companies: [{ id: null, label: 'Teydra Lab', folder: 'workspace', current: true, role: 'owner', profile: { id: 'p1', name: 'Kim Berger' }, linkedPcs: [] }] }),
    'companies.offers': () => ({ offers: window.offers }),
    'companies.open': () => ({ ok: true }),
    'profiles.createCompany': () => ({ id: 'company-10' }),
    'companies.addHere': ({ key }) => {
      const row = window.offers.find((offer) => offer.key === key);
      if (row.ask) return { ask: true, code: '123456789' };
      window.offers = window.offers.filter((offer) => offer !== row);
      return { ok: true, id: 'company-9' };
    },
  };
  window.rpcCalls = [];
  rpc.call = async (method, params) => { window.rpcCalls.push({ method, params }); return (answers[method] ?? (() => { throw new Error('not in this test'); }))(params); };
  rpc.status.value = 'open';
  session.value = desktop ? { kind: 'owner', allowedMethods: ['devices.list', 'companies.offers', 'companies.list'] } : { kind: 'device', device: 'dev_phone', allowedMethods: ['devices.list'] };
  if (!desktop) { startNativePort(); startPhoneShell(); }
  document.documentElement.dataset.theme = 'system';
  render(h('div', { class: desktop ? 'settings-view' : 'mobile-shell settings-view' }, h('div', { class: 'settings-body' }, h('div', { class: 'settings-content', 'data-section': 'devices' }, h(DevicesGroup, {})))), document.getElementById('root'));
  render(h(ConfirmHost, {}), document.body.appendChild(document.createElement('div')));
`;

test('Companies: folded at the bottom of Devices, one tap adds one, on the PC and in the phone app', { timeout: 180_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({ stdin: { resolveDir: root, contents: fixture } });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  /** Runs in the page: a company's icon as the app makes one, a small picture in one color. */
  const paint = () => {
    window.icon = (color) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
      const pen = canvas.getContext('2d');
      pen.fillStyle = color; pen.fillRect(0, 0, 64, 64);
      pen.fillStyle = '#fff'; pen.beginPath(); pen.arc(32, 32, 16, 0, 7); pen.fill();
      return canvas.toDataURL('image/png');
    };
  };
  const open = async (options, init, arg) => {
    const page = await (await browser.newContext(options)).newPage();
    // Only the fixture and the app's own icons; no other traffic.
    await page.route('**/*', (route) => {
      const file = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(file ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', file) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(paint);
    await page.addInitScript(init, arg);
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    const field = page.locator('#settings-companies');
    const head = field.getByRole('button', { name: /^Companies/ });
    const row = (name) => page.locator('.company-offer', { hasText: name });
    const shoot = async (name, target = page) => {
      if (!shots) return;
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.waitForTimeout(250);
        await target.screenshot({ path: path.join(shots, `${name}-${colorScheme}.png`) });
      }
      await page.emulateMedia({ colorScheme: 'light' });
    };
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('#settings-companies *')].some((el) => el.getBoundingClientRect().right > innerWidth + 1));
    return { page, errors, field, head, row, shoot, sideways };
  };

  await t.test('the PC', async () => {
    const { page, errors, field, head, row, shoot, sideways } = await open({ viewport: { width: 1100, height: 900 } }, (long) => {
      window.workforce = { connect() {}, platform: 'win32', files: {} }; // the desktop bridge's shape only
      window.offers = [
        { key: 'north', name: 'Northlight Studio', icon: window.icon('#b4432f'), on: 'Laptop' },
        { key: 'shop', name: 'Side Shop', icon: window.icon('#2f7a4a'), on: 'teydra-server', off: true },
        { key: 'wine', name: long, on: 'Laptop', ask: true },
      ];
    }, LONG);
    const calls = (method) => page.evaluate((name) => window.rpcCalls.filter((call) => call.method === name).map((call) => call.params), method);
    await head.waitFor({ timeout: 10_000 });
    assert.equal(await head.getAttribute('aria-expanded'), 'false', 'folded first');
    assert.equal(await page.locator('.company-offer').count(), 0);
    await field.getByText('3 to add').waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => document.querySelector('.settings-content').lastElementChild.id), 'settings-companies', 'the last thing on the page');
    await field.scrollIntoViewIfNeeded();
    await shoot('pc-1-folded');

    await head.click();
    await row('Northlight Studio').waitFor({ timeout: 5000 });
    assert.equal(await row('Northlight Studio').locator('img').count(), 1, 'its icon');
    assert.match(await row('Northlight Studio').textContent(), /On Laptop/);
    assert.match(await row('Side Shop').textContent(), /Offline now\. Turn on teydra-server to add Side Shop\./);
    assert.equal(await row('Side Shop').getByRole('button').count(), 0, 'nothing to press while its device is off');
    assert.match(await row(LONG).textContent(), /This device was removed from .+ Adding it again needs Accept on a device that is in it\./);
    assert.equal(await sideways(), false);
    await field.scrollIntoViewIfNeeded();
    await shoot('pc-2-open');

    await row('Northlight Studio').getByRole('button', { name: 'Add to this device' }).click();
    await row('Northlight Studio').getByRole('button', { name: 'Open' }).waitFor({ timeout: 5000 });
    assert.deepEqual(await calls('companies.addHere'), [{ key: 'north' }], 'one tap, one call');
    assert.match(await row('Northlight Studio').textContent(), /Added to this device/);
    await field.getByText('2 to add').waitFor({ timeout: 5000 });
    await row(LONG).getByRole('button', { name: 'Add to this device' }).click();
    await row(LONG).getByText('Go on in the window that just opened.').waitFor({ timeout: 5000 });
    assert.equal(await row(LONG).getByRole('button', { name: 'Add to this device' }).isEnabled(), true, 'the window may be closed without asking: the tap stays');
    assert.deepEqual(await calls('profiles.createCompany'), [{ start: 'join', code: '123456789', own: true, profileId: 'p1' }], 'the join as the same user, the code filled in');
    await shoot('pc-3-added');
    await row('Northlight Studio').getByRole('button', { name: 'Open' }).click();
    assert.deepEqual(await calls('companies.open'), [{ id: 'company-9' }]);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the phone app', async () => {
    const { page, errors, field, head, row, shoot, sideways } = await open({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' }, () => { window.offers = []; });
    await page.evaluate(() => {
      const { port1, port2 } = new MessageChannel();
      window.shellMessages = [];
      port1.onmessage = ({ data }) => window.shellMessages.push(JSON.parse(data));
      window.toPage = (message) => port1.postMessage(JSON.stringify(message)); // the app sends JSON strings
      window.postMessage('autark-port', location.origin, [port2]);
    });
    const say = (message) => page.evaluate((msg) => window.toPage(msg), message);
    const taps = () => page.evaluate(() => window.shellMessages.filter(({ t }) => t === 'offerAdd'));
    await say({ t: 'status', connected: true, leave: true });
    await page.getByText('Delete from this phone').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(300);
    assert.equal(await head.count(), 0, 'an older app cannot add: no field');
    await say({ t: 'status', connected: true, leave: true, offers: true });
    await head.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.shellMessages.some(({ t }) => t === 'offers'), undefined, { timeout: 5000 });
    const [red, green] = await page.evaluate(() => [window.icon('#b4432f'), window.icon('#2f7a4a')]);
    const list = [
      { key: 'north', name: 'Northlight Studio', icon: red, on: 'Laptop' },
      { key: 'shop', name: 'Side Shop', icon: green, on: 'teydra-server', off: true },
      { key: 'wine', name: LONG, on: 'Office PC', ask: true },
      { key: 'old', name: 'Old Mill', again: true },
    ];
    await say({ t: 'offers', list });
    await field.getByText('4 to add').waitFor({ timeout: 5000 });
    await field.scrollIntoViewIfNeeded();
    await shoot('phone-1-folded');
    await head.tap();
    await row('Northlight Studio').waitFor({ timeout: 5000 });
    assert.equal(await row('Northlight Studio').locator('img').count(), 1, 'its icon');
    assert.match(await row('Old Mill').textContent(), /You deleted it from this device/);
    assert.equal(await sideways(), false);
    const add = row('Northlight Studio').getByRole('button', { name: 'Add to this device' });
    assert.ok((await add.boundingBox()).height >= 36, 'big enough for a thumb');
    await page.setViewportSize({ width: 360, height: 1500 });
    await field.scrollIntoViewIfNeeded();
    await shoot('phone-2-open', field);
    await add.tap();
    await row('Northlight Studio').getByText('Adding it to this device…').waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.shellMessages.some(({ t }) => t === 'offerAdd'), undefined, { timeout: 5000 }); // the shell hears it as a message of its own, a moment after the row
    assert.deepEqual(await taps(), [{ t: 'offerAdd', key: 'north' }]);
    assert.equal(await row('Old Mill').getByRole('button').isDisabled(), true, 'one at a time');
    await say({ t: 'offerAdded', key: 'north', ok: true, id: 'c-north' });
    await say({ t: 'offers', list: list.slice(1) });
    await row('Northlight Studio').getByRole('button', { name: 'Open' }).waitFor({ timeout: 5000 });
    await row(LONG).getByRole('button', { name: 'Add to this device' }).tap();
    await say({ t: 'offerAdded', key: 'wine', asking: true, digits: '0472' });
    await row(LONG).getByText('Press Accept on one of your devices that is in').waitFor({ timeout: 5000 });
    await row(LONG).getByText('It shows the same code: 0472').waitFor({ timeout: 5000 });
    assert.equal(await sideways(), false);
    await shoot('phone-3-added', field);
    await page.locator('#settings-this-phone').scrollIntoViewIfNeeded();
    await shoot('phone-4-this-phone', page.locator('#settings-this-phone'));
    await row('Northlight Studio').getByRole('button', { name: 'Open' }).tap();
    await page.waitForFunction(() => window.shellMessages.some(({ t, id }) => t === 'switch' && id === 'c-north'), undefined, { timeout: 5000 });
    assert.deepEqual(errors, [], 'no page errors');
  });
});
