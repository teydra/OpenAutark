// A mail text to copy must be readable whole (10.12.2026): in a real renderer, with synthetic text, a fence without a
// language or with a prose one wraps inside its box, in a chat message and in Markdown (task notes, a file, quoted text);
// a code fence keeps its lines and scrolls. At a message's width and at a phone's. AUTARK_TEST_SHOTS=<folder> keeps pictures.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

const MAIL = 'Hallo Herr Müller,\n\nbitte liefern Sie morgen, Freitag 11.12., KEIN Mehl, der Lagerraum ist noch voll.\nKurze Bestätigung wäre super.\n\nDanke und liebe Grüße\nHerbert';
const CODE = 'const delivery = orders.filter((order) => order.day === tomorrow && order.item !== "flour");';
const LINK = `https://muehle.example.com/bestellung/${'a1b2c3d4'.repeat(12)}`;
const fence = (lang, text) => `\`\`\`${lang}\n${text}\n\`\`\``;
const BODY = [fence('', MAIL), fence('ts', CODE), fence('text', LINK)].join('\n\n');

test('prose fences wrap, code fences scroll', { timeout: 180_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { Markdown } from './src/ui/blocks/markdown.tsx';
      import { MessageBody } from './src/ui/blocks/MessageBody.tsx';
      window.showNotes = (text) => render(h(Markdown, { text }), document.getElementById('notes'));
      window.showMessage = (body) => render(h(MessageBody, { message: { id: 'm1', conversationId: 'c1', seq: 1, authorId: 'a1', authorKind: 'agent', state: 'final', kind: 'text', body } }), document.getElementById('chat'));
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());

  for (const [name, width] of [['desktop', 400], ['phone', 360]]) {
    const page = await (await browser.newContext({ viewport: { width, height: 700 } })).newPage();
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body style="padding:12px;overflow:auto"><div id="chat"></div><hr><div id="notes"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    const read = (host) => page.evaluate((id) => [...document.querySelectorAll(`#${id} pre`)].map((pre) => ({
      text: pre.textContent.replace(/\n$/, ''), cut: pre.scrollWidth > pre.clientWidth, space: getComputedStyle(pre).whiteSpace,
    })), host);

    await page.evaluate((body) => { window.showMessage(body); }, BODY);
    await page.locator('#chat pre').nth(2).waitFor();
    await page.waitForLoadState('networkidle');
    if (process.env.AUTARK_TEST_SHOTS) await page.screenshot({ path: path.join(process.env.AUTARK_TEST_SHOTS, `message-${name}.png`) });
    const message = await read('chat');
    await page.evaluate((body) => { window.showMessage(''); window.showNotes(body); }, BODY);
    await page.locator('#notes pre').nth(2).waitFor();
    for (const [where, boxes] of [['message', message], ['markdown', await read('notes')]]) {
      assert.deepEqual(boxes.map((box) => box.text), [MAIL, CODE, LINK], `${where}, ${name}: the text is unchanged`);
      assert.deepEqual(boxes.map((box) => [box.space, box.cut]), [['pre-wrap', false], ['pre', true], ['pre-wrap', false]], `${where}, ${name}: mail and long link whole, code on its line`);
    }
    assert.deepEqual(errors, [], 'no page errors');
  }
});
