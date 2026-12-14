// Bundle the synthetic fixture alone. No application, profile, external requests or screenshots.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
let channel;
try { channel = detectChannel(); } catch { /* use cached Chromium */ }
const skip = !channel && !existsSync(chromium.executablePath()) && 'No local Chromium';
const reads = page => page.evaluate(() => fixture.reads);
const focused = locator => locator.evaluate(element => element === document.activeElement);

for (const phone of [false, true]) {
  const width = phone ? 360 : 1280;
  test(`company calendar at ${width}px, ${phone ? 'touch' : 'keyboard'}`, { skip }, async t => {
    const bundle = await build({
      absWorkingDir: root, entryPoints: ['test/fixtures/company-calendar/main.tsx'], tsconfig: 'tsconfig.ui.json',
      bundle: true, write: false, format: 'iife', globalName: 'fixture',
    });
    const browser = await chromium.launch({ channel, args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: phone, hasTouch: phone, offline: true });
    page.setDefaultTimeout(3000);
    const unexpected = [];
    page.on('pageerror', error => unexpected.push(error.message));
    await page.route('**/*', route => {
      unexpected.push(route.request().url());
      return route.abort();
    });
    await page.setContent(await readFile(new URL('../fixtures/company-calendar/index.html', import.meta.url), 'utf8'));
    await page.addScriptTag({ content: bundle.outputFiles[0].text });

    const overlay = page.locator('#overlay');
    const toggle = page.getByRole('checkbox', { name: 'Company calendar' });
    const buttons = page.getByRole('button');
    const first = page.getByRole('button', { name: '3 finished on Sun 28 Mar' });
    const second = page.getByRole('button', { name: '1 finished on Mon 29 Mar' });
    const empty = async () => {
      assert.equal((await overlay.textContent()).trim(), 'Company calendar');
      assert.equal(await overlay.locator('article, button, li').count(), 0);
    };
    const activate = async locator => {
      if (phone) await locator.tap();
      else {
        assert.ok(await focused(locator));
        await page.keyboard.press('Space');
      }
    };
    assert.match(await page.evaluate(() => fixture.preview()), /Keep company work with the AI.*Omit "at" for AI work/s);
    assert.equal(await toggle.isChecked(), false);
    await page.evaluate(() => fixture.refresh());
    await empty();
    assert.deepEqual(await reads(page), { loads: 0, opens: 0, rows: 0, results: 0 });
    assert.ok((await overlay.locator('label').boundingBox()).height >= 44);
    await page.keyboard.press('Tab');
    await activate(phone ? overlay.locator('label') : toggle);
    assert.ok(await toggle.isChecked());
    assert.deepEqual(await overlay.locator('time').allTextContents(), ['Sun 28 Mar', 'Mon 29 Mar']);
    assert.deepEqual(await overlay.locator('p').allTextContents(), [
      'All day · ⚑ Proof due', '14:37 · ⚑ Cover due', '09:00–10:00 · Paper workshop',
    ]);
    assert.equal(await buttons.count(), 2);
    assert.equal(await first.getAttribute('aria-expanded'), 'false');
    assert.equal(await second.getAttribute('aria-expanded'), 'false');
    assert.ok((await first.boundingBox()).height >= 44);
    assert.equal(await overlay.locator('li, h3').count(), 0);
    assert.deepEqual(await reads(page), { loads: 1, opens: 1, rows: 7, results: 0 });

    if (!phone) await page.keyboard.press('Tab');
    await activate(first);
    assert.ok(await focused(first));
    assert.equal(await first.getAttribute('aria-expanded'), 'true');
    assert.equal(await second.getAttribute('aria-expanded'), 'false');
    assert.ok(await first.evaluate(el => document.getElementById(el.getAttribute('aria-controls'))?.checkVisibility()));
    const groups = overlay.locator('section');
    assert.deepEqual(await groups.locator('h3').allTextContents(), ['Paper edition', 'Packing']);
    assert.deepEqual(await groups.first().locator('li').allTextContents(), ['Folded the pages.', 'Bound the first copy.']);
    assert.deepEqual(await groups.last().locator('li').allTextContents(), ['Sealed the box.']);
    assert.equal((await reads(page)).results, 3);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const days = await overlay.locator('article').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
    assert.equal(days[0] === days[1], !phone);
    await activate(first);
    assert.ok(await focused(first));
    assert.equal(await first.getAttribute('aria-expanded'), 'false');
    assert.equal(await overlay.locator('section').count(), 0);
    if (!phone) await page.keyboard.press('Tab');
    await activate(second);
    assert.ok(await focused(second));
    assert.deepEqual(await overlay.locator('li').allTextContents(), ['Sent the sample.']);
    assert.equal((await reads(page)).results, 4);

    // Switch off with results visible. A refresh while off cannot open a snapshot.
    if (!phone) {
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Shift+Tab');
    }
    const beforeOff = await reads(page);
    await activate(toggle);
    await page.evaluate(() => fixture.refresh());
    await empty();
    assert.deepEqual(await reads(page), beforeOff);

    // Revoke while a disclosure waits. Even a late completion must do no field reads.
    await activate(toggle);
    await page.evaluate(() => { window.resume = fixture.pauseNext(); });
    if (!phone) await page.keyboard.press('Tab');
    await activate(first);
    await empty();
    assert.ok(await focused(toggle));
    const waiting = await reads(page);
    await page.evaluate(() => { fixture.replaceSource('denied'); return fixture.refresh(); });
    assert.equal(await overlay.textContent(), '');
    assert.ok(await focused(page.getByRole('heading', { level: 1 })));
    assert.deepEqual(await reads(page), waiting);

    await page.evaluate(() => fixture.replaceSource('press'));
    await empty();
    assert.equal(await toggle.isChecked(), false);
    if (!phone) await page.keyboard.press('Tab');
    await activate(toggle);
    const fresh = await reads(page);
    assert.equal(fresh.rows, waiting.rows + 1);
    await page.evaluate(() => window.resume());
    assert.deepEqual(await reads(page), fresh);
    assert.deepEqual(await overlay.locator('p').allTextContents(), ['09:00–10:00 · Ink fair']);
    assert.equal(await buttons.count(), 0);
    assert.equal((await reads(page)).results, 4);
    assert.deepEqual(unexpected, []);
  });
}
