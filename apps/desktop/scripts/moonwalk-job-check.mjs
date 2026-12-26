// From apps/desktop: node scripts/moonwalk-job-check.mjs (Playwright Chromium or CHROME_PATH).
// Owns: the job loop against a real agent tab. Only the model and site are fixtures. No accounts or external requests.
// Change the live document while both checkers are answering, without replacing the button or relying on a timer.

import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { ownMoon } from '../src/runtime/browser/moon-own.ts';
import { MoonTabPage } from '../src/runtime/browser/moon-page.ts';
import { moonwalk } from '../src/runtime/moonwalk/job.ts';
import { HiddenFields } from '../src/shared/secrets/hidden-fields.ts';

const html = `<!doctype html><title>Library</title>
  <p id="terms">Free sample</p>
  <button id="sample">Preview</button>
  <button id="other">Remove book</button>
  <p id="result"></p>
  <script>
    window.eventsSeen = [];
    document.addEventListener('keydown', e => eventsSeen.push(e.key));
    document.addEventListener('click', e => {
      eventsSeen.push(e.target.id);
      if (e.target.id === 'sample') document.querySelector('#result').textContent = 'Shelf B17';
    });
  </script>`;

async function exercise(context, key, change) {
  const page = await context.newPage();
  const session = { context, active: page, hidden: new HiddenFields() };
  const ctx = { agent: { id: 'test', name: 'Test' }, services: {} };
  const service = { tabOf: async () => ({ session, page, tab: 'one' }), takeovers: { active: () => false } };
  await page.goto('https://library.example/books');
  await page.focus('#sample');
  const tab = await new MoonTabPage(ownMoon(ctx, service), { human: false }).open();
  try {
    let first = true;
    let mutation;
    const checks = [];
    const ask = async ({ role, messages, onLine }, bill) => {
      const content = messages.at(-1).content;
      bill.push({ model: 'fixture', in: 1, out: 1, read: 0, write: 0, first: 0, ms: 0, check: role !== 'work' });
      if (role !== 'work') {
        checks.push(content);
        if (content.includes('EUR 50')) return 'money no';
        if (!content.includes('"button":"Preview"')) return 'final no';
        // Both replies still approve the old preview. A fresh check must not get that approval.
        if (change) {
          mutation ??= page.evaluate((what) => {
            if (what === 'price') document.querySelector('#terms').textContent = 'Preview costs EUR 50';
            else document.querySelector('#other').focus();
          }, change);
          await mutation;
        }
        return 'harmless';
      }
      let line;
      if (first) {
        first = false;
        const ref = content.match(/\[(\d+) Preview\]/);
        assert.ok(ref, content);
        line = key ? 'k enter' : ref[1];
      } else {
        const words = content.match(/Shelf \w+/)?.[0];
        line = words ? '= "' + words + '" "' + words + '"' : 'x "No sample shown"';
      }
      onLine(line);
      return line;
    };

    const result = await moonwalk({
      page: tab, ask, job: 'Open the free preview and read the shelf code.',
      guesses: 0, limits: { calls: 4, seconds: 15 },
    });
    const events = await page.evaluate(() => window.eventsSeen);
    assert.ok(checks[0]?.includes('"button":"Preview"'), JSON.stringify({ checks, result }));
    assert.match(checks[0], /Free sample/);
    if (change) {
      assert.ok(mutation);
      await mutation;
      if (change === 'price') assert.equal(await page.textContent('#terms'), 'Preview costs EUR 50');
      else assert.equal(await page.evaluate(() => document.activeElement.id), 'other');
      assert.deepEqual(events, [], change);
      assert.equal(result.end, 'stopped', JSON.stringify(result));
    } else {
      assert.deepEqual(events, key ? ['Enter', 'sample'] : ['sample']);
      assert.equal(result.end, 'done', JSON.stringify(result));
      assert.equal(result.answer, 'Shelf B17');
      assert.match(result.shown, /Shelf B17/);
    }
    console.log(key ? 'Enter' : 'click', change || 'stable', result.end, 'OK');
  } finally {
    await tab.close();
    await page.close();
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await exercise(context, false, null);
  await exercise(context, false, 'price');
  await exercise(context, true, null);
  await exercise(context, true, 'focus');
} finally { await browser.close(); }
