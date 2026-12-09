// Settings › Calendar: Outlook / Microsoft 365 Connect works out of the box; Google Calendar Connect is enabled when the
// runtime was built with Google desktop values (fake ones in tests). The person's own apps sit behind a collapsed
// "Advanced" – one short sentence, then the two rows (Use your own Google app / Microsoft app) once it is opened. Checked on
// a desktop window and a 360 px phone page against a real runtime (demo data, fake engine).
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// WORKFORCE_SHOTS=<folder> keeps the screenshots (desktop and phone width, Advanced closed and open).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.WORKFORCE_SHOTS;
// Set by the test invocation that builds the runtime with fake Google desktop values.
const googleBuiltIn = process.env.WORKFORCE_TEST_GOOGLE_BUILT_IN === '1';

test('Default Connect buttons match the build and own-app rows hide behind Advanced', { timeout: 180_000, skip: !channel }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const browser = await chromium.launch({ channel, headless: true, args: ['--disable-gpu'] });
  t.after(() => browser.close());
  for (const view of [
    { name: 'desktop', viewport: { width: 1100, height: 900 }, phone: false },
    { name: 'phone', viewport: { width: 360, height: 780 }, phone: true },
  ]) {
    await t.test(view.name, async () => {
      const context = await browser.newContext({ viewport: view.viewport, deviceScaleFactor: view.phone ? 2 : 1, isMobile: view.phone, hasTouch: view.phone, colorScheme: 'light', timezoneId: 'Europe/Vienna', locale: 'en-GB' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(ownPageUrl(runtime));
      await page.locator(view.phone ? '.mobile-shell' : '.shell').first().waitFor();
      await page.evaluate(() => { location.hash = '#/settings/calendar'; });
      const google = page.locator('.set-row', { hasText: 'Connect Google Calendar' });
      const outlook = page.locator('.set-row', { hasText: 'Connect Outlook / Microsoft 365' });
      await google.waitFor();
      assert.equal(await google.getByRole('button', { name: 'Connect' }).isEnabled(), googleBuiltIn, 'Connect Google is enabled only with bundled values');
      assert.equal(await outlook.getByRole('button', { name: 'Connect' }).isEnabled(), true, 'Connect Outlook is enabled');
      const googleText = await google.innerText();
      if (googleBuiltIn) assert.doesNotMatch(googleText, /Needs a Google client ID|No Google app/);
      else assert.match(googleText, /No Google app in this build – add your own under Advanced/);
      const advanced = page.getByRole('button', { name: 'Advanced' });
      assert.equal(await advanced.getAttribute('aria-expanded'), 'false', 'Advanced starts closed');
      const hint = page.locator('.set-row', { has: advanced }).locator('.set-row-hint');
      assert.equal(await hint.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), true, 'the Advanced hint fits');
      assert.equal(await page.locator('.set-row', { hasText: 'Use your own Google app' }).count(), 0, 'no own-app row while closed');
      // the phone's page scrolls inside its shell: bring the rows to the top of the screen, then take what the person sees
      const look = async (name, row) => {
        if (!shots) return;
        await row.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: path.join(shots, `settings-calendar-${view.name}-${name}.png`), animations: 'disabled' });
      };
      await look('closed', google);
      await advanced.click();
      await page.locator('.set-row', { hasText: 'Use your own Google app' }).waitFor();
      await page.locator('.set-row', { hasText: 'Use your own Microsoft app' }).waitFor();
      assert.equal(await advanced.getAttribute('aria-expanded'), 'true');
      await look('open', google);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
});