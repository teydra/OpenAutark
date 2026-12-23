// Stanislaus 21.12.2026 – a company's ⋯ › Delete… asks one question: delete it from this device, or remove the person from it. The real profile menu
// and confirm dialog in a real renderer, with a stand-in RPC (no runtime: a full window shows only its own one company, so the
// ⋯ of another one cannot be reached there) and a stand-in Android shell over the port (no phone). Checks what each answer
// sends – companies.leave, companies.remove, the app's {t:'leave', id, all} – and that Cancel sends nothing; an older app
// (no leave:true in its 'status') gets no ⋯. SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';

test('Delete… asks: from this device, or the person from the company – on the PC and in the phone app', { timeout: 120_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { ProfileButton } from './src/ui/shell/ProfileMenu.tsx';
      import { ConfirmHost } from './src/ui/lib/dialog.tsx';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { startNativePort } from './src/ui/pwa/native-port.ts';
      import { startPhoneShell } from './src/ui/pwa/phone-companies.ts';
      window.rpcCalls = [];
      rpc.call = async (method, params) => {
        window.rpcCalls.push({ method, params });
        if (method === 'companies.list') return { companies: window.fixtureCompanies ?? [] };
        if (method === 'devices.list') return [];
        if (method === 'companies.offers') return { offers: [] };
        return { ok: true };
      };
      import { companyList } from './src/ui/settings/settings-lists.ts';
      if (window.phoneTest) { startNativePort(); startPhoneShell(); }
      // No session here (its reads are not allowed yet), so the PC's list is put in place as companies.list would.
      if (window.fixtureCompanies) companyList.items.value = window.fixtureCompanies;
      render(h('div', { style: 'padding:24px' }, h(ProfileButton, { placement: 'bottom-end' }), h(ConfirmHost, {})), document.getElementById('root'));
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  const open = async (options, init) => {
    const page = await (await browser.newContext(options)).newPage();
    // Only the fixture and the app's own icons; no other traffic.
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(init);
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    return { page, errors };
  };
  // A real tap on the choice's row (the radio itself may be styled out of sight).
  const pick = (dialog, label) => dialog.locator('label.dialog-choice', { hasText: label }).click();
  const shoot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  await t.test('the PC: ⋯ › Delete… › "Remove <person> from <company>" is companies.leave, "Delete from this device" companies.remove, Cancel nothing', async () => {
    const { page, errors } = await open({ viewport: { width: 1000, height: 760 } }, () => {
      // The desktop bridge's shape only (platform.ts reads connect); no Electron, no real company.
      window.workforce = { connect() {}, platform: 'win32', files: {} };
      window.fixtureCompanies = [
        { id: null, label: 'Teydra Lab', folder: 'workspace', current: true, role: 'owner', linkedPcs: [{ name: 'Laptop', online: true }] },
        { id: 'c-north', label: 'Northlight Studio', folder: 'company-2', current: false, running: true, role: 'employee', linkedPcs: [{ name: 'Studio PC', online: true }], profile: { id: 'p1', name: 'Kim Berger' } },
      ];
    });
    const dialog = page.getByRole('dialog', { name: 'Delete Northlight Studio?' });
    const ask = async () => {
      await page.getByRole('button', { name: 'Profile menu' }).click();
      await page.getByRole('button', { name: 'More for Northlight Studio' }).click({ timeout: 5000 }).catch(async (error) => {
        throw new Error(`${error.message}\npage errors: ${errors.join(' | ')}\npage: ${await page.evaluate(() => document.body.innerText)}`);
      });
      const row = page.getByRole('menuitem', { name: /Delete…/ });
      assert.match((await row.textContent()) ?? '', /From this device or all your devices/);
      await row.click();
      await dialog.waitFor({ timeout: 5000 });
    };
    const sent = () => page.evaluate(() => window.rpcCalls.filter(({ method }) => method === 'companies.leave' || method === 'companies.remove'));

    await ask();
    const here = dialog.getByRole('radio', { name: /Delete from this device/ });
    const all = dialog.getByRole('radio', { name: /Remove Kim Berger from Northlight Studio/ });
    assert.equal(await here.isChecked(), true, 'this device is picked first');
    assert.equal(await all.isChecked(), false);
    const text = (await dialog.textContent()) ?? '';
    assert.match(text, /Your other devices keep it/);
    assert.match(text, /one that is off now deletes it when it next connects/);
    await pick(dialog, 'Remove Kim Berger');
    assert.equal(await all.isChecked(), true);
    await shoot(page, 'pc-delete-question');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await sent(), [], 'Cancel sends nothing');

    await ask();
    await pick(dialog, 'Remove Kim Berger');
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'companies.leave'), undefined, { timeout: 5000 });
    assert.deepEqual(await sent(), [{ method: 'companies.leave', params: { id: 'c-north' } }]);

    await ask();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.waitForFunction(() => window.rpcCalls.some(({ method }) => method === 'companies.remove'), undefined, { timeout: 5000 });
    assert.deepEqual(await sent(), [{ method: 'companies.leave', params: { id: 'c-north' } }, { method: 'companies.remove', params: { id: 'c-north' } }]);
    assert.deepEqual(errors, [], 'no page errors');
  });

  await t.test('the phone app: the same ⋯ once the app says leave:true, and its answer goes to the app', async () => {
    const { page, errors } = await open({ viewport: { width: 360, height: 740 }, userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' }, () => { window.phoneTest = true; });
    await page.evaluate(() => {
      const { port1, port2 } = new MessageChannel();
      window.shellMessages = [];
      port1.onmessage = ({ data }) => window.shellMessages.push(JSON.parse(data));
      window.toPage = (message) => port1.postMessage(JSON.stringify(message)); // the app sends JSON strings
      window.postMessage('autark-port', location.origin, [port2]);
    });
    const list = [{ id: 'lab', name: 'Teydra Lab', current: true, person: 'Stanislaus' }, { id: 'north', name: 'Northlight Studio', person: 'Kim' }];
    await page.evaluate((rows) => { window.toPage({ t: 'status', connected: true }); window.toPage({ t: 'companies', list: rows }); }, list);
    const menuButton = page.getByRole('button', { name: 'Profile menu' });
    await menuButton.click();
    await page.getByRole('menuitemcheckbox', { name: /Northlight Studio/ }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByRole('button', { name: 'More for Northlight Studio' }).count(), 0, 'an older app (no leave:true) gets no ⋯');
    await page.keyboard.press('Escape');

    await page.evaluate(() => window.toPage({ t: 'status', connected: true, leave: true }));
    const dialog = page.getByRole('dialog', { name: 'Delete Northlight Studio?' });
    const ask = async () => {
      await menuButton.click();
      await page.getByRole('button', { name: 'More for Northlight Studio' }).click({ timeout: 5000 });
      const row = page.getByRole('menuitem', { name: /Delete…/ });
      assert.match((await row.textContent()) ?? '', /From this device or all your devices/);
      await row.click();
      await dialog.waitFor({ timeout: 5000 });
    };
    const leaves = () => page.evaluate(() => window.shellMessages.filter(({ t }) => t === 'leave' || t === 'forget' || t === 'switch'));

    await ask();
    assert.equal(await dialog.getByRole('radio', { name: /Delete from this device/ }).isChecked(), true, 'this phone is picked first');
    assert.match((await dialog.textContent()) ?? '', /one that is off now deletes it when it next connects/);
    await pick(dialog, 'Remove Kim from Northlight Studio');
    await shoot(page, 'phone-delete-question');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await leaves(), [], 'Cancel sends nothing, and the ⋯ switches nothing');

    await ask();
    await pick(dialog, 'Remove Kim from Northlight Studio');
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.waitForFunction(() => window.shellMessages.some(({ t }) => t === 'leave'), undefined, { timeout: 5000 });
    assert.deepEqual(await leaves(), [{ t: 'leave', id: 'north', all: true }]);

    await ask();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.waitForFunction(() => window.shellMessages.filter(({ t }) => t === 'leave').length === 2, undefined, { timeout: 5000 });
    assert.deepEqual(await leaves(), [{ t: 'leave', id: 'north', all: true }, { t: 'leave', id: 'north', all: false }]);

    // The longest names stay readable: the choices wrap, nothing runs out of the dialog.
    const [company, person] = ['Weingut Sonnenhang & Söhne Familienbetrieb Gesellschaft mbH', 'Maximiliana Hohenberger-Winterfeld'];
    await page.evaluate((rows) => { document.documentElement.dataset.theme = 'system'; window.toPage({ t: 'status', connected: true, leave: true, offers: true }); window.toPage({ t: 'companies', list: rows }); }, [list[0], { id: 'north', name: company, person }]);
    await menuButton.click();
    await page.getByRole('button', { name: `More for ${company}` }).click({ timeout: 5000 });
    await page.getByRole('menuitem', { name: /Delete…/ }).click();
    const long = page.getByRole('dialog');
    await long.getByRole('radio', { name: `Remove ${person} from ${company}` }).waitFor({ state: 'attached', timeout: 5000 });
    assert.match((await long.textContent()) ?? '', /add it to this device again/);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('[role=dialog] *')].some((el) => el.getBoundingClientRect().right > innerWidth)), false);
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(250);
      await shoot(page, `phone-delete-long-names-${colorScheme}`);
    }
    assert.deepEqual(errors, [], 'no page errors');
  });
});
