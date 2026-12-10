// The `draft` card in a real renderer, with made-up text: To, Subject, the text with its line breaks (folded when long),
// "Open in mail" (a mailto link, the app's one link path) and "Copy". Clipboard and window.open are stand-ins (nothing
// leaves this PC).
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

test('draft card: its main button, an encoded mailto link, no address, no subject, a long text', { timeout: 180_000 }, async (t) => {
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
  const copy = async (page, name = /^Cop(y|ied)$/) => {
    await page.getByRole('button', { name }).click();
    return page.evaluate(() => window.copied.at(-1));
  };

  const page = await open({ viewport: { width: 700, height: 520 } });
  const card = page.locator('.b-draft');
  const row = (name) => card.locator(`dt:text-is("${name}") + dd`);
  const actions = () => card.locator('.b-draft-actions button').evaluateAll((all) => all.map((button) => `${button.textContent} ${button.classList[1]}`));

  await show(page, 'm1', { to: 'Alex Example <alex@example.com>', subject: 'Offer: wall & gate #2', text: TEXT });
  await shot(page, 'draft-card');
  assert.equal(await row('To').innerText(), 'Alex Example alex@example.com');
  assert.equal(await row('To').locator('.b-draft-muted').innerText(), 'alex@example.com');
  assert.equal(await row('Subject').innerText(), 'Offer: wall & gate #2');
  assert.ok((await card.innerText()).includes(TEXT), 'the text keeps its line breaks');
  assert.deepEqual(await actions(), ['Open in mail primary', 'Copy secondary']);
  assert.equal(await card.getByRole('button', { name: 'Show all' }).count(), 0, 'a short text is not folded');
  const mail = await link(page);
  assert.equal(mail.address, 'alex@example.com');
  assert.equal(mail.subject, 'Offer: wall & gate #2');
  assert.equal(mail.body, TEXT.replaceAll('\n', '\r\n'), 'a mailto body has CRLF line breaks (RFC 6068)');
  assert.doesNotMatch(mail.url, /[ \n#]/, 'subject and body are URL-encoded');
  assert.equal(externalUrl(mail.url, { mailto: true }), mail.url, 'the app\'s own link check passes it unchanged');
  assert.equal(await copy(page), TEXT, 'Copy takes the text only');
  assert.equal(await copy(page, 'Copy subject'), 'Offer: wall & gate #2');

  await show(page, 'm2', { subject: 'Offer', text: TEXT });
  await shot(page, 'draft-card-no-address');
  assert.equal(await row('To').innerText(), 'No email address yet');
  assert.deepEqual(await actions(), ['Copy primary']);

  await show(page, 'm2b', { to: 'Herr Berger', text: TEXT });
  await shot(page, 'draft-card-name-no-subject');
  assert.equal(await row('To').innerText(), 'Herr Berger · no email address yet');
  assert.equal(await row('Subject').innerText(), 'No subject');

  const long = Array.from({ length: 120 }, (_, i) => `Zeile ${i}: Grüße 🙂`).join('\n');
  await show(page, 'm3', { to: 'alex@example.com', subject: 'Long', text: long });
  const folded = card.locator('.b-draft-text');
  await card.getByRole('button', { name: 'Show all' }).waitFor({ timeout: 5000 });
  const shut = await folded.evaluate((el) => ({ height: el.clientHeight, line: parseFloat(getComputedStyle(el).lineHeight) }));
  assert.ok(Math.abs(shut.height - 12 * shut.line) <= 1, `folded to 12 lines, is ${shut.height} px`);
  await shot(page, 'draft-card-long');
  await card.getByRole('button', { name: 'Show all' }).click();
  assert.ok(await folded.evaluate((el) => el.clientHeight === el.scrollHeight), 'the whole text');
  await card.getByRole('button', { name: 'Show less' }).click();
  assert.equal(await folded.evaluate((el) => el.clientHeight), shut.height);
  assert.deepEqual(await actions(), ['Open in mail secondary', 'Copy primary'], 'a cut link: Copy is the way that works');
  const cut = await link(page);
  assert.ok(cut.url.length <= 1800, `link of ${cut.url.length} characters`);
  assert.ok(cut.url.length > 1700, 'as much as fits');
  assert.ok(cut.body.endsWith('…'), 'the mail program shows that it is cut');
  assert.ok(long.replaceAll('\n', '\r\n').startsWith(cut.body.slice(0, -1)), 'the start of the text, no broken character');
  assert.match(await card.innerText(), /Too long for a mail link – use Copy\./);
  assert.equal(await copy(page), long, 'Copy has the whole text');

  // A phone: the card fits its width.
  const phone = await open({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  await show(phone, 'm4', { to: 'a.very.long.address.for.a.narrow.phone.screen@department.example.com', subject: 'Offer', text: TEXT });
  await shot(phone, 'draft-card-phone');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 360);

  assert.deepEqual(errors, [], 'no page errors');
});
