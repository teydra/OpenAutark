// Real Electron check of a bar with more dashboards than fit, on the PC and at phone width: every one stands in it with its own
// sign (a picture, an app icon, or the first letter of its title) and never the plus; the app's own entries stay where they are,
// whole and on the screen, while the dashboards scroll (wheel) or swipe (a finger) beside them; a right click or a long press
// opens the ticks, which take one out and put it back at once; Move up moves one; an open one that is taken out gives way to the
// first; a paused and a removed one leave at once. Pictures in light and dark. A temp profile, the demo engine.
// Owns: these user paths. Never: touches the person's profile, or checks the page inside a dashboard (plugins-window.test.mjs).

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** A picture of its own, with its own colours. */
const LEAF = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#2e9e5b"/><path d="M7 16c0-6 4-9 10-9 0 6-3 10-9 10" fill="#fff"/></svg>';
/** Folder, title, icon. Two have none, one names an icon the app does not have. */
const ALL = [
  ['budget', 'Budget', 'chart-bar'], ['calls-today', 'Calls today', 'clock'], ['garden', 'Garden', LEAF], ['goals', 'Goals', 'list-checks'],
  ['ideas', 'Ideas', 'lightbulb'], ['my-day', 'My day', 'sun'], ['news', 'News', 'globe'], ['orders', 'Orders', undefined], ['people', 'People', 'users'],
  ['recipes', 'Recipes', undefined], ['server-room', 'Server room', 'lightning'], ['travel', 'Travel', 'no-such-icon'], ['week', 'Week', 'calendar-blank'], ['workshop', 'Workshop', 'house'],
];

test('many dashboards in the bar: each its own icon, scrolled on the PC, swiped on the phone, ticked in and out', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-plugins-bar-'));
  const out = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(out, { recursive: true });
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const folder = path.join((await rpc.call('system.root')).path, 'plugins');

  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 400); win.setContentSize(w, h); }, [width, height]);
    await page.waitForTimeout(400);
  };
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, `bar-${name}.png`) }); };
  const both = async (name) => {
    for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await shot(`${name}-${colorScheme}`); }
  };
  const until = async (what, holds, why) => {
    for (let tries = 0; tries < 100; tries++) { if (holds(await what())) return; await page.waitForTimeout(100); }
    assert.fail(`${why}: still ${JSON.stringify(await what())}`);
  };
  /** A bar as it is drawn: its stretch of dashboards, and the app's own entries beside it. */
  const look = (stretch, own) => page.evaluate(([inside, beside]) => {
    const box = (element) => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom }; };
    const element = document.querySelector(inside);
    return {
      box: box(element), classes: element.className, x: element.scrollLeft, y: element.scrollTop,
      hiddenX: element.scrollWidth - element.clientWidth, hiddenY: element.scrollHeight - element.clientHeight,
      own: [...document.querySelectorAll(beside)].map(box), window: { width: innerWidth, height: innerHeight },
    };
  }, [stretch, own]);
  const rail = () => look('.rail-dashboards', '.rail [data-nav]');
  const tabs = () => look('.tab-dashboards', '.tab-bar > .tab');
  const ids = () => page.locator('.rail-dashboards [data-dashboard]').evaluateAll((entries) => entries.map((entry) => entry.dataset.dashboard));
  const onRail = (id) => page.locator(`.rail-dashboards [data-dashboard="${id}"]`);
  const tick = (title) => page.getByRole('menuitemcheckbox', { name: title, exact: true });

  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 800);
  await page.waitForSelector('.shell');

  // ---- the PC: all of them stand in the bar by themselves, above the app's own entries, each with its own sign
  for (const [id, title, icon] of ALL) {
    await mkdir(path.join(folder, id), { recursive: true });
    if (icon === LEAF) await writeFile(path.join(folder, id, 'icon.svg'), LEAF);
    await writeFile(path.join(folder, id, 'plugin.json'), JSON.stringify({ title, ...(icon && icon !== LEAF ? { icon } : {}) }));
    await writeFile(path.join(folder, id, 'index.html'), `<h1>${title}</h1>`);
  }
  await until(async () => (await ids()).sort(), (now) => now.join() === ALL.map(([id]) => id).sort().join(), 'every dashboard is in the bar');
  assert.equal(await page.getByRole('button', { name: 'Your own dashboard', exact: true }).count(), 0, 'no plus beside them');
  for (const [id, letter] of [['orders', 'O'], ['recipes', 'R'], ['travel', 'T']]) {
    await until(() => onRail(id).locator('.plugin-letter').allTextContents(), (now) => now.join() === letter, `${id} shows its letter`);
  }
  assert.equal(await onRail('garden').locator('img.plugin-icon').count(), 1, 'its own picture');
  assert.equal(await onRail('my-day').locator('.plugin-letter').count(), 0, 'an icon the app has');
  const whole = ({ own, window }) => own.every((entry) => entry.top >= 0 && entry.left >= 0 && entry.bottom <= window.height && entry.right <= window.width);
  const high = await rail();
  assert.ok(high.own.length >= 2 && whole(high), `the app's own entries are on the screen: ${JSON.stringify(high)}`);
  assert.ok(high.own.every((entry) => entry.top >= high.box.bottom), 'and below the dashboards');
  await both('pc');

  // ---- a low window: they scroll in their stretch and the app's own entries do not move
  await size(1280, 560);
  const low = await rail();
  assert.ok(whole(low), `the app's own entries are on the screen: ${JSON.stringify(low)}`);
  assert.ok(low.hiddenY > 40, `more than fit: ${JSON.stringify(low)}`);
  await until(rail, ({ classes }) => /more-below/.test(classes) && !/more-above/.test(classes), 'the lower edge fades');
  await both('pc-low');
  await page.mouse.move((low.box.left + low.box.right) / 2, (low.box.top + low.box.bottom) / 2);
  await page.mouse.wheel(0, 2_000);
  await until(rail, ({ y, hiddenY, classes }) => y > hiddenY - 2 && /more-above/.test(classes) && !/more-below/.test(classes), 'scrolled to the end');
  assert.deepEqual((await rail()).own, low.own, 'the app\'s own entries stood still');
  await shot('pc-low-scrolled');
  await size(1280, 800);

  // ---- a right click opens the ticks: one goes out, and back in to its place
  const before = await ids();
  await onRail(before[0]).click({ button: 'right' });
  await tick('Budget').waitFor();
  assert.equal(await page.getByRole('menuitemcheckbox').count(), ALL.length);
  assert.equal(await tick('News').getAttribute('aria-checked'), 'true');
  await shot('pc-ticks');
  await tick('News').click();
  await onRail('news').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await onRail(before[0]).click({ button: 'right' });
  assert.equal(await tick('News').getAttribute('aria-checked'), 'false');
  await tick('News').click();
  await onRail('news').waitFor();
  assert.deepEqual(await ids(), before, 'back in its place');
  await page.keyboard.press('Escape');

  // ---- moved one up, and the order stays
  await onRail(before[1]).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Move up/ }).click();
  const moved = [before[1], before[0], ...before.slice(2)];
  await until(ids, (now) => now.join() === moved.join(), 'moved up');

  // ---- the open one is taken out: the first that is left opens
  await onRail('ideas').getByRole('button').click();
  await until(() => page.evaluate(() => location.hash), (hash) => hash === '#/dashboard/ideas', 'it is open');
  await onRail('ideas').click({ button: 'right' });
  await tick('Ideas').click();
  await onRail('ideas').waitFor({ state: 'detached' });
  await until(() => page.evaluate(() => location.hash), (hash) => hash === `#/dashboard/${moved[0]}`, 'the first one opens');
  await page.keyboard.press('Escape');

  // ---- paused and removed: gone at once
  await rpc.call('settings.update', { plugins: { paused: ['week'] } });
  await onRail('week').waitFor({ state: 'detached' });
  await rm(path.join(folder, 'workshop'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await onRail('workshop').waitFor({ state: 'detached' });
  const left = await ids();
  assert.equal(left.length, ALL.length - 3);

  // ---- the phone: left of the app's own tabs, with their names; a finger swipes them and nothing else
  await page.evaluate(() => { location.hash = '#/tasks'; });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const touch = async (type, x, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    await page.waitForTimeout(50);
  };
  for (const width of [412, 360]) {
    await size(width, 780);
    await page.waitForSelector('.mobile-shell .tab-dashboards');
    const still = await tabs();
    assert.equal(await page.locator('.tab-dashboards .tab').count(), left.length);
    assert.ok(still.own.length >= 2 && whole(still), `the app's own tabs are on the screen: ${JSON.stringify(still)}`);
    assert.ok(still.own.every((entry) => entry.left >= still.box.right - 1), 'right of the dashboards');
    assert.ok(still.hiddenX > 60, `more than fit: ${JSON.stringify(still)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing sticks out');
    await until(tabs, ({ classes }) => /more-below/.test(classes), 'the edge fades');
    await both(`phone-${width}`);
    const [x, y] = [still.box.right - 20, (still.box.top + still.box.bottom) / 2];
    await touch('touchStart', x, y);
    for (let step = 1; step <= 8; step++) await touch('touchMove', x - step * 16, y);
    await touch('touchEnd');
    await until(tabs, (now) => now.x > 60, 'the finger moved them');
    const swiped = await tabs();
    assert.deepEqual(swiped.own, still.own, 'the app\'s own tabs stood still');
    assert.equal(await page.evaluate(() => location.hash), '#/tasks', 'no page was changed, nothing was opened');
    await shot(`phone-${width}-swiped`);
  }

  // ---- a long press opens the same ticks; one goes out and comes back
  await page.locator('.tab-dashboards').evaluate((element) => { element.scrollLeft = 0; });
  await page.waitForTimeout(200);
  const first = await page.locator('.tab-dashboards .tab').first().boundingBox();
  const hold = async () => {
    await touch('touchStart', first.x + first.width / 2, first.y + first.height / 2);
    await page.waitForTimeout(900);
    await touch('touchEnd');
  };
  await hold();
  await tick('Goals').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/tasks', 'the long press opened no dashboard');
  await shot('phone-ticks');
  await tick('Goals').click();
  await until(() => page.locator('.tab-dashboards .tab-label').allTextContents(), (names) => names.length === left.length - 1 && !names.includes('Goals'), 'Goals left the bar');
  await size(1280, 800);
  await page.waitForSelector('.shell');
  assert.deepEqual(await ids(), left.filter((id) => id !== 'goals'), 'one bar for this window, wide or narrow');

  // ---- Settings › Plugins has the same switches
  await page.evaluate(() => { location.hash = '#/settings/plugins'; });
  const goals = page.locator('#settings-dashboard').getByRole('switch', { name: 'Goals in the bar', exact: true });
  await goals.waitFor();
  await shot('settings');
  await goals.click();
  await until(ids, (now) => now.join() === left.join(), 'Goals is back');

  assert.deepEqual(errors, []);
});
