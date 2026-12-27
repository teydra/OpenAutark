// Moonwalk jobs sharing an agent's browser context. Owns: which job gets the tab and its dialogs.
// Never: a real profile, a download or the network. All page content comes from the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { ownMoon } from '../../src/runtime/browser/moon-own.ts';
import { MoonTabPage } from '../../src/runtime/browser/moon-page.ts';
import { HiddenFields } from '../../src/shared/secrets/hidden-fields.ts';

const executablePath = process.env.AUTARK_TEST_CHROMIUM || process.env.CHROME_PATH;
let channel;
try { channel = detectChannel(); } catch { /* no installed browser */ }
const skip = !executablePath && !channel && 'needs Chrome or Edge';

async function fixture(t, names) {
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><title>${new URL(route.request().url()).pathname.slice(1)}</title>
      <button onclick="document.querySelector('output').textContent=confirm(document.title+'?')?'Yes':'No'">Ask</button>
      <output></output>`,
  }));
  const pages = new Map();
  for (const name of names) {
    const page = await context.newPage();
    await page.goto('https://parallel.example/' + name);
    pages.set(name, page);
  }
  const session = { context, active: pages.get(names[0]), hidden: new HiddenFields() };
  const ctx = { agent: { id: 'test', name: 'Test' }, services: {} };
  const service = {
    tabOf: async (_, tab) => {
      const page = tab ? pages.get(tab) : session.active;
      return { session, page, tab: names.find((name) => pages.get(name) === page) };
    },
    takeovers: { active: () => false },
  };
  return { pages, run: (name) => ownMoon(ctx, service, name) };
}

async function press(job, label) {
  const n = job.order.find((i) => job.names[i] === label);
  assert.ok(n, 'missing ' + label);
  assert.equal(await job.do({ do: 'press', n }), null);
  await job.settle();
  await job.look();
}

test('a job on another tab cannot dismiss my confirmation', { skip, timeout: 60_000 }, async (t) => {
  const { pages, run } = await fixture(t, ['Alpha', 'Bravo']);
  const a = new MoonTabPage(run('Alpha'));
  const b = new MoonTabPage(run('Bravo'));
  try {
    await Promise.all([a.open(), b.open()]);
    for (const [name, job] of [['Alpha', a], ['Bravo', b]]) {
      const page = pages.get(name);
      await page.bringToFront();
      await press(job, 'Ask');
      assert.equal(job.dialog?.text, name + '?');
      await press(job, 'OK');
      assert.equal(await page.locator('output').textContent(), 'Yes');
    }
  } finally { await Promise.all([a.close(), b.close()]); }
});

test('simultaneous starts on one tab leave only the last job in control', { skip, timeout: 60_000 }, async (t) => {
  const { run } = await fixture(t, ['Alpha']);
  const jobs = [];
  const begin = { op: 'begin', human: false };
  try {
    // First on an idle page, then while the previous winner still has a session to detach.
    for (let round = 0; round < 2; round++) {
      const first = run('Alpha');
      const last = run('Alpha');
      jobs.push(first, last);
      await Promise.all([assert.rejects(first(begin), { code: 'not_found' }), last(begin)]);
      for (const old of jobs.slice(0, -1)) await assert.rejects(old({ op: 'look' }), { code: 'not_found' });
      assert.match((await last({ op: 'look' })).view.head, /Alpha/);
    }
  } finally { await Promise.all(jobs.map((job) => job({ op: 'end' }))); }
});
