// Real Electron check of a bar with more dashboards than fit, on the PC and at phone width: every one stands in it with its own
// sign (a picture, an app icon, or the first letter of its title) and never the plus; the app's own entries stay where they are,
// whole and on the screen, and so does the profile below two plans, while the dashboards scroll (wheel) or swipe (a finger)
// beside them, and a part of the next one shows at the edge; a right click, a long press or the name above an open one opens the
// ticks, which take one out and put it back at once; Move up moves one, and one that is moved stays in view; an open one that is
// taken out gives way to the first; a paused and a removed one leave at once. Pictures in light and dark. A temp profile, the demo
// engine and two made-up plans.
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
const FEW = [['my-day', 'My day', 'sun'], ['garden', 'Garden', LEAF], ['budget', 'Budget', 'chart-bar']];
const ALL = [
  ...FEW, ['calls-today', 'Calls today', 'clock'], ['goals', 'Goals', 'check-circle'], ['ideas', 'Ideas', 'lightbulb'], ['news', 'News', 'globe'],
  ['orders', 'Orders', undefined], ['people', 'People', 'users'], ['recipes', 'Recipes', undefined], ['server-room', 'Server room', 'lightning'],
  ['travel', 'Travel', 'no-such-icon'], ['week', 'Week', 'calendar-blank'], ['workshop', 'Workshop', 'house'],
];
/** Page init script: two plans, whose badges share the rail with the dashboards as they do for most people. */
const PLANS = `(() => {
  const post = MessagePort.prototype.postMessage;
  const now = Date.now(), H = 3600000;
  const plan = (provider, five, week, at) => ({ accountId: provider, provider, label: provider, name: provider, active: at === 0, weeklyRemainingPercent: 100 - week, weeklyResetsAt: now + 72 * H,
    limits: { readAt: now, stale: false, windows: [{ name: '5h', windowMinutes: 300, usedPercent: five, resetsAt: now + 2 * H }, { name: 'weekly', windowMinutes: 10080, usedPercent: week, resetsAt: now + 72 * H }] } });
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    if (frame?.method !== 'usage.list') return post.call(this, frame, ...rest);
    setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: { id: frame.id, result: [plan('claude', 38, 24, 0), plan('codex', 12, 41, 1)] } })), 0);
  };
})();`;
const PAGE = (title) => `<style>body{font:15px system-ui;margin:24px}section{border:1px solid #8886;border-radius:12px;padding:12px 16px;margin:12px 0}</style>
<h1>${title}</h1><section><b>Today</b><p>Three things are open.</p></section><section><b>This week</b><p>All on time.</p></section>`;

test('many dashboards in the bar: each its own icon, scrolled on the PC, swiped on the phone, ticked in and out', { timeout: 540_000 }, async (t) => {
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
  page.setDefaultTimeout(20_000);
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
  /** One part of the check; it closes a menu that is still open, so that the next part starts from a free window. */
  const part = (name, run) => t.test(name, async () => {
    try { await run(); } catch (error) { await shot(`failed-${name.replace(/\W+/g, '-')}`).catch(() => {}); throw error; } finally {
      for (let open = 0; open < 3 && await page.locator('.popover.menu').count(); open++) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }
    }
  });
  const add = async ([id, title, icon]) => {
    await mkdir(path.join(folder, id), { recursive: true });
    if (icon === LEAF) await writeFile(path.join(folder, id, 'icon.svg'), LEAF);
    await writeFile(path.join(folder, id, 'plugin.json'), JSON.stringify({ title, ...(icon && icon !== LEAF ? { icon } : {}) }));
    await writeFile(path.join(folder, id, 'index.html'), PAGE(title));
  };
  /** A bar as it is drawn: its stretch of dashboards, and the app's own entries beside it. */
  const look = (stretch, own) => page.evaluate(([inside, beside]) => {
    const box = (element) => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom }; };
    const element = document.querySelector(inside);
    const [sideways, edge] = [element.matches('.tab-dashboards'), element.getBoundingClientRect()];
    /** How much of itself each entry shows before the far edge; the one the edge cuts through shows a part. */
    const shown = [...element.children].map((entry) => {
      const at = entry.getBoundingClientRect();
      return sideways ? (edge.right - at.left) / at.width : (edge.bottom - at.top) / at.height;
    });
    /** How much of something shows between the two edges. */
    const seen = (one) => {
      const at = one.getBoundingClientRect();
      const [part, all] = sideways ? [Math.min(at.right, edge.right) - Math.max(at.left, edge.left), at.width] : [Math.min(at.bottom, edge.bottom) - Math.max(at.top, edge.top), at.height];
      return Math.max(0, part) / all;
    };
    return {
      cut: shown.find((part) => part > 0.02 && part < 0.98) ?? 0,
      entries: [...element.children].map(seen), icons: [...element.children].map((entry) => seen((entry.querySelector('.tab-icon') ?? entry.firstElementChild).firstElementChild)),
      box: box(element), classes: element.className, x: element.scrollLeft, y: element.scrollTop,
      hiddenX: element.scrollWidth - element.clientWidth, hiddenY: element.scrollHeight - element.clientHeight,
      own: [...document.querySelectorAll(beside)].map(box), window: { width: innerWidth, height: innerHeight },
    };
  }, [stretch, own]);
  const whole = ({ own, window }) => own.length >= 2 && own.every((entry) => entry.top >= 0 && entry.left >= 0 && entry.bottom <= window.height && entry.right <= window.width);
  /** With more than fit, the edge cuts through one of them: whole ones up to the edge would look like all there are. */
  const goesOn = (now, where) => assert.ok(now.hiddenX + now.hiddenY <= 1 || (now.cut > 0.4 && now.cut < 0.9), `${where}, a part of the next one shows: ${JSON.stringify(now)}`);
  /** Beside one in the middle that is brought into view, so many neighbours show their icon, or most of it: an empty edge looks like the end. */
  const neighbours = (now, at, many, where) => assert.ok(now.entries[at] > 0.98 && [now.icons[at - 1], now.icons[at + 1]].filter((part) => part > 0.6).length >= many,
    `${where}, ${many} beside number ${at}: ${JSON.stringify(now)}`);
  const toStart = () => page.locator('.rail-dashboards, .tab-dashboards').evaluate(async (element) => {
    Object.assign(element, { scrollTop: 0, scrollLeft: 0 });
    await new Promise((drawn) => { requestAnimationFrame(() => requestAnimationFrame(drawn)); });
  });
  const rail = () => look('.rail-dashboards', '.rail [data-nav]');
  const tabs = () => look('.tab-dashboards', '.tab-bar > .tab');
  const names = () => page.locator('.tab-dashboards .tab-label').allTextContents();
  const ids = () => page.locator('.rail-dashboards [data-dashboard]').evaluateAll((entries) => entries.map((entry) => entry.dataset.dashboard));
  const onRail = (id) => page.locator(`.rail-dashboards [data-dashboard="${id}"]`);
  const hash = () => page.evaluate(() => location.hash);
  const go = (to) => page.evaluate((next) => { location.hash = next; }, to);
  const tick = (title) => page.getByRole('menuitemcheckbox', { name: title, exact: true });
  const promise = page.getByText('What you untick keeps working.', { exact: true });
  /** A phone's top row has no window buttons: without this, their room (some 120 px) is missing there. */
  const platform = (kind) => page.evaluate((next) => { document.documentElement.dataset.platform = next; }, kind);
  const wide = async (height = 800) => { await platform('desktop'); await size(1280, height); await page.waitForSelector('.shell .rail-dashboards'); };
  const phone = async (width) => { await platform('pwa'); await size(width, 780); await page.waitForSelector('.mobile-shell .tab-dashboards'); };
  const kept = async () => (await rpc.call('settings.get')).plugins?.bars?.self ?? {};

  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(PLANS);
  await page.reload();
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  await size(1280, 800);
  await until(() => page.locator('.rail .usage-badge').count(), (now) => now === 2, 'two plans in the rail');

  await part('three dashboards, as most people have them', async () => {
    for (const one of FEW) { await add(one); await onRail(one[0]).waitFor(); }
    assert.equal(await page.getByRole('button', { name: 'Your own dashboard', exact: true }).count(), 0, 'no plus beside them');
    await onRail('my-day').getByRole('button').click();
    await until(hash, (now) => now === '#/dashboard/my-day', 'it is open');
    await both('pc-three');
    await phone(412);
    assert.deepEqual((await names()).sort(), ['Budget', 'Garden', 'My day']);
    await both('phone-three');
    await phone(360);
    await shot('phone-three-360');
    await wide();
  });

  await part('all of them stand in the bar by themselves, each with its own sign, above the app\'s own entries', async () => {
    for (const one of ALL.slice(FEW.length)) await add(one);
    await until(async () => (await ids()).sort(), (now) => now.join() === ALL.map(([id]) => id).sort().join(), 'every dashboard is in the bar');
    for (const [id, letter] of [['orders', 'O'], ['recipes', 'R'], ['travel', 'T']]) {
      await until(() => onRail(id).locator('.plugin-letter').allTextContents(), (now) => now.join() === letter, `${id} shows its letter`);
    }
    assert.equal(await onRail('garden').locator('img.plugin-icon').count(), 1, 'its own picture');
    assert.equal(await onRail('my-day').locator('.plugin-letter').count(), 0, 'an icon the app has');
    await toStart();
    const high = await rail();
    assert.ok(whole(high), `the app's own entries are on the screen: ${JSON.stringify(high)}`);
    assert.ok(high.own.every((entry) => entry.top >= high.box.bottom), 'and below the dashboards');
    goesOn(high, '800 high');
    await both('pc');
  });

  await part('a low window: they scroll in their stretch and the app\'s own entries do not move', async () => {
    await go('#/tasks');
    await wide(560);
    const low = await rail();
    assert.ok(whole(low), `the app's own entries are on the screen: ${JSON.stringify(low)}`);
    assert.ok(low.hiddenY > 40, `more than fit: ${JSON.stringify(low)}`);
    await until(rail, ({ classes }) => /more-below/.test(classes), 'the lower edge fades');
    await both('pc-low');
    await page.mouse.move((low.box.left + low.box.right) / 2, (low.box.top + low.box.bottom) / 2);
    await page.mouse.wheel(0, 2_000);
    await until(rail, ({ y, hiddenY, classes }) => y > hiddenY - 2 && /more-above/.test(classes) && !/more-below/.test(classes), 'scrolled to the end');
    assert.deepEqual((await rail()).own, low.own, 'the app\'s own entries stood still');
    await shot('pc-low-scrolled');
    for (const height of [560, 480]) { // 480 is the lowest window there is
      await wide(height);
      await toStart();
      const now = await rail();
      goesOn(now, `${height} high`);
      assert.ok(whole(now) && now.box.bottom - now.box.top > 60, `${height} high, the app's own entries and some dashboards: ${JSON.stringify(now)}`);
      const [plans, profile] = await page.evaluate(() => ['.usage-stack', '.profile-button'].map((part) => document.querySelector(`.rail ${part}`).getBoundingClientRect().toJSON()));
      assert.ok(plans.height > 103 && plans.bottom <= profile.top && profile.height === 44 && profile.bottom <= height, `${height} high, both plans and the profile are whole: ${JSON.stringify([plans, profile])}`); // 104, two badges and their gap, less a rounding step
    }
    await both('pc-lowest');
    const was = await hash();
    for (const at of [6, 5]) { // from above, then back up
      const id = (await ids())[at];
      await go(`#/dashboard/${id}`);
      await onRail(id).locator('[aria-current=page]').waitFor();
      neighbours(await rail(), at, 1, 'the lowest window, where one is whole');
      await shot(`pc-lowest-open-${at}`);
    }
    await go(was);
  });
  await wide();

  await part('a right click opens the ticks: one goes out, and back in to its place', async () => {
    const before = await ids();
    await onRail(before[0]).click({ button: 'right' });
    await tick('News').waitFor();
    assert.equal(await page.getByRole('menuitemcheckbox').count(), ALL.length);
    assert.equal(await tick('News').getAttribute('aria-checked'), 'true');
    assert.ok(await promise.isVisible(), 'the list says what no tick means');
    await shot('pc-ticks');
    await tick('News').click();
    await onRail('news').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await onRail(before[0]).click({ button: 'right' });
    assert.equal(await tick('News').getAttribute('aria-checked'), 'false');
    await tick('News').click();
    await onRail('news').waitFor();
    assert.deepEqual(await ids(), before, 'back in its place');
  });

  await part('the name above an open dashboard opens the same ticks', async () => {
    await onRail('garden').getByRole('button').click();
    const name = page.locator('.title-menu');
    await until(() => name.allTextContents(), (now) => now.join() === 'Garden', 'its name stands above it');
    await name.click();
    await tick('News').waitFor();
    assert.equal(await page.getByRole('menuitemcheckbox').count(), ALL.length);
    await both('pc-name');
    await tick('News').click();
    await onRail('news').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await name.click();
    await tick('News').click();
    await onRail('news').waitFor();
  });

  await part('moved one up', async () => {
    const before = await ids();
    await onRail(before[1]).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Move up/ }).click();
    await until(ids, (now) => now.join() === [before[1], before[0], ...before.slice(2)].join(), 'moved up');
    await until(async () => (await kept()).order?.slice(0, 2), (order) => order?.join() === `${before[1]},${before[0]}`, 'and kept');
  });

  await part('one that the keyboard moves past the edge stays in view and keeps the focus', async () => {
    await wide(560);
    const [id] = await ids();
    await onRail(id).getByRole('button').focus();
    for (let step = 1; step <= 9; step++) {
      await page.keyboard.press('Alt+ArrowDown');
      await until(async () => [(await ids()).indexOf(id), await onRail(id).evaluate((entry) => entry.contains(document.activeElement))].join(), (now) => now === `${step},true`, `step ${step}`);
    }
    const [{ box }, at] = [await rail(), await onRail(id).boundingBox()];
    assert.ok(at.y >= box.top && at.y + at.height <= box.bottom, `in view: ${JSON.stringify([box, at])}`);
    goesOn(await rail(), 'after a move into the middle');
    neighbours(await rail(), (await ids()).indexOf(id), 2, 'after a move into the middle');
    await shot('pc-moved');
    await wide();
  });

  await part('the open one is taken out: the first that is left opens', async () => {
    const [first] = await ids();
    await onRail('ideas').getByRole('button').click();
    await until(hash, (now) => now === '#/dashboard/ideas', 'it is open');
    await onRail('ideas').click({ button: 'right' });
    await tick('Ideas').click();
    await onRail('ideas').waitFor({ state: 'detached' });
    await until(hash, (now) => now === `#/dashboard/${first}`, 'the first one opens');
  });

  await part('paused and removed: gone at once', async () => {
    await rpc.call('settings.update', { plugins: { paused: ['week'] } });
    await onRail('week').waitFor({ state: 'detached' });
    await rm(path.join(folder, 'workshop'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await onRail('workshop').waitFor({ state: 'detached' });
  });

  // The phone: left of the app's own tabs, with their names; a finger swipes them and nothing else.
  const cdp = await page.context().newCDPSession(page);
  const touch = async (type, x, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    await page.waitForTimeout(50);
  };
  const count = (await ids()).length;
  for (const width of [412, 360]) {
    await part(`a phone ${width} wide: a finger swipes the dashboards, the app's own tabs stand still`, async () => {
      await go('#/tasks');
      await phone(width);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await toStart();
      const still = await tabs();
      assert.equal((await names()).length, count);
      assert.ok(whole(still), `the app's own tabs are on the screen: ${JSON.stringify(still)}`);
      assert.ok(still.own.every((entry) => entry.left >= still.box.right - 1), 'right of the dashboards');
      assert.ok(still.hiddenX > 60, `more than fit: ${JSON.stringify(still)}`);
      goesOn(still, `${width} wide`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing sticks out');
      await until(tabs, ({ classes }) => /more-below/.test(classes), 'the edge fades');
      await both(`phone-${width}`);
      const [x, y] = [still.box.right - 20, (still.box.top + still.box.bottom) / 2];
      await touch('touchStart', x, y);
      for (let step = 1; step <= 8; step++) await touch('touchMove', x - step * 16, y);
      await touch('touchEnd');
      await until(tabs, (now) => now.x > 60, 'the finger moved them');
      assert.deepEqual((await tabs()).own, still.own, 'the app\'s own tabs stood still');
      assert.equal(await hash(), '#/tasks', 'no page was changed, nothing was opened');
      await shot(`phone-${width}-swiped`);
    });
  }

  await part('a long press opens the same ticks on the phone, and both widths share one bar', async () => {
    // The sheet opens under the resting finger: lifting it must not pick the row there (CI 25.12.2026: Garden went out, the sheet closed).
    const before = await names();
    for (const id of ['budget', 'garden']) { // an app icon, a picture of its own
      const icon = page.locator(`.tab-dashboards [data-dashboard="${id}"] .tab-icon`);
      await icon.evaluate((element) => element.scrollIntoView({ inline: 'center', block: 'nearest' })); // the moves above put it anywhere
      await page.waitForTimeout(200);
      const at = await icon.boundingBox();
      await touch('touchStart', at.x + at.width / 2, at.y + at.height / 2);
      await page.waitForTimeout(900);
      const beneath = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[role^=menuitem]')?.textContent, [at.x + at.width / 2, at.y + at.height / 2]);
      assert.ok(beneath, `a row of the sheet lies under the finger on ${id}, else this proves nothing`);
      await touch('touchEnd');
      await tick('Goals').waitFor({ timeout: 5_000 }).catch(async () => assert.fail(`no ticks after a long press on ${id}; in the bar: ${await names()}`));
      assert.deepEqual(await names(), before, 'lifting the finger took none out');
      assert.equal(await hash(), '#/tasks', 'the long press opened no dashboard');
      if (id === 'garden') break;
      await page.keyboard.press('Escape');
      await tick('Goals').waitFor({ state: 'detached' });
    }
    assert.ok(await promise.isVisible(), 'the list says what no tick means');
    await both('phone-ticks');
    await tick('Goals').click();
    await until(names, (now) => now.length === count - 1 && !now.includes('Goals'), 'Goals left the bar');
  });
  await part('on the phone too the name above opens them', async () => {
    await go('#/dashboard/garden');
    const name = page.locator('.mobile-top .title-menu');
    await until(() => name.allTextContents(), (now) => now.join() === 'Garden', 'its name stands above it');
    const [title, inside] = await name.evaluate((element) => [element, element.firstElementChild].map(({ clientWidth, scrollWidth }) => ({ clientWidth, scrollWidth })));
    assert.ok(inside.scrollWidth <= inside.clientWidth, `the name is whole: ${JSON.stringify([title, inside])}`);
    await name.click();
    await tick('Budget').waitFor();
    await both('phone-name');
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await wide();

  await part('Settings › Plugins puts one back into the bar', async () => {
    assert.ok(!(await ids()).includes('goals'), 'out on the phone width is out on the wide one, it is one device');
    await go('#/settings/plugins');
    await page.locator('#settings-plugins').getByText('Not in the bar', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'More for Goals', exact: true }).click();
    const show = page.getByRole('menuitem', { name: 'Show in the bar', exact: true });
    await show.waitFor();
    await both('settings');
    await show.click();
    await onRail('goals').waitFor();
  });

  await part('Settings › Plugins is one page: the search, what is installed, and Build with AI, on the PC and on the phone', async () => {
    const at = async (locator) => (await locator.boundingBox()).y;
    const installed = page.locator('#settings-plugins');
    for (const [size, show] of [['pc', () => wide()], ['phone', () => phone(412)]]) {
      await go('#/tasks'); // where the phone's tabs stand
      await show();
      await go('#/settings/plugins');
      await installed.getByText('Goals', { exact: true }).first().waitFor();
      const field = page.getByRole('searchbox', { name: 'Search plugins', exact: true });
      const build = page.locator('#settings-plugins-build').getByText('Build with AI', { exact: true });
      assert.ok(await at(field) < await at(installed) && await at(installed) < await at(build), 'in this order');
      await both(`${size}-plugins`);
      await page.goBack();
      await installed.waitFor({ state: 'detached' });
      assert.equal(await hash(), '#/tasks', 'one Back leaves Settings');
    }
    await wide();
  });

  await part('Settings › Plugins: a folder is added from the menu beside the search', async () => {
    await go('#/settings/plugins');
    const add = page.locator('#settings-plugins-add');
    await page.locator('#settings-plugins').waitFor();
    assert.equal(await add.count(), 0, 'not on the page by itself');
    await page.getByRole('button', { name: 'More ways and devices', exact: true }).click();
    const item = page.getByRole('menuitem', { name: /^Add a folder/ });
    await item.waitFor();
    await both('more-menu');
    await item.click();
    await add.getByRole('button', { name: 'Choose a folder', exact: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Choose a folder');
    await both('add-folder');
    await add.getByRole('button', { name: 'Cancel adding a folder', exact: true }).click();
    await add.waitFor({ state: 'detached' });
  });

  assert.deepEqual(errors, []);
});
