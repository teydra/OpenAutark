// Moonwalk's two rows in Settings › Models, on a PC and on a phone: the model it works with, and the way to faster presses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { defaultSettings } from '../../src/runtime/settings/defaults.ts';

test('Settings › Models holds Moonwalk\'s model and shows a ChatGPT plan the way to faster presses', { timeout: 90000 }, async t => {
  const root = path.resolve(import.meta.dirname, '../..');
  const shots = process.env.SCREENSHOTS;
  const bundle = opts => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...opts,
  });
  const { outputFiles: [script] } = await bundle({ stdin: { resolveDir: root, contents: `
    import { render, h } from 'preact';
    import { isMobile } from './src/ui/lib/platform.ts';
    import { session } from './src/ui/lib/session.ts';
    import { route, startRouter } from './src/ui/lib/router.ts';
    import { accounts, settings } from './src/ui/lib/store.ts';
    import { Settings } from './src/ui/settings/Settings.tsx';
    window.connect = list => {accounts.value = list;};
    window.show = (data, phone) => {
      isMobile.value = phone;
      session.value = {allowedMethods:['settings.get','settings.update','accounts.add']};
      settings.value = data;
      startRouter();
      route.value = {view:'settings',section:'models'};
      render(h(Settings, {home:phone}), document.getElementById('app'));
    };
  ` } });
  const { outputFiles: [css] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  for (const width of [1280, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => console.error(e.message));
    await page.route('**/*', route => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root,'assets/icons',icon) } :
        { contentType:'text/html', body:'<!doctype html><body><div id="app" style="display:flex;height:100vh"></div></body>' });
    });
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: css.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate(([settings, phone]) => window.show(settings, phone), [defaultSettings(), width === 360]);
    const group = page.locator('#settings-using');
    await group.getByText('Moonwalk’s model', { exact: true }).waitFor();
    await group.getByText(/It comes with a GitHub Copilot plan or an OpenAI key/).waitFor();
    const account = { label: 'Test', auth: 'cli', enabled: true, priority: 0, createdAt: 1, state: 'ok' };
    const plan = { ...account, id: 'plan', provider: 'codex', plan: 'prolite', email: 'person@example.com' };
    await page.evaluate(list => window.connect(list), [plan]);
    await group.getByText('Make Moonwalk much faster', { exact: true }).waitFor();
    await group.getByRole('button',{name:'Let the AI set it up',exact:true}).waitFor();
    await group.scrollIntoViewIfNeeded();
    if (shots) await page.screenshot({path:path.join(shots,'moonwalk-credit-'+width+'.png')});
    await group.getByRole('button',{name:'Enter a key myself',exact:true}).click();
    await page.getByText(/Key for person@example.com/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out sideways');
    await page.evaluate(list => window.connect(list), [plan, { ...account, id: 'key', provider: 'openai', auth: 'key' }]);
    await group.getByText(/OpenAI’s decision model picks each press/).waitFor();
    if (shots) await page.screenshot({path:path.join(shots,'moonwalk-model-'+width+'.png')});
    await page.close();
  }
});
