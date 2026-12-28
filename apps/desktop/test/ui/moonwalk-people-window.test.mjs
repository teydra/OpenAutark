// Moonwalk for people (2.1.343) in the real app and runtime, no fake engine: one server on this PC is the website, the model
// behind a Claude key and the speech service. A person
//   * finds the field on a blank tab of the browser pane, and on a page behind the moon in the address row;
//   * types a job: the strip says what is done right now and for how long, with Stop; with the pane closed the status line
//     says it; at the end the answer stands there with the words of the page;
//   * stops a job, and speaks one into the same field;
//   * sets how long a job may take and its pace under Settings > Moonwalk, and both stay after a reload;
//   * does the same on the phone: the owner's paired phone opens the PC's pane, starts a job there and reads the answer.
// Owns: these checks and their pictures. Never: a real model, account or site, or how well a model works a page (test/e2e/browser-moonwalk*).
// Run: npm run build && node --test test/ui/moonwalk-people-window.test.mjs   SCREENSHOTS=<dir> keeps the pictures.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { wav } from './fixtures/b058/audio.mjs';
import { ANSWER, JOB, moonWorld, QUOTE, SPOKEN, useWorld } from './lib/moon-world.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const phoneBrowser = process.env.AUTARK_TEST_CHROMIUM ? { executablePath: process.env.AUTARK_TEST_CHROMIUM }
  : (() => { try { return { channel: detectChannel() }; } catch { return undefined; } })();
const PERSON_TOKEN = randomBytes(24).toString('hex'); // a test profile hands main the person token (main/runtime-link.ts personTokenOf)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 16 kHz mono PCM16 that rises and falls four times a second, so a take holds sound. */
function hum(seconds) {
  const data = Buffer.alloc(16_000 * seconds * 2);
  for (let i = 0; i < data.length / 2; i += 1) {
    const at = i / 16_000;
    const tone = [1, 2, 3, 4].reduce((sum, n) => sum + Math.sin(2 * Math.PI * 140 * n * at) / n, 0);
    data.writeInt16LE(Math.round(tone * 5500 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * at))), i * 2);
  }
  return wav(16_000, data);
}

test('a person gives Moonwalk a job on the PC and on the phone, sees its step, stops it and reads the answer', { timeout: 480_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-moon-people-'));
  const home = path.join(profile, 'home'); // no CLI login of the machine takes part
  const shots = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(home, { recursive: true });
  await mkdir(shots, { recursive: true });
  const voice = path.join(profile, 'hum.wav');
  await writeFile(voice, hum(30));
  const world = await moonWorld();
  const app = await electron.launch({
    executablePath: electronPath, cwd: root, timeout: 60_000,
    args: [root, '--mute-audio', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${voice}`],
    env: testNetworkEnv(profile, { HOME: home, USERPROFILE: home, WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  let db;
  let browser;
  const win = await app.firstWindow();
  t.after(async () => {
    await win.screenshot({ path: path.join(shots, 'last.png'), timeout: 5000 }).catch(() => undefined);
    await browser?.close().catch(() => undefined);
    db?.close();
    rpc?.close?.();
    await app.close().catch(() => undefined);
    await world.close();
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  win.setDefaultTimeout(20_000);
  const errors = [];
  win.on('pageerror', (error) => errors.push(`window: ${error.message}`));
  const until = async (what, read, ms = 45_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await read();
      if (value) return value;
      if (Date.now() > end) assert.fail(`waited for ${what}`);
      await sleep(150);
    }
  };
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const [one] = BrowserWindow.getAllWindows(); one.setMinimumSize(320, 480); one.setSize(w, h); }, [width, height]);
    await win.waitForTimeout(500);
  };
  const shot = async (name) => { await win.waitForTimeout(250); await win.screenshot({ path: path.join(shots, `${name}.png`) }); };
  /** The window as a person sees it, with the website: a page screenshot leaves that native surface out. */
  const windowShot = async (name) => {
    await win.waitForTimeout(400);
    const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer, screen }) => {
      const [one] = BrowserWindow.getAllWindows();
      const [width, height] = one.getSize();
      const windows = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height } });
      const own = windows.find((source) => source.id === one.getMediaSourceId());
      if (own || process.platform !== 'linux') return own?.thumbnail.toPNG().toString('base64');
      const display = screen.getDisplayMatching(one.getBounds());
      const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: display.size });
      const whole = screens.find((source) => source.display_id === String(display.id)) ?? screens[0];
      if (!whole) return undefined;
      const b = one.getContentBounds();
      return whole.thumbnail.crop({ x: b.x - display.bounds.x, y: b.y - display.bounds.y, width: b.width, height: b.height }).toPNG().toString('base64');
    });
    if (png) await writeFile(path.join(shots, `${name}.png`), Buffer.from(png, 'base64'));
  };
  /** Nothing of the strip is cut off or pushes the page sideways. */
  const fits = async (scope, who) => {
    const wrong = await scope.evaluate((bar) => {
      const box = bar.getBoundingClientRect();
      const out = [...bar.querySelectorAll('button, textarea, .moon-time, .moon-end-text')]
        .filter((node) => { const b = node.getBoundingClientRect(); return b.width > 0 && (b.left < box.left - 1 || b.right > box.right + 1); })
        .map((node) => node.getAttribute('aria-label') ?? node.textContent.trim().slice(0, 40));
      const wide = document.documentElement.scrollWidth > window.innerWidth + 1;
      return [...out, ...(wide ? ['the page scrolls sideways'] : [])];
    });
    assert.deepEqual(wrong, [], `${who}: the strip fits`);
  };

  await win.waitForSelector('.shell, .onboarding', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON_TOKEN, 'cli');
  await rpc.call('settings.update', { onboarding: { completed: true, step: 'done' } });
  await useWorld(rpc, world, until);
  await rpc.call('settings.update', { routing: { stt: 'vllm:whisper-1' } });
  await win.reload();
  await win.waitForSelector('.shell', { timeout: 60_000 });
  await size(1360, 860);

  // ---- 1. found without being told: the field on a blank tab ----
  const pane = win.locator('.global-pane');
  const cell = win.locator('.frame-workspace-cell button');
  const paneOpen = async (open) => {
    if ((await cell.getAttribute('aria-expanded')) !== String(open)) await cell.click();
    if (open) await pane.locator('.browser-bar').waitFor();
  };
  await paneOpen(true);
  const strip = pane.locator('.browser-strip');
  await strip.getByRole('button', { name: 'New tab', exact: true }).click();
  const moon = pane.getByRole('region', { name: 'Moonwalk' });
  const field = moon.getByRole('textbox', { name: 'Job for Moonwalk' });
  await field.waitFor();
  assert.equal(await field.getAttribute('placeholder'), 'What should Moonwalk do on the web?');
  await fits(moon, 'a blank tab');
  await shot('01-blank-tab');

  // ---- 2. a job on an open page: typed, seen at work, answered ----
  const address = pane.getByRole('textbox', { name: 'Website address' });
  const goTo = async (where, title) => {
    if (await address.count() === 0) await pane.getByRole('button', { name: 'Website address' }).click(); // on a page it is a field once clicked
    await address.fill(`${world.url}${where}`);
    await address.press('Enter');
    await until(`the page ${title}`, async () => (await pane.locator('.browser-strip-tab.selected .browser-strip-title').textContent().catch(() => ''))?.includes(title));
  };
  await goTo('/shop', 'Harbour Supplies');
  assert.equal(await moon.count(), 0, 'a page keeps its whole room until the person asks for Moonwalk');
  await pane.getByRole('button', { name: 'Moonwalk: give this tab a job' }).click();
  await field.waitFor();
  assert.ok(await field.evaluate((node) => node === document.activeElement), 'the person can type at once');
  world.hold();
  await field.fill(JOB);
  await field.press('Enter');
  const line = moon.locator('.moon-line');
  await line.waitFor();
  assert.equal(await line.locator('.moon-who').textContent(), 'Moonwalk');
  await until('a step in words', async () => /\S/.test(await line.locator('.moon-step').textContent()));
  await until('seconds that count', async () => /^[1-9]\d*s$/.test(await line.locator('.moon-time').textContent()));
  assert.equal(await field.count(), 0, 'one job at a time: no field beside a running one');
  await fits(moon, 'a running job');
  await shot('02-running');
  await windowShot('02b-running-real-window');

  // with the pane closed the status line says it
  await paneOpen(false);
  const notice = win.getByText(/^Moonwalk · /).first();
  await notice.waitFor();
  await shot('03-pane-closed-running');
  world.go();
  await win.getByText(`Moonwalk · ${ANSWER}`).first().waitFor({ timeout: 60_000 });
  await shot('04-pane-closed-answer');
  await win.getByRole('button', { name: 'Show', exact: true }).first().click();
  const end = moon.locator('.moon-end');
  await end.waitFor();
  assert.match(await end.getAttribute('class'), /is-answer/);
  assert.equal(await end.locator('.moon-end-text').textContent(), ANSWER);
  assert.match(await end.locator('.moon-end-quote').textContent(), new RegExp(QUOTE));
  await end.getByText('What it did').click();
  assert.ok(await end.locator('.moon-end-did li').count() >= 1, 'the steps can be read');
  await fits(moon, 'an answer');
  await shot('05-answer');
  await windowShot('05b-answer-real-window');
  await win.emulateMedia({ colorScheme: 'dark' });
  await shot('06-answer-dark');
  await win.emulateMedia({ colorScheme: 'light' });
  await size(640, 480); // the phone layout: the tabs open as a sheet over the screen
  await win.locator('.mobile-top [data-cell="browser"] button').click();
  const narrow = win.locator('.phone-pane').getByRole('region', { name: 'Moonwalk' });
  await narrow.locator('.moon-end-text').waitFor();
  await fits(narrow, 'an answer in the smallest window');
  await shot('07-answer-640x480');
  await size(1360, 860);
  await paneOpen(true);

  // ---- 3. stopped ----
  await goTo('/shop', 'Harbour Supplies');
  world.hold();
  await field.fill(JOB);
  await field.press('Enter');
  await line.waitFor();
  await line.getByRole('button', { name: 'Stop' }).click();
  await until('the stopped job', async () => /is-stopped/.test(await end.getAttribute('class').catch(() => '') ?? ''));
  assert.deepEqual((await rpc.call('moonwalk.state')).jobs?.filter((job) => !job.end) ?? [], [], 'nothing works on');
  world.go();
  await shot('08-stopped');
  await end.getByRole('button', { name: 'Clear' }).click();
  await until('a cleared strip', async () => await end.count() === 0);

  // the keys of a browser: the address, then a new tab, which starts empty and leaves the page's own address alone
  await pane.getByRole('button', { name: 'Website address' }).focus();
  await win.keyboard.press('Control+l');
  const typesInto = () => address.evaluate((node) => node === document.activeElement).catch(() => false); // it is drawn a frame before it has the keyboard
  await until('the address to type over', async () => (await address.inputValue().catch(() => '')).endsWith('/shop') && await typesInto());
  await win.keyboard.press('Control+t');
  await until('an empty field on the new tab, ready to type in', async () => (await address.inputValue().catch(() => null)) === '' && await typesInto());
  await win.keyboard.press('Control+w');
  await until('the shop again', async () => (await pane.getByRole('button', { name: 'Website address' }).textContent().catch(() => ''))?.includes('/shop'));
  // the same with letters typed and suggestions open: they stay behind too, or Enter would open one in the new tab
  const suggestions = pane.getByRole('listbox', { name: 'Suggestions' });
  await pane.getByRole('button', { name: 'Website address' }).focus();
  await win.keyboard.press('Control+l');
  await until('the address to type over again', async () => (await address.inputValue().catch(() => '')).endsWith('/shop') && await typesInto());
  await win.keyboard.type('harb');
  await suggestions.waitFor();
  await win.keyboard.press('Control+t');
  await until('a new tab without the other tab\'s suggestions', async () => (await address.inputValue().catch(() => null)) === '' && await typesInto() && await suggestions.count() === 0);
  await win.keyboard.press('Control+w');
  await until('the shop once more', async () => (await pane.getByRole('button', { name: 'Website address' }).textContent().catch(() => ''))?.includes('/shop'));
  // a person types on without waiting: every letter after Ctrl+T stays, also when the field already had the keyboard
  for (let round = 1; round <= 6; round++) {
    await pane.getByRole('button', { name: 'Website address' }).focus();
    if (round % 2) {
      await win.keyboard.press('Control+l');
      await until('the address with the keyboard', async () => (await address.inputValue().catch(() => '')).endsWith('/shop') && await typesInto());
    }
    await win.keyboard.press('Control+t');
    await win.keyboard.type('harbour');
    assert.equal(await address.inputValue(), 'harbour', `round ${round}: every letter typed right after Ctrl+T`);
    await win.keyboard.press('Control+w');
    await until('the shop after typing', async () => (await pane.getByRole('button', { name: 'Website address' }).textContent().catch(() => ''))?.includes('/shop'));
  }

  // ---- 4. spoken into the same field ----
  if (await field.count() === 0) await pane.getByRole('button', { name: 'Moonwalk: give this tab a job' }).click();
  await moon.getByRole('button', { name: 'Dictate' }).click();
  await moon.getByRole('button', { name: 'Stop dictation' }).waitFor();
  await shot('09-listening');
  await win.waitForTimeout(1500);
  await moon.getByRole('button', { name: 'Stop dictation' }).click();
  await until('the spoken words', async () => (await field.inputValue()).includes(SPOKEN));
  await shot('10-spoken');
  await moon.getByRole('button', { name: 'Start', exact: true }).click();
  await until('the answer to the spoken job', async () => (await end.locator('.moon-end-text').textContent().catch(() => '')) === ANSWER, 60_000);

  // ---- 5. its settings ----
  const openSettings = async () => {
    await win.evaluate(() => { location.hash = '#/settings/moonwalk'; });
    await win.locator('#settings-moonwalk').waitFor();
    await win.locator('#settings-moonwalk').scrollIntoViewIfNeeded();
  };
  await openSettings();
  const group = win.locator('#settings-moonwalk');
  await group.getByRole('radio', { name: 'Deliberate', exact: true }).click();
  await until('the pace is kept', async () => (await rpc.call('settings.get')).moonwalk?.speed === 'deliberate');
  await shot('11-settings');
  await win.reload();
  await win.waitForSelector('.shell', { timeout: 60_000 });
  await openSettings();
  assert.equal(await group.getByRole('radio', { name: 'Deliberate', exact: true }).getAttribute('aria-checked'), 'true', 'still set after a reload');
  await rpc.call('settings.update', { moonwalk: { speed: 'balanced', minutes: 2 } });
  await until('the new length shows', async () => /2 minutes/.test(await group.textContent()));
  await rpc.call('moonwalk.clear');
  assert.deepEqual(errors, [], 'the window made no errors');

  // ---- 6. the owner's phone ----
  if (!phoneBrowser) { t.diagnostic('no Chrome or Edge here: the phone part did not run'); return; }
  await rpc.call('pwa.enable', { enabled: true, bind: 'localhost' });
  db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  const token = randomBytes(32).toString('base64url');
  const device = 'dev_ownerphone0001';
  const now = Date.now();
  db.prepare('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at, allow) VALUES (?, ?, \'phone\', \'client\', ?, NULL, \'[]\', \'{}\', \'offline\', 0, ?, NULL, NULL, \'{}\')')
    .run(device, 'Test phone', createHash('sha256').update(device).digest('hex'), now);
  db.prepare('INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, \'device\', ?, ?, ?, ?)')
    .run('tok_ownerphone0001', device, createHash('sha256').update(token).digest('hex'), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), 'Test phone', now);
  browser = await chromium.launch({ ...phoneBrowser, headless: true, args: ['--mute-audio'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const phone = await context.newPage();
  phone.setDefaultTimeout(20_000);
  phone.on('pageerror', (error) => errors.push(`phone: ${error.message}`));
  const phoneShot = async (name) => { await phone.waitForTimeout(350); await phone.screenshot({ path: path.join(shots, `${name}.png`) }); };
  t.after(() => phoneShot('last-phone').catch(() => undefined));
  await phone.goto(`http://localhost:${info.port}/#token=${token}`);
  await phone.locator('.mobile-shell').waitFor({ timeout: 60_000 });
  await phoneShot('20-phone-start');
  await phone.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true }).tap();
  const sheet = phone.locator('.phone-pane');
  await sheet.waitFor();
  await phoneShot('21-phone-browser');
  const phoneMoon = sheet.getByRole('region', { name: 'Moonwalk' });
  const phoneField = phoneMoon.getByRole('textbox', { name: 'Job for Moonwalk' });
  if (await phoneField.count() === 0) await sheet.getByRole('button', { name: 'Moonwalk: give this tab a job' }).tap();
  await phoneField.waitFor();
  world.hold();
  await phoneField.fill(JOB);
  await phoneShot('22-phone-field');
  await phoneMoon.getByRole('button', { name: 'Start', exact: true }).tap();
  const phoneLine = phoneMoon.locator('.moon-line');
  await phoneLine.waitFor();
  await until('seconds on the phone', async () => /^[1-9]\d*s$/.test(await phoneLine.locator('.moon-time').textContent()));
  await fits(phoneMoon, 'a running job on the phone');
  await phoneShot('23-phone-running');
  world.go();
  const phoneEnd = phoneMoon.locator('.moon-end');
  await until('the answer on the phone', async () => (await phoneEnd.locator('.moon-end-text').textContent().catch(() => '')) === ANSWER, 60_000);
  await fits(phoneMoon, 'an answer on the phone');
  await phoneShot('24-phone-answer');
  await phone.setViewportSize({ width: 360, height: 800 });
  await phone.evaluate(() => {
    // The full Android app identifies itself and sends the state of this phone through its port.
    Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' AutarkAndroid/1' });
    const port = new MessageChannel();
    window.postMessage('autark-port', location.origin, [port.port1]);
    port.port2.postMessage(JSON.stringify({ t: 'agentsHere', on: true, screen: 'off' }));
    location.hash = '#/settings/moonwalk';
  });
  const phoneGroup = phone.locator('#settings-moonwalk');
  await phoneGroup.waitFor();
  await phoneGroup.scrollIntoViewIfNeeded();
  await phone.getByText('Phone use is off', { exact: true }).waitFor();
  await phoneShot('25-phone-settings');
  for (const theme of ['light', 'dark']) {
    await phone.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await phone.waitForTimeout(300);
    await phone.screenshot({ path: path.join(process.env.MOON_PICTURES || shots, 'settings-360-' + theme + '.png') });
  }
  assert.deepEqual(errors, [], 'neither the window nor the phone made errors');
});
