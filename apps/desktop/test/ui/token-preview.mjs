// Take matching photos of real renderer routes with isolated bakery fixtures, never the owner's profile.
// Run after npm run build: xvfb-run -a node test/ui/token-preview.mjs <output> [--pwa]
// --pwa uses installed Chrome/Edge at 390×844, without launching Electron or driving a real phone.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, chromium } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { connect, ownPageUrl, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const output = path.resolve(process.argv[2] ?? path.join(root, 'test-results', 'token-preview'));
const pwa = process.argv.includes('--pwa');
const profile = await mkdtemp(path.join(tmpdir(), 'autark-token-preview-'));
await mkdir(output, { recursive: true });

let rpc, app, page, runtime, browser;
try {
  if (pwa) {
    runtime = await startRuntime({ dataDir: profile });
    rpc = runtime.client;
    browser = await chromium.launch({ channel: detectChannel() });
    page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(ownPageUrl(runtime));
  } else {
    app = await electron.launch({
      executablePath: path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
      args: [root], cwd: root, timeout: 60_000, env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
    });
    page = await app.firstWindow();
    const info = await runtimeInfo(profile);
    rpc = await connect(info.port, info.token, 'cli');
  }
  await rpc.call('settings.update', { onboarding: { step: 'done' }, preferences: { theme: pwa ? 'dark' : 'system' } });
  const manager = (await rpc.call('agents.list')).find((a) => a.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Bäckerei Huber', agentIds: [manager.id] });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Bitte den Flyer fürs Samstagsangebot vorbereiten.' });
  for (const [index, title] of ['Roggenmehl bei Mühle Berger bestellen', 'Rechnung für den neuen Ofen prüfen'].entries()) {
    await rpc.call('tasks.addLine', { text: title, private: true, clientId: `bakery-${index}` });
  }
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.waitForSelector(pwa ? '.mobile-shell' : '.shell');
  for (const [width, height] of (pwa ? [[390, 844]] : [[1440, 900], [390, 844]])) {
    await app?.evaluate(({ BrowserWindow }, [w, h]) => {
      const [win] = BrowserWindow.getAllWindows();
      win.setMinimumSize(320, 480);
      win.setSize(w, h);
    }, [width, height]);
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      for (const scale of [1, 1.4]) {
        await page.evaluate((ratio) => {
          for (const key of ['--ui-text', '--text-size', '--chat-zoom']) document.documentElement.style.setProperty(key, String(ratio));
        }, scale);
        for (const [name, route, target] of [
          ['chat', `#/chat/${chat.id}`, '.chat-title-button'], ['tasks', '#/tasks', '.tasks-page'], ['settings', '#/settings/general', '.set-row'],
        ]) {
          await page.evaluate((hash) => { location.hash = hash; }, route);
          await page.locator(target).first().waitFor({ timeout: 10_000 });
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          await page.waitForTimeout(220);
          const paint = await page.evaluate(() => ({
            scheme: getComputedStyle(document.documentElement).colorScheme,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }));
          assert.equal(paint.scheme, scheme);
          assert.equal(paint.overflow, 0, `${name}/${width}/${scheme}/${scale} page overflow`);
          await page.screenshot({ path: path.join(output, `${name}-${pwa ? 'pwa-' : ''}${width}-${scheme}-${scale}.png`) });
          if (name === 'chat' && !pwa && width === 1440 && scale === 1) {
            await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur());
            assert.equal(await page.locator('.composer:focus-within').count(), 0, 'the composer is at rest');
            await page.waitForTimeout(160);
            await page.screenshot({ path: path.join(output, `chat-1440-${scheme}-rest.png`) });
          }
        }
      }
    }
  }

  // Test the shipped compatibility contract on a live reload, not a reconstruction:
  // a pre-redesign CSS file using old names + system-dark still wins and flips with the OS.
  if (pwa) {
    const shippedPath = path.join(profile, 'theme.css');
    await writeFile(shippedPath, `
      :root { --surface: papayawhip; }
      @media (prefers-color-scheme: dark) { :root[data-theme=system] { --surface: navy; } }
    `);
    const sees = async (target) => page.waitForFunction(
      (value) => getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() === value,
      target, { timeout: 15_000 },
    );
    await sees('navy');
    await page.emulateMedia({ colorScheme: 'light' });
    await sees('papayawhip');
  }
  assert.deepEqual(errors, [], 'no renderer page errors');
} finally {
  if (runtime) await runtime.stop();
  else rpc?.close?.();
  await browser?.close();
  await app?.close().catch(() => undefined);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
