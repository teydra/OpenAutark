// The browser preview can read a status and prepare a message. Neither is proof of a send.
// Invented pages only; the worker and both checkers are scripted. No live models or sites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { ownMoon } from '../../src/runtime/browser/moon-own.ts';
import { MoonTabPage } from '../../src/runtime/browser/moon-page.ts';
import { moonwalk } from '../../src/runtime/moonwalk/job.ts';
import { report } from '../../src/runtime/moonwalk/job-result.ts';
import { HiddenFields } from '../../src/shared/secrets/hidden-fields.ts';

test('Moonwalk reads a past delivery, but the next Send stays with the agent', { timeout: 60_000 }, async (t) => {
  const executablePath = process.env.AUTARK_TEST_CHROMIUM || process.env.CHROME_PATH;
  let channel;
  if (!executablePath) {
    try { channel = detectChannel(); } catch { /* use Playwright Chromium */ }
  }
  const browser = await chromium.launch({ executablePath, channel, headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const start = 'https://letters.example/compose';
  const posts = [];
  await context.route('**/*', (route) => {
    const req = route.request();
    if (req.method() === 'GET' && req.url() === start) {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Anna</title>
        <p>We sent your message.</p>
        <form action="/receipt" method="post">
          <input aria-label="Message" name="message"><button>Send</button>
        </form>
        <script>
          window.eventsSeen = [];
          document.querySelector('button').onclick = () => window.eventsSeen.push('click');
          document.querySelector('form').onsubmit = () => window.eventsSeen.push('submit');
        </script>` });
    }
    if (req.method() === 'POST') posts.push(req.url());
    return route.abort();
  });
  const page = await context.newPage();
  const session = { context, active: page, hidden: new HiddenFields() };
  const ctx = { agent: { id: 'test', name: 'Test' }, services: {} };
  const service = { tabOf: async () => ({ session, page, tab: 'one' }), takeovers: { active: () => false } };
  await page.goto(start);
  for (const what of ['read', 'claim', 'send']) {
    const tab = await new MoonTabPage(ownMoon(ctx, service), { human: false }).open();
    const ref = (name) => {
      const n = tab.order.find((i) => tab.names[i] === name);
      assert.ok(n, JSON.stringify(tab.what));
      return n;
    };
    let calls = 0;
    const ask = async ({ role, onLine }, bill) => {
      bill.push({ model: 'fixture', in: 1, out: 1, read: 0, write: 0, first: 0, ms: 0, check: role !== 'work' });
      if (role !== 'work') return 'final yes';
      calls++;
      const lines = what === 'read' ? ['= "We sent your message." "We sent your message."']
        : what === 'claim' ? ['= "I sent it." "We sent your message."']
        : ['t ' + ref('Message') + ' "Meet at noon"', String(ref('Send')), '= "Sent."'];
      for (const line of lines) onLine(line);
      return lines.join('\n');
    };
    const job = what === 'read' ? 'Read the status.' : 'Send "Meet at noon" to Anna.';
    let result;
    try {
      result = await moonwalk({ page: tab, ask, job, guesses: 0, limits: { calls: 2, seconds: 10 } });
    } finally { await tab.close(); }
    const trace = JSON.stringify({ what, result, posts });
    assert.equal(calls, 1, trace);
    assert.deepEqual(posts, [], trace);
    assert.deepEqual(await page.evaluate(() => window.eventsSeen), [], trace);
    assert.equal(await page.inputValue('input'), what === 'send' ? 'Meet at noon' : '', trace);
    if (what === 'send') {
      assert.equal(result.end, 'ready', trace);
      assert.match(result.answer, /left "Send" undone/, trace);
    } else {
      assert.equal(result.end, 'answer', trace);
      assert.match(result.shown, /We sent your message\./, trace);
      if (what === 'read') assert.equal(result.answer, 'We sent your message.', trace);
      assert.match(report(result), /^ANSWER \(no final action confirmed\)/, trace);
    }
  }
});
