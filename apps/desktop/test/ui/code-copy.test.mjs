// Copy button on code blocks, in a real renderer with synthetic text: a code block that stays in Markdown (a file, task notes,
// quoted code) has the chat code block's button; a chat message's own fence keeps exactly one. The clipboard is a stand-in
// (nothing reaches this PC's clipboard). AUTARK_TEST_SHOTS=<folder> keeps a picture.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');

const FIRST = '  two leading spaces\n\tone tab\n\ntrailing spaces   \n</code></pre><img src=x onerror="window.pwned=1">';
const SECOND = 'echo "second & <last>"';
const NOTES = [
  '```sh', FIRST, '```',
  'Between the blocks, `inline code` and raw HTML: <button class="icon-button" onclick="window.pwned=1">Copy</button>',
  '<pre><code class="code-block">raw, stays text</code></pre>',
  '<script>window.pwned=1</script>',
  '', '~~~', SECOND, '~~~',
].join('\n');

test('code blocks: one copy button each, exact text, keyboard and touch, a failure says so', { timeout: 180_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { Markdown } from './src/ui/blocks/markdown.tsx';
      import { MessageBody } from './src/ui/blocks/MessageBody.tsx';
      import { toasts } from './src/ui/lib/toasts.ts';
      import { readable } from './src/ui/workspace/file-doc.ts';
      window.toasts = toasts;
      window.rowClicks = 0;
      window.showNotes = (text) => render(h('div', { onClick: () => window.rowClicks++ }, h(Markdown, { text })), document.getElementById('notes'));
      window.showFile = (text) => window.showNotes(readable(text));
      window.showMessage = (body) => render(h(MessageBody, { message: { id: 'm1', conversationId: 'c1', seq: 1, authorId: 'a1', authorKind: 'agent', state: 'final', kind: 'text', body } }), document.getElementById('chat'));
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());

  const open = async (options) => {
    const page = await (await browser.newContext(options)).newPage();
    // Only the fixture and the app's own icons (a button's icon is a CSS mask); no other traffic.
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body style="padding:16px;overflow:auto"><div id="notes"></div><div id="chat"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate(() => {
      window.copied = [];
      window.refuse = false;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => {
        if (window.refuse) throw new Error('Write permission denied.');
        window.copied.push(text);
      } } });
    });
    return { page, errors };
  };
  const copied = (page) => page.evaluate(() => window.copied);

  const { page, errors } = await open({ viewport: { width: 700, height: 600 } });
  await page.evaluate((text) => window.showNotes(text), NOTES);
  await page.waitForLoadState('networkidle');
  if (process.env.AUTARK_TEST_SHOTS) await page.screenshot({ path: path.join(process.env.AUTARK_TEST_SHOTS, 'code-copy-notes.png') });
  const buttons = page.locator('#notes button');
  assert.equal(await buttons.count(), 2, 'one button per code block; raw HTML in the text makes none');
  assert.equal(await page.locator('#notes img, #notes script, #notes [onclick]').count(), 0, 'raw HTML stays text');

  await buttons.nth(1).click();
  await buttons.nth(0).click();
  assert.deepEqual(await copied(page), [SECOND, FIRST], 'each button copies its own block: whitespace kept, no added line break');
  assert.equal(await page.evaluate(() => window.rowClicks), 0, 'the click does not reach the row around the text');

  await page.evaluate(() => { window.copied = []; document.body.tabIndex = -1; document.body.focus(); });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  assert.deepEqual(await copied(page), [FIRST, SECOND], 'Tab reaches both; Enter and Space copy');

  await page.evaluate(() => { window.refuse = true; window.toasts.value = []; });
  await buttons.nth(0).click();
  await page.waitForFunction(() => window.toasts.value.length === 1);
  assert.deepEqual(await page.evaluate(() => window.toasts.value.map(({ title, body, tone }) => ({ title, body, tone }))),
    [{ title: 'Could not copy', body: 'Write permission denied.', tone: 'error' }]);

  // The text changes (an edit, a streaming line): still one button per block, and it copies the new text.
  await page.evaluate(() => { window.refuse = false; window.copied = []; window.showNotes('```\nnew text\n```'); });
  await page.waitForFunction(() => document.querySelectorAll('#notes button').length === 1);
  await buttons.nth(0).click();
  assert.deepEqual(await copied(page), ['new text']);

  // Markdown files show front matter as an ordinary YAML code box with that same control.
  await page.evaluate(() => window.showFile('---\ntitle: Check\nstage: 1\n---\n# Result'));
  const yaml = page.locator('#notes .md > :first-child');
  assert.equal(await yaml.locator('pre > code').textContent(), 'title: Check\nstage: 1\n');
  const yamlCopy = yaml.getByRole('button', { name: 'Copy', exact: true });
  assert.equal(await yamlCopy.count(), 1);
  await page.evaluate(() => { window.copied = []; });
  await yamlCopy.click();
  assert.deepEqual(await copied(page), ['title: Check\nstage: 1']);

  // A chat message: its own fence is CodeBlock's (one button, no second one); quoted code stays in Markdown and gets one.
  await page.evaluate(() => window.showMessage('```js\nown fence\n```\n\n> ```\n> quoted\n> ```'));
  const chat = page.locator('#chat button');
  await chat.nth(1).waitFor();
  assert.equal(await chat.count(), 2);
  await page.evaluate(() => { window.copied = []; });
  await chat.nth(0).click();
  await chat.nth(1).click();
  assert.deepEqual(await copied(page), ['own fence', 'quoted']);
  assert.equal(await page.evaluate(() => window.pwned), undefined);

  // A phone: a tap copies, also a few pixels beside the small icon.
  const phone = await open({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  await phone.page.evaluate((text) => window.showNotes(text), NOTES);
  const target = phone.page.locator('#notes button').nth(1);
  await target.tap();
  const box = await target.boundingBox();
  await phone.page.touchscreen.tap(box.x - 6, box.y + box.height / 2);
  assert.deepEqual(await copied(phone.page), [SECOND, SECOND]);

  assert.deepEqual([...errors, ...phone.errors], [], 'no page errors');
});
