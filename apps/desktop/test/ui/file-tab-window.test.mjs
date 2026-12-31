// Real Electron check of the file tab: the "+" page's Files starts at the data folder, a click opens a file in a tab of its
// own, Up goes up; a typed text gets the dot, Ctrl+S writes it; a change on disk is followed while nothing waits and is a
// notice with Reload under typed text; a 1 MB file stays usable; a binary says so; a text or an HTML page too large to edit opens for reading; a path that holds
// nothing shows the not-found page with Create; the path slot takes a typed path; a draft survives leaving the tab; Settings' file cell opens the tab (a right click keeps Open with system); Skills &
// memory opens a skill and a memory; an agent's SYSTEM.md opens; a Markdown file opens as a read page (front matter as a
// box) and Edit / Read switches in a fixed cell; an HTML file opens as its page, from a path and from a chat attachment, and Print on either makes its PDF in a Media tab; light and dark, 640×480. A temp profile, the demo engine.
// Owns: these user paths. Never: touches the person's profile.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { extractPdfText } from '../../src/runtime/files/pdf.ts';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { expectStable } from './lib/stable.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('the file tab: folder list, editor, changes on disk, settings and skills open it', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-file-tab-'));
  const out = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(out, { recursive: true });
  const elsewhere = await mkdtemp(path.join(os.tmpdir(), 'workforce-elsewhere-'));
  const app = await electron.launch({
    executablePath: path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    await rm(elsewhere, { recursive: true, force: true }).catch(() => {});
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const dataRoot = (await rpc.call('system.root')).path;

  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 400); win.setContentSize(w, h); }, [width, height]);
    await page.waitForTimeout(400);
  };
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, `${name}.png`) }); };
  const scheme = async (value) => { await page.emulateMedia({ colorScheme: value }); await page.waitForTimeout(300); };
  const strip = page.locator('.browser-strip');
  const bar = page.locator('.browser-bar');
  const field = page.locator('textarea.file-field');
  const status = page.locator('.pane-file .pane-foot-text');
  const dirty = () => page.locator('.file-dot.is-dirty').count();
  const readPage = page.locator('.pane-file .file-read');
  const mode = page.locator('.pane-file .file-mode');
  const shownTitle = () => page.locator('.browser-strip-tab.selected .browser-strip-title').textContent();
  const newTab = async () => { await strip.getByRole('button', { name: 'New tab', exact: true }).click(); await page.locator('.new-tab-row').first().waitFor(); };
  const row = (name) => page.locator('.new-tab .new-tab-row', { has: page.locator('.new-tab-label', { hasText: new RegExp(`^${name.replace(/[.\\]/g, '\\$&')}$`) }) });
  const openPath = async (target) => { // a folder's tab has the path field; an opened file has none: a new tab's Files has
    const slot = bar.getByRole('button', { name: 'Path', exact: true });
    if (!(await slot.count())) { await newTab(); await row('Files').click(); }
    await slot.click();
    await bar.getByRole('textbox', { name: 'Path', exact: true }).fill(target);
    await page.keyboard.press('Enter');
  };

  await size(1280, 800);
  await page.waitForSelector('.shell');
  const cell = page.locator('.frame-workspace-cell button');
  if ((await cell.getAttribute('aria-expanded')) !== 'true') await cell.click();
  await strip.waitFor();

  // ---- "+" › Files: the data folder as one list, a folder opens here, Up goes back, a file gets a tab of its own
  await newTab();
  await row('Files').click();
  await row('settings.json').waitFor();
  assert.equal(await bar.getByRole('button', { name: 'Path', exact: true }).textContent(), dataRoot);
  assert.equal(await shownTitle(), path.basename(dataRoot));
  await row('Up').waitFor();
  const names = await page.locator('.new-tab-label').allTextContents();
  assert.ok(names.indexOf('agents') < names.indexOf('settings.json'), 'folders first');
  await shot('01-folder-light');
  await row('agents').click();
  await page.waitForFunction(() => document.querySelector('.browser-strip-tab.selected .browser-strip-title')?.textContent === 'agents');
  assert.equal(await page.locator('.browser-strip-tab').filter({ hasText: path.basename(dataRoot) }).count(), 0, 'the folder tab went on in place');
  await row('Up').click();
  await row('settings.json').waitFor();
  const before = await page.locator('.browser-strip-tab').count();
  await row('settings.json').click();
  await field.waitFor();
  assert.equal(await page.locator('.browser-strip-tab').count(), before + 1);
  assert.equal(await shownTitle(), 'settings.json');
  assert.match(await field.inputValue(), /profile|theme/);
  await shot('02-settings-json-light');
  await scheme('dark'); await shot('03-settings-json-dark'); await scheme('light');

  // ---- 22.11.2026: a Markdown file opens as a read page; its front matter is a box, not a rule and a heading
  const report = path.join(elsewhere, 'report.md');
  await writeFile(report, [
    '---', 'title: Check', 'stage: 1', '---', '# Result for Thomas · Stage 1', '',
    '**Yes: MCP answers can flow straight into a local script.** The checked way uses the existing connection, no new API key.', '',
    '## Proof, not promise', '', '- PDF v5 with 16 pages checked; an independent review is there.',
    '- Live call with metadata and an empty test search worked. Format: `results[]`, `per_country`.', '- **40 tests passed, 0 failures.**', '',
    '| Step | Result |', '| --- | --- |', '| Transform | passed |', '| Local output | passed |', '',
    '> Regional views are derived instead of kept twice.', '', '```json', '{ "results": [] }', '```', '',
  ].join('\n'));
  await openPath(report);
  await readPage.waitFor();
  assert.equal(await readPage.locator('h1').textContent(), 'Result for Thomas · Stage 1');
  const frontMatter = readPage.locator('.file-doc > :first-child');
  assert.equal(await frontMatter.locator('pre > code').textContent(), 'title: Check\nstage: 1\n', 'front matter remains one YAML code box');
  assert.equal(await frontMatter.getByRole('button', { name: 'Copy', exact: true }).count(), 1, 'front matter has the shared copy control');
  assert.equal(await readPage.locator('table tr').count(), 3);
  assert.equal(await mode.getByRole('button').textContent(), 'Edit');
  await shot('04a-markdown-read-light');
  await scheme('dark'); await shot('04b-markdown-read-dark'); await scheme('light');
  await expectStable(page, ['.pane-file .file-dot', '.pane-file .file-mode', '.pane-file .pane-foot-action'], async () => {
    await mode.getByRole('button', { name: 'Edit' }).click();
    await field.waitFor();
  });
  assert.match(await field.inputValue(), /^---\ntitle: Check/);
  await mode.getByRole('button', { name: 'Read' }).click();
  await readPage.waitFor();

  // ---- 08.12.2026: an HTML file opens as the page it is (no script runs in it), from a path and from a chat's attachment
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>body{font:16px sans-serif;margin:32px}</style></head>'
    + '<body><h1 id="t">Sehr geehrte Frau Grün</h1><p>Ein Brief zum Drucken.</p><script>document.getElementById("t").textContent="SCRIPT RAN"</script>'
    // 10.12.2026 (22.4.6): every kind of reference to a host a page can hold – printing it asks for none
    + '<link rel="dns-prefetch" href="//page-probe.invalid"><link rel="preconnect" href="http://page-probe.invalid"><meta http-equiv="refresh" content="0;url=http://page-probe.invalid/">'
    + '<style>@import url(http://page-probe.invalid/s.css);</style><svg width="10" height="10"><use href="http://page-probe.invalid/i.svg#a"/></svg>'
    + '<video poster="http://page-probe.invalid/v.png"></video><object data="http://page-probe.invalid/o.pdf"></object>'
    + '<link rel="modulepreload" href="http://page-probe.invalid/m.js"><link rel="prefetch" href="http://page-probe.invalid/f"><link rel="preload" as="image" href="http://page-probe.invalid/l.png">'
    // a page that asks for look-ups itself, before its link: the header's off holds
    + '<meta http-equiv="x-dns-prefetch-control" content="on">'
    + '<p><a href="http://page-probe.invalid/beleg">Beleg</a></p><img src="http://page-probe.invalid/a.png"><img srcset="//page-probe.invalid/b.png 2x">'
    + '<div style="background:url(http://page-probe.invalid/c.png)">.</div><form action="http://page-probe.invalid/"></form>'
    + '<iframe srcdoc="&lt;link rel=dns-prefetch href=//page-probe.invalid>"></iframe>'
    + '<IFRAME title="a > b" srcdoc="</iframe>">FALLBACK words<a href="http://page-probe.invalid/in">in</a></IFRAME ></body></html>';
  // the PDF the open Media tab shows: a real PDF with the letter's words, not the script's
  const assertLetterPdf = async () => {
    const id = /([0-9a-f]{64})/.exec(await page.locator('iframe.pane-media-pdf').getAttribute('src'))?.[1];
    assert.ok(id, 'the viewer frame names the stored PDF');
    assert.ok((await page.locator('iframe.pane-media-pdf').boundingBox()).height > 250, 'tall enough for the viewer to show its toolbar with Print');
    const ref = await rpc.call('files.get', { id });
    assert.equal(ref.name, 'letter.pdf');
    assert.equal(ref.mime, 'application/pdf');
    const bytes = Buffer.from((await rpc.call('files.read', { id })).dataBase64, 'base64');
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    const words = await extractPdfText(new Uint8Array(bytes));
    assert.match(words, /Sehr geehrte Frau Grün/);
    assert.doesNotMatch(words, /SCRIPT RAN/);
    assert.doesNotMatch(words, /FALLBACK/, 'an iframe goes whole, with the text between its tags');
  };
  const letter = path.join(elsewhere, 'letter.html');
  await writeFile(letter, html);
  // the engine's own log of what it was asked to look up, from before the page is shown until its PDF stands
  const netLog = path.join(elsewhere, 'net-log.json');
  const printSession = (run, arg) => app.evaluate(({ session }, [code, value]) => new Function('session', 'value', code)(session.fromPartition('wf-print', { cache: false }), value), [run, arg]);
  await printSession('return session.netLog.startLogging(value);', netLog);
  await openPath(letter);
  await readPage.locator('iframe.pane-html').waitFor();
  assert.equal(await readPage.locator('iframe.pane-html').getAttribute('sandbox'), '');
  assert.match(await readPage.locator('iframe.pane-html').getAttribute('srcdoc'), /^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'/);
  assert.equal(await page.frameLocator('.pane-file iframe.pane-html').locator('h1').textContent(), 'Sehr geehrte Frau Grün');
  assert.doesNotMatch(await page.frameLocator('.pane-file iframe.pane-html').locator('body').textContent(), /FALLBACK/);
  await shot('04c-html-read-light');
  await scheme('dark'); await shot('04d-html-read-dark'); await scheme('light');
  // ---- 09.12.2026 (22.4.6): Print on the page's line makes its PDF and shows it in a Media tab, where the viewer prints
  const printButton = page.locator('.pane-file .pane-foot').getByRole('button', { name: 'Print', exact: true });
  await printButton.waitFor();
  await shot('04c2-html-print-button-light');
  await printButton.click();
  await page.waitForFunction(() => document.querySelector('.browser-strip-tab.selected .browser-strip-title')?.textContent === 'letter.pdf', null, { timeout: 30_000 });
  await page.locator('iframe.pane-media-pdf').waitFor();
  await assertLetterPdf();
  await shot('04c3-html-printed-pdf');
  await printSession("return session.resolveHost('control-probe.invalid').catch(() => undefined);");
  await printSession('return session.netLog.stopLogging();');
  const asked = await readFile(netLog, 'utf8');
  assert.match(asked, /control-probe\.invalid/, 'the log does show a look-up');
  assert.doesNotMatch(asked, /page-probe/, 'printing the page looked up no host it names');
  await page.locator('.browser-strip-tab', { hasText: 'letter.html' }).click();
  await readPage.locator('iframe.pane-html').waitFor();
  await mode.getByRole('button', { name: 'Edit' }).click();
  await field.waitFor();
  assert.match(await field.inputValue(), /^<!doctype html>/, 'Edit shows the code to whoever wants it');
  await mode.getByRole('button', { name: 'Read' }).click();

  // ---- 09.12.2026: nothing in the page can replace the preview's document (the sandbox alone lets a link do it)
  const linked = path.join(elsewhere, 'links.html');
  await writeFile(linked, '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=about:blank"><base href="about:blank">'
    + '<link rel="dns-prefetch" href="//example.invalid"><link rel="preload" href="x.css" as="style"><style>body{margin:32px}</style></head>'
    + '<body><h1 id="t">Mit Links</h1><p style="color:rgb(255, 0, 0)"><a id="go" href="about:blank">weiter</a></p>'
    + '<form id="f" action="about:blank"><button id="send" type="submit" formaction="about:blank">Senden</button></form></body></html>');
  await openPath(linked);
  const preview = page.frameLocator('.pane-file iframe.pane-html');
  await preview.locator('h1').waitFor();
  assert.equal(await preview.locator('base, link, meta[http-equiv="refresh"]').count(), 0, 'no base, resource hint or refresh in the frame');
  assert.equal(await preview.locator('[href], [action], [formaction]').count(), 0, 'a link keeps its text, not its target');
  assert.equal(await preview.locator('#go').textContent(), 'weiter');
  assert.equal(await preview.locator('body').evaluate((el) => getComputedStyle(el).marginLeft), '32px', 'the page\'s <style> stays');
  assert.equal(await preview.locator('p').evaluate((el) => getComputedStyle(el).color), 'rgb(255, 0, 0)', 'its style attributes stay');
  await preview.locator('#go').click();
  await preview.locator('#send').click();
  await page.waitForTimeout(800);
  assert.equal(await preview.locator('h1').textContent(), 'Mit Links', 'a click and a submit leave the preview\'s document in place');
  assert.equal(await preview.locator('meta[http-equiv="Content-Security-Policy"]').count(), 1, 'and its policy with it');

  // ---- typing, the dot in its cell, Ctrl+S; nothing shifts
  const note = path.join(elsewhere, 'note.md');
  await writeFile(note, 'first line\r\nsecond line\r\n');
  await openPath(note);
  await page.waitForFunction(() => document.querySelector('.browser-strip-tab.selected .browser-strip-title')?.textContent === 'note.md');
  await readPage.waitFor();
  assert.match(await readPage.textContent(), /first line/);
  await mode.getByRole('button', { name: 'Edit' }).click(); // the tab keeps this choice while the app runs
  await field.waitFor();
  assert.equal(await field.inputValue(), 'first line\nsecond line\n');
  assert.equal(await dirty(), 0);
  const stableDuring = (action) => expectStable(page, ['.pane-file .file-dot', '.pane-file .pane-foot-action', '.pane-file .pane-foot-text', 'textarea.file-field'], action);
  await stableDuring(async () => {
    await field.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('third line\n');
  });
  assert.equal(await dirty(), 1);
  assert.equal(await status.textContent(), 'Ctrl+S saves');
  await shot('04-dirty-light');
  await stableDuring(async () => {
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.file-dot.is-dirty'));
  });
  assert.equal(await readFile(note, 'utf8'), 'first line\r\nsecond line\r\nthird line\r\n', 'the line ends stay');

  // ---- a change on disk: followed while nothing waits, a notice with Reload under typed text
  await writeFile(note, 'from an agent\n');
  await page.waitForFunction(() => document.querySelector('textarea.file-field')?.value === 'from an agent\n', undefined, { timeout: 8_000 });
  assert.match(await status.textContent(), /Changed on disk, reloaded/);
  await field.click();
  await page.keyboard.type('mine ');
  const reload = page.locator('.pane-file .pane-foot-action').getByRole('button', { name: 'Reload' });
  await stableDuring(async () => {
    await writeFile(note, 'from the agent again\n');
    await reload.waitFor({ timeout: 8_000 });
  });
  assert.match(await status.textContent(), /Changed on disk/);
  assert.match(await field.inputValue(), /mine/);
  await shot('05-changed-light');
  await scheme('dark'); await shot('06-changed-dark'); await scheme('light');
  await stableDuring(async () => {
    await reload.click();
    await page.waitForFunction(() => document.querySelector('textarea.file-field')?.value === 'from the agent again\n');
  });
  assert.equal(await reload.count(), 0);

  // ---- a draft stays when the tab is left and when it is closed
  await field.click();
  await page.keyboard.type('draft ');
  await page.locator('.browser-strip-tab').first().click();
  await field.waitFor({ state: 'detached' });
  await page.locator('.browser-strip-tab', { hasText: 'note.md' }).click();
  await page.waitForFunction(() => /draft/.test(document.querySelector('textarea.file-field')?.value ?? ''));
  assert.equal(await dirty(), 1);
  await page.locator('.browser-strip-tab', { hasText: 'note.md' }).getByRole('button', { name: 'Close note.md' }).click();
  await field.waitFor({ state: 'detached' });
  await newTab();
  await row('Files').click();
  await openPath(note);
  await page.waitForFunction(() => /draft/.test(document.querySelector('textarea.file-field')?.value ?? ''));
  assert.equal(await dirty(), 1, 'the draft came back with the path');

  // ---- 1 MB: loads, and a keystroke stays quick
  const big = path.join(elsewhere, 'big.txt');
  const line = `${'x'.repeat(99)}\n`;
  await writeFile(big, line.repeat(10_500));
  await openPath(big);
  await page.waitForFunction(() => (document.querySelector('textarea.file-field')?.value.length ?? 0) > 1_000_000, undefined, { timeout: 15_000 });
  await field.click();
  await page.keyboard.press('Control+Home');
  const keystroke = await page.evaluate(async () => {
    const area = document.querySelector('textarea.file-field');
    area.focus();
    const started = performance.now();
    for (let index = 0; index < 20; index += 1) {
      document.execCommand('insertText', false, 'y'); // the path of a real key press (setRangeText would rebuild the whole field)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return (performance.now() - started) / 20;
  });
  t.diagnostic(`1 MB file: ${keystroke.toFixed(1)} ms per keystroke and frame`);
  assert.ok(keystroke < 500, `a keystroke in a 1 MB file stays usable (${keystroke.toFixed(1)} ms)`); // generous: this runs on PCs short of memory
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('.file-dot.is-dirty'), undefined, { timeout: 15_000 });
  assert.equal((await readFile(big, 'utf8')).length, line.length * 10_500 + 20);
  await shot('07-one-megabyte-light');

  // ---- a binary says so and offers the system's own app
  const binary = path.join(elsewhere, 'picture.bin');
  await writeFile(binary, Buffer.from([0x89, 0x50, 0, 1, 2, 3]));
  await openPath(binary);
  const noEditor = page.locator('.pane-view .workspace-start');
  await noEditor.filter({ hasText: 'not text' }).waitFor();
  await noEditor.getByRole('button', { name: 'Open with system' }).waitFor();
  await shot('08-binary-light');

  // ---- a text too large to edit opens for reading; a log that grows meanwhile says so, and Reload goes on at its end
  const large = path.join(elsewhere, 'large.log');
  const logLine = (nr) => `${String(nr).padStart(7, '0')} ${'a'.repeat(55)}\n`;
  await writeFile(large, Array.from({ length: 50_000 }, (_, nr) => logLine(nr)).join(''));
  await openPath(large);
  const long = page.locator('.pane-file .long-text');
  const block = long.locator('.long-text-block');
  const foot = (words) => long.locator('.pane-foot-text', { hasText: words });
  await block.filter({ hasText: '0000000 a' }).waitFor();
  await foot('Read only').waitFor();
  assert.equal(await field.count(), 0, 'for reading, not for writing');
  await shot('08b-large-light');
  await long.getByRole('button', { name: 'End', exact: true }).click();
  await block.filter({ hasText: '0049999 a' }).waitFor();
  await appendFile(large, logLine(50_000));
  await foot('Changed on disk').waitFor();
  assert.equal(await block.filter({ hasText: '0050000 a' }).count(), 0, 'it stays as it was opened');
  await shot('08c-large-changed-light');
  await long.getByRole('button', { name: 'Reload', exact: true }).click();
  await block.filter({ hasText: '0050000 a' }).waitFor();
  await foot('Read only').waitFor();

  // ---- an HTML file too large to edit stands as its page, for reading; changed on disk it says so, and Reload draws it anew
  const largePage = path.join(elsewhere, 'large.html');
  await writeFile(largePage, `<!doctype html><meta charset="utf-8"><style>body{font:16px sans-serif;margin:32px}</style><h1>Viele Zeilen</h1>${`<p>${'Grüße aus Wien. '.repeat(7)}</p>\n`.repeat(25_000)}<p id="end">Ende</p>`);
  await openPath(largePage);
  const inLarge = page.frameLocator('.pane-file .long-text iframe.pane-html');
  await inLarge.locator('#end').waitFor({ state: 'attached' });
  assert.equal(await inLarge.locator('h1').textContent(), 'Viele Zeilen');
  assert.match(await long.locator('.pane-foot-text').textContent(), /^[\d.]+ MB · Read only$/);
  assert.equal(await field.count() + await block.count(), 0, 'the page, not its code');
  await shot('08d-large-page-light');
  await appendFile(largePage, '<p id="more">Mehr</p>');
  await foot('Changed on disk').waitFor();
  assert.equal(await inLarge.locator('#more').count(), 0, 'it stays as it was opened');
  await long.getByRole('button', { name: 'Reload', exact: true }).click();
  await inLarge.locator('#more').waitFor({ state: 'attached' });
  await foot('Read only').waitFor();

  // ---- a page that starts with more data than a frame draws: it says so at once, over its line, and the text is one press away
  const heavy = path.join(elsewhere, 'heavy.html');
  await writeFile(heavy, `<!doctype html><title>Schwer</title><style>\n${'p { color: #123456 }\n'.repeat(1_650_000)}</style><p>Erste Worte</p>`);
  await openPath(heavy);
  await long.locator('.b-media-note', { hasText: 'starts with so much data' }).waitFor({ timeout: 60_000 });
  assert.equal(await page.locator('.pane-file iframe.pane-html').count(), 0, 'no empty page');
  assert.match(await long.locator('.pane-foot-text').textContent(), /^3\d(\.\d)? MB · Read only$/);
  const under = await page.evaluate(() => { const [box, line] = ['.pane-file .long-text', '.pane-file .long-text > .pane-foot'].map((el) => document.querySelector(el).getBoundingClientRect()); return box.bottom - line.bottom; });
  assert.ok(Math.abs(under) <= 1, `its line stands at the bottom (${under} px over it)`);
  await shot('08e-heavy-page-light');
  await long.getByRole('button', { name: 'Show as text', exact: true }).click();
  await block.filter({ hasText: 'Schwer' }).waitFor();
  assert.equal(await long.getByRole('button', { name: 'Show as page', exact: true }).count(), 0, 'there is no page to go back to');
  await long.getByRole('button', { name: 'End', exact: true }).click();
  await block.filter({ hasText: 'Erste Worte' }).waitFor();

  // ---- a page that draws itself with a script (a chart saved as a page) is there whole, and nothing to see is found in it: it
  // says why, and the page itself is one press away all the same, because a box with a colour alone is something to see
  const drawing = path.join(elsewhere, 'chart.html');
  await writeFile(drawing, `<!doctype html><title>Umsatz</title><body><noscript>Turn on JavaScript</noscript><div><script>draw("<p>Wien</p>");${'if (a < b) move(a);\n'.repeat(150_000)}</script><div id="chart" style="height:9em;background:rgb(34, 136, 102)"></div></div></body>`);
  await openPath(drawing);
  const why = long.locator('.b-media-note', { hasText: "seems to need its scripts to show anything, and scripts don't run here" });
  await why.waitFor({ timeout: 60_000 });
  assert.equal(await page.locator('.pane-file iframe.pane-html').count(), 0, 'no white page');
  assert.deepEqual(await why.getByRole('button').allTextContents(), ['Open with system', 'Show as page', 'Show as text']);
  await shot('08f-chart-page-light');
  await why.getByRole('button', { name: 'Show as text', exact: true }).click();
  await block.filter({ hasText: 'Umsatz' }).waitFor();
  await long.getByRole('button', { name: 'Show as page', exact: true }).click();
  const chart = page.frameLocator('.pane-file .long-text iframe.pane-html').locator('#chart');
  await chart.waitFor();
  assert.equal(await chart.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(34, 136, 102)', 'what it shows without its script');
  assert.equal(await why.count(), 0);
  assert.match(await long.locator('.pane-foot-text').textContent(), /^[\d.]+ MB · Scripts don't run here · Read only$/);
  await shot('08g-chart-anyway-light');
  await long.locator('.pane-foot').getByRole('button', { name: 'Show as text', exact: true }).click();
  await block.filter({ hasText: 'Umsatz' }).waitFor();

  // ---- on a phone's width the words and every button under a large file have their room, and scrolling moves none of it
  const longPage = path.join(elsewhere, 'long.html');
  await writeFile(longPage, `<!doctype html><meta charset="utf-8"><script>let a = 1;</script>${'<p>Eine Zeile</p>\n'.repeat(260_000)}`);
  const narrow = async (target, ready) => {
    await size(1280, 800);
    await openPath(target);
    await ready();
    await size(390, 844);
    if (!await page.locator('.phone-pane').isVisible()) await page.locator('.mobile-top').getByRole('button', { name: 'Browser', exact: true }).click();
    await ready();
  };
  /** Where the line's parts stand, with the button a phone has there too. */
  const lineHolds = async (what) => {
    const line = await page.evaluate(() => {
      const foot = document.querySelector('.phone-pane .long-text > .pane-foot');
      const save = foot.querySelector('.long-text-buttons').appendChild(Object.assign(document.createElement('button'), { className: 'button secondary', textContent: 'Save to phone' }));
      const words = foot.querySelector('.pane-foot-text');
      const box = foot.getBoundingClientRect();
      const buttons = [...foot.querySelectorAll('button')].map((el) => el.getBoundingClientRect());
      const seen = { text: words.textContent, wide: innerWidth, cut: words.scrollWidth - words.clientWidth, buttons: buttons.length, left: Math.min(...buttons.map((el) => el.left)), right: Math.max(...buttons.map((el) => el.right)),
        above: Math.min(...buttons.map((el) => el.top)) - box.top, below: box.bottom - Math.max(...buttons.map((el) => el.bottom)), under: innerHeight - box.bottom, height: box.height };
      save.remove();
      return seen;
    });
    t.diagnostic(`${what}: ${JSON.stringify(line)}`);
    assert.ok(line.cut <= 0 && line.left >= 0 && line.right <= line.wide && line.above >= 0 && line.below >= 0 && line.under >= 0, `${what}: all of the line is there (${JSON.stringify(line)})`);
    return line.height;
  };
  await narrow(longPage, () => foot('The first').waitFor({ timeout: 60_000 }));
  await lineHolds('a page with a script, of which the start stands');
  await shot('08h-phone-long-page-light');
  await size(360, 800);
  assert.match(await long.locator('.pane-foot-text').textContent(), /^The first [\d.]+ MB of [\d.]+ MB · Scripts don't run here · Read only$/);
  await lineHolds('the same on a narrow phone');
  await shot('08h-phone-360-long-page-light');
  await narrow(drawing, () => why.waitFor({ timeout: 60_000 }));
  await shot('08i-phone-chart-light');
  await why.getByRole('button', { name: 'Show as page', exact: true }).click();
  await foot("Scripts don't run here").waitFor();
  await lineHolds('a page with a script');
  await shot('08j-phone-chart-anyway-light');
  await narrow(large, () => foot('Read only').waitFor());
  const atStart = await lineHolds('a text at its start');
  await long.getByRole('button', { name: 'End', exact: true }).click();
  await block.filter({ hasText: '0050000 a' }).waitFor();
  assert.equal(await lineHolds('a text at its end'), atStart, 'the line stays as high as it was');
  await appendFile(large, logLine(50_001));
  await foot('Changed on disk').waitFor();
  await lineHolds('a text that changed');
  await shot('08k-phone-text-light');
  await size(1280, 800);

  // ---- a path that holds nothing is the not-found page (similar paths, the nearest folder last, Create); Create makes a new file; a typed folder opens as a folder
  const fresh = path.join(elsewhere, 'sub', 'new.md');
  await openPath(fresh);
  await page.locator('.pane-view .empty-state', { hasText: 'new.md was not found.' }).waitFor();
  await row(path.basename(elsewhere)).waitFor();
  await expectStable(page, ['.pane-view .new-tab'], () => page.waitForTimeout(2500)); // the look goes on, nothing moves
  await shot('09a-not-found-light');
  await row('Create new.md').click();
  await field.waitFor(); // Create is for writing: a new Markdown file opens in Edit, not as an empty read page
  assert.equal(await mode.getByRole('button').textContent(), 'Read', 'Read is one click away');
  await page.waitForFunction(() => /New file/.test(document.querySelector('.pane-file .pane-foot-text')?.textContent ?? ''));
  await field.click();
  await page.keyboard.type('created');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('.file-dot.is-dirty'));
  assert.equal(await readFile(fresh, 'utf8'), 'created');
  assert.equal(await page.locator('.pane-file .pane-foot').getByRole('button', { name: 'Show a copy here' }).count(), 0, 'this PC\'s own file: no Show a copy here');
  await openPath(path.join(elsewhere, 'subb')); // a mistyped folder: the real one first, a click opens it in place
  await row('sub').click();
  await row('new.md').waitFor();
  await page.getByRole('button', { name: 'Browser menu' }).click();
  assert.equal(await page.locator('.popover').getByRole('menuitem', { name: /^Open on/ }).count(), 0, 'no other PC: no Open on row (21.11.2026: one row for every tab kind)');
  await page.keyboard.press('Escape');
  await openPath(elsewhere);
  await row('note.md').waitFor();
  await row('sub').waitFor();
  await openPath(elsewhere + path.sep); // the same folder written another way: the tab stays
  await page.waitForTimeout(300);
  await row('note.md').waitFor();
  assert.equal(await shownTitle(), path.basename(elsewhere));
  await shot('09-elsewhere-folder-light');
  const menu = page.locator('.popover');
  await row('note.md').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Open with system' }).waitFor();
  await menu.getByRole('menuitem', { name: 'Show in folder' }).waitFor();
  await shot('10-row-menu-light');
  await page.keyboard.press('Escape');

  // ---- Settings: the page's file cell opens the tab, a right click keeps the system's own app
  await page.evaluate(() => { location.hash = '#/settings/general'; });
  const fileCell = page.locator('[data-cell="open-file"] button');
  await fileCell.waitFor();
  await fileCell.click();
  await field.waitFor();
  assert.equal(await shownTitle(), 'settings.json');
  await page.locator('[data-cell="open-file"]').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Open with system' }).waitFor();
  await page.keyboard.press('Escape');
  await shot('11-settings-cell-light');
  await page.evaluate(() => { location.hash = '#/settings/secrets'; });
  await page.waitForFunction(() => document.querySelector('[data-cell="open-file"] button')?.getAttribute('aria-label')?.includes('secrets'));
  await fileCell.click();
  await row('Up').waitFor(); // the secrets folder, or the nearest one that exists on a new profile
  assert.notEqual(await shownTitle(), 'settings.json');

  // ---- Settings › Skills & memory: a skill with its route, the memory tree, both open the tab
  const memories = path.join(dataRoot, 'memory', 'company');
  await mkdir(memories, { recursive: true });
  await writeFile(path.join(memories, 'supplier.md'), '---\ntitle: Supplier\n---\nCalls back on Fridays.\n');
  await page.evaluate(() => { location.hash = '#/settings/skills'; });
  const skill = page.locator('.file-open-row', { hasText: 'Built-in' }).first(); // the app's own: the profile's real home also lists ~/.claude/skills
  await skill.waitFor();
  const skills = await page.locator('.file-open-row .set-row-hint').allTextContents();
  assert.ok(skills.some((hint) => hint.startsWith('Built-in')), 'the built-in route is named');
  await shot('12-skills-memory-light');
  await scheme('dark'); await shot('13-skills-memory-dark'); await scheme('light');
  await skill.click();
  await page.waitForFunction(() => document.querySelector('.browser-strip-tab.selected .browser-strip-title')?.textContent === 'SKILL.md');
  await readPage.waitFor();
  assert.equal(await readPage.locator('.file-doc > :first-child').evaluate((node) => (node.matches('pre') ? node : node.querySelector(':scope > pre'))?.tagName), 'PRE', 'the skill\'s front matter is a box (the copy button may wrap it)');
  // the overview: the small Company group stands open, its row shows the entry's title
  await page.locator('#settings-memory .memory-group-head', { hasText: 'Company' }).waitFor();
  await page.locator('#settings-memory .memory-entry', { hasText: 'Supplier' }).click();
  await page.waitForFunction(() => document.querySelector('.browser-strip-tab.selected .browser-strip-title')?.textContent === 'supplier.md');
  await page.waitForFunction(() => /Fridays/.test(document.querySelector('.pane-file .file-read')?.textContent ?? ''));
  await shot('14-memory-open-light');

  // The shared profile no longer links internal prompt and agent folder files.
  const agents = await rpc.call('agents.list');
  await page.evaluate((id) => { location.hash = `#/team/${id}`; }, agents[0].id);
  await page.locator('.agent-view .profile').waitFor();
  assert.equal(await page.locator('.agent-view .agent-row', { hasText: /SYSTEM\.md|context\.md/ }).count(), 0);

  // The chat's area at phone width (its Files row above the composer) is a narrow-layout check of the mobile shell,
  // which B-084 is rebuilding; it belongs with that shell's own window test. The Files feature itself (the not-found
  // page, Create, Show, Save to this PC, Open on) is covered above at desktop width.
  assert.deepEqual(errors, [], 'no renderer errors');
  t.diagnostic(`screenshots: ${out}`);

  // ---- 08.12.2026: the same HTML file as a chat attachment opens in the pane as its page (last: it leaves the workspace route)
  const stored = await rpc.call('files.upload', { name: 'letter.html', mime: 'text/html', dataBase64: Buffer.from(html).toString('base64') });
  const chat = await rpc.call('chats.direct', { memberId: agents[0].id });
  await rpc.call('messages.send', { conversationId: chat.id, body: 'Your letter', attachments: [{ fileId: stored.id, name: 'letter.html', mime: 'text/html', size: html.length }] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.attachments .file-chip-open[title="letter.html"]').first().click();
  await page.locator('.pane-media.kind-html iframe.pane-html').waitFor();
  assert.equal(await page.frameLocator('.pane-media.kind-html iframe.pane-html').locator('h1').textContent(), 'Sehr geehrte Frau Grün');
  await shot('04e-html-from-chat');
  // ---- 09.12.2026 (22.4.6): the attachment's page has Print too – the chat letter case: its PDF opens in a Media tab, where the viewer prints
  const chatPrint = page.locator('.pane-media.kind-html .pane-foot').getByRole('button', { name: 'Print', exact: true });
  await chatPrint.waitFor();
  assert.match(await chatPrint.getAttribute('title'), /Click Print there to print it/);
  await shot('04f-html-from-chat-print-button');
  await chatPrint.click();
  await page.waitForSelector('.pane-media.kind-pdf-frame iframe.pane-media-pdf');
  await assertLetterPdf();
  await shot('04g-html-from-chat-printed-pdf');
});
