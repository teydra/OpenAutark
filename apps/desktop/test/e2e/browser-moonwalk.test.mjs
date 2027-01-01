// Moonwalk on a real agent tab: the tab alone in both motion modes, then whole jobs with a scripted model.
// Owns: what reaches Chromium, including a thing that changes between the decision and the press. Never: real accounts, profiles or sites.
// Installed Chrome or Edge, or AUTARK_TEST_CHROMIUM. Sites served by the test; no downloads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { ownMoon } from '../../src/runtime/browser/moon-own.ts';
import { MoonTabPage } from '../../src/runtime/browser/moon-page.ts';
import { moonwalk } from '../../src/runtime/moonwalk/job.ts';
import { HiddenFields } from '../../src/shared/secrets/hidden-fields.ts';

const executablePath = process.env.AUTARK_TEST_CHROMIUM;
let channel;
try { channel = detectChannel(); } catch { /* no installed browser */ }
const skip = !executablePath && !channel && 'needs Chrome or Edge';

async function open(t) {
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  return browser.newContext({ serviceWorkers: 'block' });
}

const html = `<!doctype html><title>Basket</title>
  <input aria-label="Note"><input type=password aria-label="Password">
  <button onclick="this.textContent='Done'">Start</button>
  <button onclick="document.querySelector('output').textContent=confirm('Continue?')?'Yes':'No'">Ask</button>
  <button onclick="document.querySelector('#file').click()">Attach</button>
  <input hidden id=file type=file onchange="document.querySelector('output').textContent=this.files[0].name">
  <a href="/detail" target="_blank">Details</a><output></output>`;
test('Moonwalk drives an agent tab in fast and human motion', { skip, timeout: 60_000 }, async (t) => {
  const context = await open(t);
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
      assert.equal(await page.locator('output').textContent(), 'browser-moonwalk.test.mjs');
      assert.match((await act('Details')).head, /Detail/);
      assert.notEqual(session.active, page);
      await session.active.close();
      assert.match((await look()).head, /Basket/);
    } finally { await job.close(); }
  }
});

test('a card with its own button has to be pressed on the card itself', { skip, timeout: 45_000 }, async (t) => {
  const context = await open(t);
  await context.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: `
    <!doctype html><title>Reading list</title>
    <div id="book" role="button" style="position:relative;width:300px;height:100px">
      Book <button id="remove" style="position:absolute;inset:30px 60px">Remove</button>
    </div>
    <script>
      window.pressed = [];
      document.addEventListener('click', e => pressed.push(e.target.id));
    </script>` }));
  for (const human of [false, true]) {
    const page = await context.newPage();
    await page.goto('https://library.example/books');
    const session = { context, active: page, hidden: new HiddenFields() };
    const ctx = { agent: { id: 'test', name: 'Test' }, services: {} };
    const service = { tabOf: async () => ({ session, page, tab: 'one' }), takeovers: { active: () => false } };
    const tab = await new MoonTabPage(ownMoon(ctx, service), { human }).open();
    try {
      const press = async () => {
        await tab.look();
        const n = tab.order.find((i) => tab.kinds[i] === 'open');
        assert.ok(n, 'missing card');
        return tab.do({ do: 'press', n });
      };
      assert.equal(await press(), null);
      assert.deepEqual(await page.evaluate(() => window.pressed), ['book']);
      await page.locator('#remove').evaluate((el) => { el.style.inset = '0'; el.style.width = '100%'; el.style.height = '100%'; });
      assert.ok(await press(), 'no free spot on the card');
      assert.deepEqual(await page.evaluate(() => window.pressed), ['book']);
    } finally { await tab.close(); await page.close(); }
  }
});

test('Moonwalk works with one model and leaves a thing alone that changed or was covered before the press', { skip, timeout: 90_000 }, async (t) => {
  const context = await open(t);
  await context.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: library }));
  for (const mode of ['click', 'key', 'type']) await exercise(context, mode);
  for (const change of ['renamed', 'renamed on arrival', 'covered']) await exercise(context, 'click', change);
});

const library = `<!doctype html><title>Library</title>
  <form action="/preview">
    <input id="book" aria-label="Book">
    <button id="sample">Preview</button>
  </form>
  <p id="result"></p>
  <script>
    window.eventsSeen = [];
    document.addEventListener('submit', e => e.preventDefault());
    document.addEventListener('keydown', e => { if (e.key === 'Enter') eventsSeen.push(e.key); });
    document.addEventListener('click', e => {
      eventsSeen.push(e.target.id);
      if (e.target.id === 'sample') document.querySelector('#result').textContent = 'Shelf B17';
    });
  </script>`;

/** One job with a scripted model. With `change` the button becomes another one after the model chose it: no press may arrive. */
async function exercise(context, mode, change) {
  const page = await context.newPage();
  const session = { context, active: page, hidden: new HiddenFields() };
  const ctx = { agent: { id: 'test', name: 'Test' }, services: {} };
  const service = { tabOf: async () => ({ session, page, tab: 'one' }), takeovers: { active: () => false } };
  await page.goto('https://library.example/books');
  await page.focus('#sample');
  const roles = [];
  let changed = false;
  // No timer: the app's gate runs after the model's choice and before the hands move.
  const gate = async () => {
    if (change && !changed) {
      changed = true;
      await page.evaluate((what) => {
        const sample = document.querySelector('#sample');
        const rename = () => { sample.textContent = 'Buy for EUR 50'; };
        if (what === 'renamed') rename();
        else if (what === 'renamed on arrival') sample.addEventListener('mouseenter', rename, { once: true });
        else document.body.insertAdjacentHTML('beforeend', '<div id="cover" style="position:fixed;inset:0;background:white">One moment</div>');
      }, change);
    }
    return {};
  };
  const tab = await new MoonTabPage(ownMoon(ctx, service), { human: false, gate }).open();
  try {
    const ask = async ({ role, messages, onLine }, bill) => {
      const content = messages.at(-1).content;
      bill.push({ model: 'fixture', in: 1, out: 1, read: 0, write: 0, first: 0, ms: 0 });
      roles.push(role);
      let line;
      if (roles.length === 1) {
        const ref = mode === 'type' ? content.match(/\[field (\d+) Book\b/) : content.match(/\[(\d+) Preview\]/);
        assert.ok(ref, content);
        line = mode === 'type' ? 's ' + ref[1] + ' "Atlas"' : mode === 'key' ? 'k enter' : ref[1];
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
    const told = JSON.stringify({ mode, change, events, roles, result });
    assert.ok(roles.every((role) => role === 'work' || (change && role === 'help')), told); // stuck, a stronger model takes over
    if (change) {
      assert.ok(changed, told);
      if (change === 'covered') assert.equal(await page.locator('#cover').count(), 1);
      else assert.equal(await page.textContent('#sample'), 'Buy for EUR 50', told);
      assert.deepEqual(events, [], told);
      assert.notEqual(result.end, 'answer', told);
    } else {
      assert.deepEqual(events, mode === 'click' ? ['sample'] : ['Enter', 'sample'], told);
      if (mode === 'type') assert.equal(await page.inputValue('#book'), 'Atlas');
      assert.equal(result.end, 'answer', told);
      assert.equal(result.answer, 'Shelf B17');
      assert.match(result.shown, /Shelf B17/);
    }
  } finally {
    await tab.close();
    await page.close();
  }
}
