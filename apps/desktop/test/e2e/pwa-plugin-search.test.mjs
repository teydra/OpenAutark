// Settings › Plugins on a phone, on the real headless runtime: the search field stands at the top of Installed and of Discover
// with no plugin, three or fifty, and it searches. While the public store is not open, a search on Discover still answers: what
// is installed and matches, one sentence about the store, and the ways to a new plugin. With an open store it searches the store.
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

test('plugins on a phone: a search field that is always there', { timeout: 420_000, skip: !channel && !executablePath }, async (t) => {
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });
  const errors = [];

  /** A runtime with its store, and one phone page of each size on it. */
  const start = async (stored) => {
    const shop = await pluginShop(stored);
    t.after(() => shop.close());
    const runtime = await startRuntime({ env: { WORKFORCE_TEST_PLUGIN_STORE: shop.base } });
    t.after(() => runtime.stop());
    const phones = [];
    for (const size of SIZES) {
      const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(ownPageUrl(runtime));
      await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')));
      await page.waitForSelector('.mobile-shell');
      phones.push({ width: size.width, page });
    }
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
    await page.locator(hash.endsWith('/discover') ? '#settings-plugins-discover' : '#settings-plugins').waitFor();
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

  // ---- the pictures of the two pages, before anything is asked of them
  const { phones, put } = await start({});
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

  // ---- fifty plugins: the field is still at the top, and finds the one
  for (let n = 1; n <= 47; n += 1) await put(`extra-${n}`, `Extra ${n}`, 'One of many');
  const [phone] = phones;
  await go(phone, '#/settings/plugins');
  await phone.page.locator('#settings-plugins').getByText('Extra 47', { exact: true }).waitFor({ state: 'attached' });
  await shoot(phone, 'installed-fifty');
  await installed(phone.page).fill('garden');
  await phone.page.locator('#settings-plugins').getByText('Extra 47', { exact: true }).waitFor({ state: 'detached' });
  await phone.page.locator('#settings-plugins').getByText('Garden', { exact: true }).waitFor();

  // ---- an open store: the same field searches it
  const open = await start({
    'someone.water': { files: { 'index.html': '<title>water</title>' }, title: 'Watering plan', about: 'What to water today' },
    'someone.clock': { files: { 'index.html': '<title>clock</title>' }, title: 'World clock', about: 'The time where your people are' },
  });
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

  assert.deepEqual(errors, []);
});
