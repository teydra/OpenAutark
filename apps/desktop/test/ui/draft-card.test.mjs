// The `draft` card in a real renderer, with made-up text: To, Subject, the text with its line breaks, "Open in mail" (a
// mailto link, the app's one link path) and "Copy". Clipboard and window.open are stand-ins (nothing leaves this PC).
// AUTARK_TEST_SHOTS=<folder> keeps pictures.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { externalUrl } from '../../src/main/security.ts';

const root = path.resolve(import.meta.dirname, '../..');
const TEXT = 'Hello Alex,\n\nthe offer for the garden wall is attached: 100 % fixed price & no extra costs?\n\nKind regards\nSam Müller';
const message = (block) => `Here is your mail.\n\n\`\`\`ui\n${JSON.stringify({ type: 'draft', ...block })}\n\`\`\``;

test('draft card: both buttons, an encoded mailto link, no address, a long text', { timeout: 180_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { MessageBody } from './src/ui/blocks/MessageBody.tsx';
      window.showMessage = (id, body) => render(h(MessageBody, { key: id, message: { id, conversationId: 'c1', seq: 1, authorId: 'a1', authorKind: 'agent', state: 'final', kind: 'text', body } }), document.getElementById('chat'));
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());

  const errors = [];
  const open = async (options) => {
    const page = await (await browser.newContext(options)).newPage();
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="padding:16px;overflow:auto"><div id="chat"></div></body>' });
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate(() => {
      window.copied = [];
      window.opened = [];
      window.open = (url) => { window.opened.push(url); return null; };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copied.push(text); } } });
    });
    return page;
  };
  const show = async (page, id, block) => {
    await page.evaluate(([key, body]) => window.showMessage(key, body), [id, message(block)]);
    await page.getByRole('button', { name: 'Copy', exact: true }).waitFor({ timeout: 5000 });
  };
  const shot = async (page, name) => {
    if (process.env.AUTARK_TEST_SHOTS) await page.screenshot({ path: path.join(process.env.AUTARK_TEST_SHOTS, `${name}.png`) });
  };
  /** The last link "Open in mail" gave the app, with what a mail program reads out of it. */
  const link = async (page) => {
    await page.getByRole('button', { name: 'Open in mail' }).click();
    const url = await page.evaluate(() => window.opened.at(-1));
    const [address, query] = url.slice('mailto:'.length).split('?');
    const fields = Object.fromEntries(query.split('&').map((pair) => pair.split('=').map(decodeURIComponent)));
    return { url, address, ...fields };
  };
  const copy = async (page) => {
    await page.getByRole('button', { name: /^Cop(y|ied)$/ }).click();
    return page.evaluate(() => window.copied.at(-1));
  };

  const page = await open({ viewport: { width: 700, height: 520 } });
  const card = page.locator('.b-draft');

  await show(page, 'm1', { to: 'Alex Example <alex@example.com>', subject: 'Offer: wall & gate #2', text: TEXT });
  await shot(page, 'draft-card');
  assert.match(await card.innerText(), /To\s+Alex Example <alex@example\.com>\s+Subject\s+Offer: wall & gate #2/);
  assert.ok((await card.innerText()).includes(TEXT), 'the text keeps its line breaks');
  assert.deepEqual(await card.locator('button').allInnerTexts(), ['Open in mail', 'Copy']);
  assert.deepEqual(await card.locator('button').evaluateAll((all) => all.map((button) => button.className)), ['button secondary', 'button secondary'], 'equal weight');
  const mail = await link(page);
  assert.equal(mail.address, 'alex@example.com');
  assert.equal(mail.subject, 'Offer: wall & gate #2');
  assert.equal(mail.body, TEXT.replaceAll('\n', '\r\n'), 'a mailto body has CRLF line breaks (RFC 6068)');
  assert.doesNotMatch(mail.url, /[ \n#]/, 'subject and body are URL-encoded');
  assert.equal(externalUrl(mail.url, { mailto: true }), mail.url, 'the app\'s own link check passes it unchanged');
  assert.equal(await copy(page), `Subject: Offer: wall & gate #2\n\n${TEXT}`);

  await show(page, 'm2', { subject: 'Offer', text: TEXT });
  await shot(page, 'draft-card-no-address');
  assert.match(await card.innerText(), /No email address yet/);
  assert.deepEqual(await card.locator('button').allInnerTexts(), ['Copy']);

  const long = Array.from({ length: 120 }, (_, i) => `Zeile ${i}: Grüße 🙂`).join('\n');
  await show(page, 'm3', { to: 'alex@example.com', subject: 'Long', text: long });
  await shot(page, 'draft-card-long');
  const cut = await link(page);
  assert.ok(cut.url.length <= 1800, `link of ${cut.url.length} characters`);
  assert.ok(cut.url.length > 1700, 'as much as fits');
  assert.ok(cut.body.endsWith('…'), 'the mail program shows that it is cut');
  assert.ok(long.replaceAll('\n', '\r\n').startsWith(cut.body.slice(0, -1)), 'the start of the text, no broken character');
  assert.match(await card.innerText(), /Too long for the mail link/);
  assert.equal(await copy(page), `Subject: Long\n\n${long}`, 'Copy has the whole text');

  // A phone: the card fits its width.
  const phone = await open({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  await show(phone, 'm4', { to: 'a.very.long.address.for.a.narrow.phone.screen@department.example.com', subject: 'Offer', text: TEXT });
  await shot(phone, 'draft-card-phone');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 360);

  assert.deepEqual(errors, [], 'no page errors');
});
