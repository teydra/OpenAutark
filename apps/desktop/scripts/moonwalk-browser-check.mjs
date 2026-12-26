// Moonwalk on real headless Chromium. From apps/desktop: node scripts/moonwalk-browser-check.mjs
// Optional CHROME_PATH: installed Chromium instead of Playwright's. No company or login, every address served in memory.
// Owns: a quick check of the actual page script, the agent's browser binding and the motion. Never: the person's profile.

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { ownMoon } from '../src/runtime/browser/moon-own.ts';
import { MoonTabPage } from '../src/runtime/browser/moon-page.ts';
import { HiddenFields } from '../src/shared/secrets/hidden-fields.ts';

const html = `<!doctype html><title>Basket</title>
  <input aria-label="Note"><input type=password aria-label="Password">
  <button onclick="this.textContent='Done'">Start</button>
  <button onclick="document.querySelector('output').textContent=confirm('Continue?')?'Yes':'No'">Ask</button>
  <button onclick="document.querySelector('#file').click()">Attach</button>
  <input hidden id=file type=file onchange="document.querySelector('output').textContent=this.files[0].name">
  <a href="/detail" target="_blank">Details</a><output></output>`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) => route.fulfill({
    contentType: 'text/html',
    body: route.request().url().endsWith('/detail') ? '<title>Detail</title><p>Item</p>' : html,
  }));
  const page = await context.newPage();
  const session = { context, active: page, hidden: new HiddenFields() };
  const ctx = { agent: { id: 'test', name: 'Test' }, services: {} };
  const service = { tabOf: async () => ({ session, page: session.active, tab: 'one' }), takeovers: { active: () => false } };
  for (const human of [false, true]) {
    const job = await new MoonTabPage(ownMoon(ctx, service), { human }).open();
    try {
      assert.equal(await job.go('https://shop.example/cart'), undefined);
      const look = async () => { const result = await job.look(); assert.ok(result.head); return result; };
      const act = async (label, step = { do: 'press' }) => {
        const n = job.order.find((i) => job.names[i] === label);
        assert.ok(n, 'missing ' + label);
        assert.equal(await job.do({ ...step, n }), null);
        await job.settle();
        return look();
      };
      await look();
      await act('Note', { do: 'type', text: 'hello' });
      assert.equal(await page.locator('input').first().inputValue(), 'hello');
      const echo = await act('Password', { do: 'secret', text: 'fixture-only', host: 'shop.example' });
      assert.doesNotMatch(JSON.stringify(echo), /fixture-only/);
      assert.equal(await page.locator('[type=password]').inputValue(), 'fixture-only');
      await act('Start');
      assert.ok(Object.values(job.names).includes('Done'));
      await act('Ask');
      assert.equal(job.dialog?.text, 'Continue?');
      await act('OK');
      assert.equal(await page.locator('output').textContent(), 'Yes');
      job.files = { note: fileURLToPath(import.meta.url) };
      await act('Attach', { do: 'upload', text: 'note' });
      assert.equal(await page.locator('output').textContent(), 'moonwalk-browser-check.mjs');
      assert.match((await act('Details')).head, /Detail/);
      assert.notEqual(session.active, page);
      await session.active.close();
      assert.match((await look()).head, /Basket/);
      console.log(human ? 'human OK' : 'fast OK');
    } finally { await job.close(); }
  }
} finally { await browser.close(); }
