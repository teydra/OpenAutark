// Settings › Plugins on a phone, on the real headless runtime: the search field stands at the top of Installed and of Discover
// with no plugin, three or fifty, stays in view while they scroll, and it searches. While the public store is not open, a
// search on Discover still answers: what is installed and matches, one sentence about the store, and the ways to a new plugin.
// With an open store it searches the store. With the keyboard open and several devices, the first match shows at once, whether
// the store is open or not and whichever device is chosen.
// The store is a small server on this PC (test/ui/lib/plugin-shop.mjs). 360 and 412 px, light and dark.
// Uses an installed Chrome or Edge through playwright-core (never downloads one), or AUTARK_TEST_CHROMIUM; skipped without.
// SCREENSHOTS=<folder> keeps the pictures.
// Owns: the search of this page as a person uses it. Never: the other rows of the page (pwa-plugins.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { pluginShop } from '../ui/lib/plugin-shop.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const executablePath = process.env.AUTARK_TEST_CHROMIUM;
const channel = executablePath ? undefined : process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.SCREENSHOTS;

const SIZES = [{ width: 360, height: 780 }, { width: 412, height: 915 }];
const CLOSED = 'The public plugin store is not open yet.';
/** What Android's keyboard leaves of a page of 360 × 800, measured in the emulator: to the page it is a shorter window. */
const KEYBOARD_LEAVES = 468;

const THERE = [{ folder: 'cans', title: 'Watering cans', is: 'on' }, { folder: 'clock', title: 'Wall clock', is: 'on' }];
/** Adds a second PC to what the runtime says of the devices, since none can be linked in a test; the rest goes through as it is. */
const withLaptop = (page, runtime) => page.routeWebSocket(`ws://localhost:${runtime.port}/ws`, (socket) => {
  const server = socket.connectToServer(), asked = new Set();
  socket.onMessage((raw) => {
    const call = typeof raw === 'string' ? JSON.parse(raw) : {};
    if (call.method === 'plugins.devices') asked.add(call.id);
    server.send(raw);
  });
  server.onMessage((raw) => {
    const said = typeof raw === 'string' ? JSON.parse(raw) : {};
    if (!asked.delete(said.id) || !said.result) { socket.send(raw); return; }
    const { self: _, ...pc } = said.result.devices[0];
    said.result.devices.push({ ...pc, key: 'laptop', id: '1.99', n: 99, name: 'Laptop', plugins: THERE, bars: [], orders: [] });
    socket.send(JSON.stringify(said));
  });
});

test('plugins on a phone: a search field that is always there', { timeout: 420_000, skip: !channel && !executablePath }, async (t) => {
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });
  const errors = [];

  /** One phone page of each size on that runtime. */
  const phonesOn = async (runtime, prepare = async () => {}) => {
    const phones = [];
    for (const size of SIZES) {
      const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      page.on('pageerror', (error) => errors.push(error.message));
      await prepare(page, runtime);
      await page.goto(ownPageUrl(runtime));
      await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')));
      await page.waitForSelector('.mobile-shell');
      phones.push({ width: size.width, page });
    }
    return phones;
  };
  /** A runtime with its store, and the phones on it. */
  const start = async (stored, prepare) => {
    const shop = await pluginShop(stored);
    t.after(() => shop.close());
    const runtime = await startRuntime({ env: { WORKFORCE_TEST_PLUGIN_STORE: shop.base } });
    t.after(() => runtime.stop());
    const phones = await phonesOn(runtime, prepare);
    const put = async (id, title, about) => {
      await mkdir(path.join(runtime.dataDir, 'plugins', id), { recursive: true });
      await writeFile(path.join(runtime.dataDir, 'plugins', id, 'plugin.json'), JSON.stringify({ about }));
      await writeFile(path.join(runtime.dataDir, 'plugins', id, 'index.html'), `<title>${title}</title><p>${about}</p>`);
    };
    return { runtime, phones, put };
  };
  /** The page as it looks now, light and dark. */
  const shoot = async ({ page, width }, name) => {
    if (!shots) return;
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(shots, `${name}-${width}-${scheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  const go = async ({ page }, hash) => {
    await page.evaluate((to) => { location.hash = to; }, hash);
    await page.locator(hash.endsWith('/discover') ? '#settings-plugins-discover' : '#settings-plugins, #settings-device-plugins').waitFor();
    await page.waitForTimeout(700); // the store's first answer
  };
  const installed = (page) => page.getByRole('searchbox', { name: 'Search installed plugins' });
  const discover = (page) => page.getByRole('searchbox', { name: 'Search new plugins' });
  const fits = async ({ page }, where) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `nothing sticks out: ${where}`);
  const pages = async (phones, name) => {
    for (const phone of phones) {
      await go(phone, '#/settings/plugins');
      await shoot(phone, `installed-${name}`);
      await go(phone, '#/settings/plugins/discover');
      await shoot(phone, `discover-${name}`);
    }
  };

  /**
   * Several devices, the keyboard opens and one types: right after it the first match is whole in view, and the device choice,
   * above all else until then, comes after it. `first`: the group under that choice; `group`: the one with the match; `gone`: a
   * plugin that stood there and does not match.
   */
  const keyboard = async (phone, name, hash, { first, group = first, title, gone }) => {
    const { page, width } = phone;
    const whole = page.viewportSize();
    const field = hash.endsWith('/discover') ? discover(page) : installed(page);
    const top = async (selector) => (await page.locator(selector).boundingBox()).y;
    await go(phone, hash);
    await field.fill('');
    assert.ok(await top('#settings-plugin-device') < await top(first), `${name} ${width}: without words the device comes first`);
    const other = page.locator(group).getByText(gone ?? '', { exact: true });
    if (gone) await other.waitFor();
    await field.tap();
    await page.setViewportSize({ width, height: KEYBOARD_LEAVES });
    await page.keyboard.type('water');
    if (gone) await other.waitFor({ state: 'detached' });
    const row = page.locator(`${group} .set-row`).filter({ has: page.getByText(title, { exact: true }) });
    await row.waitFor();
    await shoot(phone, `keyboard-${name}`);
    const hidden = await row.evaluate((node) => {
      const box = node.getBoundingClientRect(), hides = [];
      for (let y = Math.ceil(box.top) + 1; y < box.bottom - 1; y += 4) if (!node.contains(document.elementFromPoint(box.left + box.width / 2, y))) hides.push(y);
      return hides;
    });
    assert.deepEqual(hidden, [], `${name} ${width}: the first match is whole in view above the keyboard`);
    assert.ok(await top('#settings-plugin-device') > (await row.boundingBox()).y, `${name} ${width}: the device comes after the matches`);
    await fits(phone, `the keyboard, ${name}`);
    await page.setViewportSize(whole);
  };

  // ---- the pictures of the two pages, before anything is asked of them
  const { runtime, phones, put } = await start({});
  await pages(phones, 'none');
  await put('garden', 'Garden', 'What to water, and when');
  await put('board', 'Sales board', 'Open offers and their sums');
  await put('hours', 'Hours', 'Who worked how long this week');
  await go(phones[0], '#/settings/plugins');
  await phones[0].page.locator('#settings-plugins').getByText('Garden', { exact: true }).waitFor();
  await pages(phones, 'three');

  // ---- the field stands at the top of both pages, and searches
  for (const phone of phones) {
    const { page } = phone;
    await go(phone, '#/settings/plugins');
    const field = installed(page);
    await field.waitFor();
    const top = await field.boundingBox();
    assert.ok(top.y + top.height < (await page.locator('#settings-plugins').boundingBox()).y, 'above the list');
    assert.equal(await field.getAttribute('enterkeyhint'), 'search');
    assert.ok(Number.parseFloat(await field.evaluate((input) => getComputedStyle(input).fontSize)) >= 16, 'the phone does not zoom in on it');

    await field.tap();
    await page.keyboard.type('water');
    const list = page.locator('#settings-plugins');
    await list.getByText('Garden', { exact: true }).waitFor();
    assert.equal(await list.getByText('Hours', { exact: true }).count(), 0);
    assert.equal(await page.locator('#settings-dashboard').count(), 0, 'while one searches, the matches come first');
    assert.deepEqual(await field.boundingBox(), top, 'the field stays where it is');
    await fits(phone, 'a match');
    await shoot(phone, 'installed-search');
    await page.keyboard.press('Enter');
    assert.equal(await field.evaluate((input) => document.activeElement === input), false, 'the search key puts the keyboard away');

    await field.fill('zebra');
    await list.getByText('No installed plugin matches “zebra”').waitFor();
    await shoot(phone, 'installed-nothing');
    await field.fill('');
    await list.getByText('Hours', { exact: true }).waitFor();
    assert.equal(await page.locator('#settings-dashboard').count(), 1);
    assert.deepEqual(await field.boundingBox(), top);

    // Discover: nothing typed says nothing of a store; a search does, and finds what is here
    await go(phone, '#/settings/plugins/discover');
    const find = discover(page);
    await find.waitFor();
    assert.deepEqual(await find.boundingBox(), top, 'at the same place on both pages');
    assert.doesNotMatch(await page.locator('.settings-content').innerText(), /store is not|Looking/i);
    await find.fill('water');
    const hits = page.locator('#settings-plugin-hits');
    await hits.getByText(CLOSED).waitFor();
    await hits.getByText('Garden', { exact: true }).waitFor();
    await page.locator('#settings-plugins-discover').getByRole('button', { name: 'Build', exact: true }).waitFor();
    assert.deepEqual(await find.boundingBox(), top);
    await fits(phone, 'a match on Discover');
    await shoot(phone, 'discover-search');
    await find.fill('zebra');
    await hits.getByText(/None of your installed plugins matches/).waitFor();
    await shoot(phone, 'discover-nothing');

    // what was typed goes over to the other page, and a found plugin leads to its row
    await page.getByRole('radio', { name: 'Installed', exact: true }).tap();
    await installed(page).waitFor();
    assert.equal(await installed(page).inputValue(), 'zebra');
    await page.locator('#settings-plugins').getByRole('button', { name: 'Look in Discover', exact: true }).tap();
    await discover(page).waitFor();
    assert.equal(await discover(page).inputValue(), 'zebra');
    await discover(page).fill('offers');
    await hits.getByRole('button', { name: 'Show Sales board', exact: true }).tap();
    await installed(page).waitFor();
    assert.equal(await installed(page).inputValue(), '', 'the whole list again, at that plugin');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Sales board');
  }

  // ---- fifty plugins, on both phones and in a wide window: the field stays in view while they scroll under it, and finds the one
  for (let n = 1; n <= 47; n += 1) await put(`extra-${n}`, `Extra ${n}`, 'One of many');
  const wide = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  wide.setDefaultTimeout(20_000);
  wide.on('pageerror', (error) => errors.push(error.message));
  await wide.goto(ownPageUrl(runtime));
  await wide.waitForFunction(() => Boolean(localStorage.getItem('wf.token')));
  for (const one of [...phones, { width: 1200, page: wide }]) {
    const { page, width } = one;
    const list = page.locator('#settings-plugins');
    await go(one, '#/settings/plugins');
    await list.getByText('Extra 47', { exact: true }).waitFor({ state: 'attached' });
    await shoot(one, 'installed-fifty');
    for (const part of [0.5, 1]) {
      const now = await page.evaluate((share) => {
        const body = document.querySelector('.settings-body'), field = document.querySelector('.plugin-find input');
        body.scrollTop = (body.scrollHeight - body.clientHeight) * share;
        const frame = body.getBoundingClientRect(), box = field.getBoundingClientRect();
        const seen = (y) => document.elementFromPoint(box.left + box.width / 2, y);
        const above = [];
        for (let y = Math.ceil(frame.top); y < box.top; y += 1) if (seen(y)?.closest('.set-row')) above.push(y);
        return { moved: body.scrollTop, down: box.top - frame.top, seen: seen(box.top + box.height / 2) === field, above };
      }, part);
      assert.ok(now.moved > 400, `${width}: the page scrolls`);
      assert.ok(now.down >= 0 && now.down <= 12, `${width}: the field is at the top edge of the page, ${now.down} px below it`);
      assert.equal(now.seen, true, `${width}: nothing lies over the field`);
      assert.deepEqual(now.above, [], `${width}: no row shows above the field`);
      if (part < 1) await shoot(one, 'installed-fifty-scrolled');
    }
    // a button that the keyboard reaches is not left under the field
    const hidden = await list.getByRole('button', { name: /Extra 20$/ }).first().evaluate((button) => {
      const body = document.querySelector('.settings-body');
      body.scrollTop += button.getBoundingClientRect().top - body.getBoundingClientRect().top - 10;
      button.focus();
      const box = button.getBoundingClientRect();
      return !button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    });
    assert.equal(hidden, false, `${width}: the focused button shows`);
    // the mark beside the plugin a link led to goes under the field with its row
    await go(one, '#/settings/plugins/extra-20');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Extra 20');
    const beside = async (what, by) => {
      const clip = await page.evaluate(([of, down]) => {
        const body = document.querySelector('.settings-body'), field = document.querySelector('.plugin-find'), row = document.querySelector('.set-row.plugin-here');
        body.scrollTop += row.getBoundingClientRect().top - field.getBoundingClientRect().top - down;
        const box = (of === 'row' ? row : field).getBoundingClientRect();
        return { x: Math.floor(box.left) - 14, y: Math.ceil(box.top) + 4, width: 14, height: 40 };
      }, [what, by]);
      await page.waitForTimeout(250);
      return (await page.screenshot({ clip })).toString('base64');
    };
    const plain = await beside('field', 300);
    assert.notEqual(await beside('row', 300), plain, `${width}: the mark shows beside its row`);
    assert.equal(await beside('field', 4), plain, `${width}: the mark does not show beside the field`);
    await go(one, '#/settings/plugins');
    // a search begun far down starts at the first match
    assert.ok(await page.evaluate(() => { const body = document.querySelector('.settings-body'); body.scrollTop = body.scrollHeight; return body.scrollTop; }) > 400, `${width}: far down`);
    await installed(page).pressSequentially('one of');
    await page.waitForFunction(() => document.querySelector('.settings-body').scrollTop === 0);
    await installed(page).fill('garden');
    await list.getByText('Extra 47', { exact: true }).waitFor({ state: 'detached' });
    await list.getByText('Garden', { exact: true }).waitFor();
  }

  // ---- the keyboard open while the store is not: this device's plugins, then those of another one
  for (const phone of await phonesOn(runtime, withLaptop)) {
    const { page } = phone;
    const hits = { first: '#settings-plugins-discover', group: '#settings-plugin-hits' };
    await keyboard(phone, 'closed-discover', '#/settings/plugins/discover', { ...hits, title: 'Garden' });
    await discover(page).fill('');
    await page.getByRole('combobox', { name: 'Device', exact: true }).tap();
    await page.getByRole('option', { name: 'Laptop' }).tap();
    await keyboard(phone, 'laptop-discover', '#/settings/plugins/discover', { ...hits, title: 'Watering cans' });
    await keyboard(phone, 'laptop-installed', '#/settings/plugins', { first: '#settings-device-plugins', title: 'Watering cans', gone: 'Wall clock' });
  }

  // ---- an open store: the same field searches it
  const open = await start({
    'someone.water': { files: { 'index.html': '<title>water</title>' }, title: 'Watering plan', about: 'What to water today' },
    'someone.clock': { files: { 'index.html': '<title>clock</title>' }, title: 'World clock', about: 'The time where your people are' },
  }, withLaptop);
  await open.put('garden', 'Garden', 'What to water, and when');
  await open.put('hours', 'Hours', 'Who worked how long this week');
  for (const other of open.phones) {
    await go(other, '#/settings/plugins/discover');
    const store = other.page.locator('#settings-plugin-search');
    await store.getByText('World clock', { exact: true }).waitFor();
    await discover(other.page).fill('water');
    await store.getByText('1 found', { exact: true }).waitFor();
    assert.equal(await store.getByText('World clock', { exact: true }).count(), 0);
    await fits(other, 'the open store');
    await shoot(other, 'discover-open-search');
  }

  // ---- the keyboard open with the store open
  for (const phone of open.phones) {
    await keyboard(phone, 'discover', '#/settings/plugins/discover', { first: '#settings-plugin-search', title: 'Watering plan', gone: 'World clock' });
    await keyboard(phone, 'installed', '#/settings/plugins', { first: '#settings-plugins', title: 'Garden', gone: 'Hours' });
  }

  assert.deepEqual(errors, []);
});
