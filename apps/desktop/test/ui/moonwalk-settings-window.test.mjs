// The page in a Windows company and in the full Android app. The port sends status, never a setting to switch on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { defaultSettings } from '../../src/runtime/settings/defaults.ts';

test('Moonwalk explains unavailable starts and opens the phone gear without changing a switch', { timeout: 90000 }, async t => {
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
    import { settings } from './src/ui/lib/store.ts';
    import { startNativePort } from './src/ui/pwa/native-port.ts';
    import { desktopBubble } from './src/ui/shell/DesktopBubbleHandle.tsx';
    import { SettingsNav, settingsSearch } from './src/ui/settings/SettingsNav.tsx';
    import { Settings } from './src/ui/settings/Settings.tsx';
    import { moonSheetOpen } from './src/ui/workspace/moonwalk.ts';
    window.show = (data, phone) => {
      isMobile.value = phone;
      session.value = {allowedMethods:['tabs.get','moonwalk.start','moonwalk.state','settings.get','settings.update']};
      settings.value = data;
      if (phone) {
        startNativePort();
        const channel = new MessageChannel();
        window.tell = msg => channel.port1.postMessage(JSON.stringify(msg));
        window.messages = [];
        channel.port1.onmessage = ({ data }) => {
          const msg = JSON.parse(data);
          window.messages.push(msg);
          if (msg.t === 'agentsHere') window.tell({t:'agentsHere',on:true,screen:'on'});
          if (msg.t === 'bubble.hey') window.tell({t:'bubble.hey',ready:false});
        };
        window.postMessage('autark-port', '*', [channel.port2]);
        window.tell({t:'agentsHere',on:true,screen:'on'});
      }
      window.keys = moonKeys => {desktopBubble.value = { available:true,out:false,moonKeys };};
      window.keys(false);
      startRouter();
      route.value = {view:'settings'};
      settingsSearch.value = 'moonwalk';
      const app = document.getElementById('app');
      render(h(SettingsNav, {home:true}), app);
      window.content = () => render(h(Settings, {home:phone}), app);
      window.sheet = () => moonSheetOpen.value;
    };
  ` } });
  const { outputFiles: [css] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  for (const width of [1280, 360]) {
    const phone = width === 360;
    const page = await browser.newPage({ viewport: { width, height: 860 }, userAgent: phone ? 'AutarkAndroid/1' : 'Windows' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => console.error(e.message));
    await page.route('**/*', route => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root,'assets/icons',icon) } :
        { contentType:'text/html', body:'<!doctype html><body><div id="app" style="display:flex;height:100vh"></div></body>' });
    });
    if (!phone) await page.addInitScript(() => { window.workforce = {connect(){},platform:'win32',bubbleHandle: act => { window.action = act; }}; });
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: css.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate(([settings, phone]) => window.show(settings, phone), [defaultSettings(), phone]);
    await page.getByRole('button',{name:'Moonwalk',exact:true}).click();
    await page.evaluate(() => window.content());
    await page.getByText(/Hey Autark is off.*Hey Autark, Moonwalk, find my open orders/).waitFor();
    await page.getByText('Time limit per job', { exact: true }).waitFor();
    if (phone) {
      await page.getByRole('button',{name:'Set up',exact:true}).click();
      await page.waitForFunction(() => window.messages.some(m => m.t === 'bubble.gear'));
      assert.deepEqual(await page.evaluate(() => window.messages.find(m => m.t === 'bubble.gear')), {t:'bubble.gear'});
    } else {
      await page.getByText(/Ctrl\+Alt\+M is unavailable/).waitFor();
      await page.evaluate(() => window.keys(true));
      await page.getByText('Keyboard shortcut', { exact: true }).waitFor();
      await page.getByText(/Press Ctrl\+Alt\+M .* to start a browser job/).waitFor();
    }
    if (shots) for (const theme of ['light','dark']) {
      await page.evaluate(theme => {document.documentElement.dataset.theme = theme;},theme);
      await page.waitForTimeout(300);
      await page.screenshot({path:path.join(shots,'page-'+width+'-'+theme+'.png')});
    }
    if (phone) {
      await page.evaluate(() => window.tell({t:'agentsHere',on:true,screen:'off'}));
      await page.getByText('Phone use is off').waitFor();
      assert.equal(await page.getByText('From any app').count(),0);
    }
    await page.getByRole('button',{name:'Open Moonwalk'}).click();
    assert.equal(await page.evaluate(phone => phone ? window.sheet() : window.action,phone),phone ? true : 'moonwalk');
    await page.close();
  }
});
