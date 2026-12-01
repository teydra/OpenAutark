// Card fields against a real browser (feedback BFBC9813): a local checkout page with a cross-origin payment iframe,
// fields found by autocomplete, by name and label only, with placeholders and with a quoted snapshot key. Checked one by
// one: the own browser's change list and full snapshot (runtime/browser/service.ts), its page text (browser.extract),
// the fields a screenshot paints over, and the side browser's snapshot (main/side-driver/read.ts takeLook over a real
// DevTools session). Ways that still show a value (page echo in extract, eval, console, network) are `todo` subtests,
// read through the tools' own functions (runtime/browser/inspect.ts) before the vault's redaction, which only knows
// stored values.
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without. Local server only.
// Owns: these assertions only. Never: a real page, real card data or the network – test values; a failing assertion
// names the case, never the value.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { BrowserService } from '../../src/runtime/browser/service.ts';
import { hiddenBoxes } from '../../src/runtime/browser/page.ts';
import { consoleOf, evaluate, networkOf } from '../../src/runtime/browser/inspect.ts';
import { pageScript } from '../../src/main/side-driver/page-script.ts';
import { takeLook } from '../../src/main/side-driver/read.ts';

const CARD = '4242 4242 4242 4242';
const EXPIRY = '12 / 34';
const CVC = '123';

let channel;
try { channel = detectChannel(); } catch { channel = undefined; }

const input = (label, extra) => `<p><input aria-label="${label}" ${extra}></p>`;
const checkout = (frameUrl) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Testkasse</title></head><body>
<h1>Testkasse</h1>
${input('E-Mail', 'type="email" autocomplete="email" data-fill="mail"')}
${input('Kartennummer', 'autocomplete="cc-number" placeholder="Nummer" data-fill="card"')}
${input('Ablaufdatum', 'autocomplete="cc-exp" placeholder="MM / JJ" data-fill="expiry"')}
${input('Sicherheitscode', 'autocomplete="cc-csc" placeholder="CVC" data-fill="cvc"')}
<p><label for="k2">Kartennummer</label> <input id="k2" name="Kartennummer" data-fill="card"></p>
${input('Feld A', 'autocomplete="cc-csc" placeholder="Zahl" data-fill="cvc"')}
${input('Karte: Sicherheitscode', 'placeholder="CVC" data-fill="cvc"')}
${input('Ort', 'name="city" data-fill="city"')}
<iframe title="Zahlung" src="${frameUrl}" width="600" height="220"></iframe>
<p>Summe ${CVC} EUR</p>
<p id="echo"></p>
<script>document.querySelector('[data-fill="card"]').addEventListener('input', (e) => { document.getElementById('echo').textContent = 'Karte ' + e.target.value; });</script>
</body></html>`;
const payment = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Zahlung</title></head><body>
${input('Kartennummer', 'name="cardnumber" autocomplete="cc-number" placeholder="Nummer" data-fill="card"')}
${input('Ablaufdatum', 'name="exp-date" autocomplete="cc-exp" placeholder="MM / JJ" data-fill="expiry"')}
${input('Sicherheitscode', 'name="cvc" autocomplete="cc-csc" placeholder="CVC" data-fill="cvc"')}
</body></html>`;
const FILL = { mail: 'hello@example.com', card: CARD, expiry: EXPIRY, cvc: CVC, city: 'Wien' };

/** No value of a card field in `text`; `echo`: the page's own repetition of the card number may stand there. */
function hidden(text, where, { echo = false } = {}) {
  const rest = echo ? text : text.replace(/^.*Karte 4242.*$/gm, '');
  assert.ok(!rest.includes('4242 4242'), `${where}: the card number shows`);
  assert.ok(!text.includes(EXPIRY), `${where}: the expiry shows`);
  // the CVC as a value: after a field line, on a text line, or alone on a line – "Summe 123 EUR" is page text
  assert.ok(!new RegExp(`(^\\s*|text:\\s*|\\]'?:\\s*)"?${CVC}"?\\s*$`, 'm').test(text), `${where}: the CVC shows`);
}

test('payment fields in a real browser: own browser snapshot, change list, text, screenshot mask and side browser', {
  timeout: 120_000,
  skip: channel ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  const server = http.createServer((request, response) => {
    const port = server.address().port;
    if (request.url.startsWith('/echo')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ cardnumber: new URL(request.url, 'http://local').searchParams.get('cardnumber') }));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(request.url === '/frame' ? payment : checkout(`http://localhost:${port}/frame`));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/checkout`;
  const data = await mkdtemp(path.join(tmpdir(), 'wf-payment-'));
  let context;
  const browser = new BrowserService({
    paths: { data, workspace: path.join(data, 'work') }, log: { debug() {}, info() {}, warn() {}, error() {} }, channel: () => channel, settleMs: 100,
    launcher: async (dir, options) => (context = await chromium.launchPersistentContext(dir, { ...options, headless: true, args: ['--no-first-run', '--no-default-browser-check'] })),
  });
  t.after(async () => {
    await browser.close().catch(() => undefined);
    server.closeAllConnections();
    server.close();
    await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });

  const opened = await browser.open('ag_pay', { url });
  const { page } = await browser.tabOf('ag_pay');
  await page.frameLocator('iframe').getByLabel('Sicherheitscode').waitFor();
  const before = await browser.snapshot('ag_pay');
  // Each field's ref from the snapshot, in the order of the page: its value goes in the way an agent fills it.
  const refs = [...before.snapshot.matchAll(/textbox "([^"]+)"[^\n]*?\[ref=([a-z0-9]+)\]/g)].map(([, name, ref]) => ({ name, ref }));
  const byName = { 'E-Mail': FILL.mail, Kartennummer: CARD, Ablaufdatum: EXPIRY, Sicherheitscode: CVC, 'Feld A': CVC, 'Karte: Sicherheitscode': CVC, Ort: FILL.city };
  assert.equal(refs.length, 11, `eleven fields, eight on the page and three in the iframe (${refs.length} found, ${opened.title})`);
  const filled = await browser.batch('ag_pay', { steps: refs.map(({ name, ref }) => ({ action: 'fill', target: { ref }, value: byName[name] })) });
  assert.equal(filled.done, refs.length, 'every field is filled');
  const full = await browser.snapshot('ag_pay');

  await t.test('own browser: the change list after filling', () => {
    hidden(filled.changes.text.replace(/^[+−] /gm, '- '), 'change list');
    hidden(filled.snapshot, 'snapshot of the step');
  });
  await t.test('own browser: the full snapshot; other fields and page text stay', () => {
    hidden(full.snapshot, 'full snapshot');
    for (const kept of [FILL.mail, FILL.city, `Summe ${CVC} EUR`, '/placeholder: MM / JJ']) assert.ok(full.snapshot.includes(kept), `still shown: ${kept}`);
    assert.match(full.snapshot, /'textbox "Karte: Sicherheitscode"/, 'the page really has a quoted key');
  });
  const read = await browser.extract('ag_pay', {});
  await t.test('own browser: page text (browser.extract) holds no field value', () => hidden(read.text, 'extract', { echo: false }));
  await t.test('own browser: a screenshot paints over every card field in both frames', async () => {
    const boxes = await hiddenBoxes(page);
    const counts = await Promise.all(boxes.map((box) => box.count()));
    assert.deepEqual(counts.sort(), [3, 6], 'six on the page, three in the iframe (not e-mail, not city)');
    assert.ok((await browser.screenshot('ag_pay')).data.byteLength > 1000);
  });
  await t.test('own browser: a card number the page repeats as text is masked in the snapshot', () => {
    assert.ok(full.snapshot.includes('Karte •'), 'the repeated number is masked');
  });
  await t.test('own browser: the repeated number in browser.extract', { todo: 'extract returns innerText as it is (only the vault masks values it knows)' }, () => hidden(read.text, 'extract with the echo', { echo: true }));
  await t.test('own browser: browser.eval reading a field', { todo: 'eval returns what the expression reads (only the vault masks values it knows)' }, async () => {
    hidden((await evaluate(browser, 'ag_pay', { expression: 'Array.from(document.querySelectorAll("input"), (field) => field.value).join("\\n")' })).text, 'eval');
  });
  // A page that logs a field value and sends it on: what browser.console and browser.network then read.
  await page.evaluate(`(async () => { const value = document.querySelector('[data-fill="card"]').value; console.log('Karte', value); await (await fetch('/echo?cardnumber=' + encodeURIComponent(value))).text(); })()`);
  await t.test('own browser: browser.console after the page logged a field value', { todo: 'console lines are the page\'s words (only the vault masks values it knows)' }, async () => {
    const out = (await consoleOf(browser, 'ag_pay', {})).lines.join('\n');
    assert.ok(!out.includes('4242 4242'), 'console: the card number shows');
  });
  await t.test('own browser: browser.network, a card number in an address and in a response body', { todo: 'only parameters named like a credential are cut from addresses; bodies come as they are' }, async () => {
    const list = (await networkOf(browser, 'ag_pay', { urlPattern: '/echo' })).lines;
    assert.equal(list.length, 1, 'the request is listed');
    const detail = (await networkOf(browser, 'ag_pay', { requestId: list[0].split(' ')[0] })).lines.join('\n');
    const showing = [['address', list[0]], ['body', detail.split('---')[1] ?? '']].filter(([, text]) => /4242(?:%20| |\+)4242/.test(text)).map(([where]) => where);
    assert.deepEqual(showing, [], 'network: the card number shows there');
  });

  await t.test('side browser: the snapshot of the same page (main document) holds no card value', async () => {
    const side = await context.newPage();
    await side.goto(url);
    await side.frameLocator('iframe').getByLabel('Sicherheitscode').waitFor();
    for (const [kind, value] of Object.entries(FILL)) {
      for (const root of [side, side.frameLocator('iframe')]) for (const field of await root.locator(`[data-fill="${kind}"]`).all()) await field.fill(value);
    }
    const session = await context.newCDPSession(side);
    await session.send('Runtime.evaluate', { expression: pageScript('__report') });
    const value = async (expression) => (await session.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    const tab = { cdp: { send: (method, params) => session.send(method, params), world: async () => undefined, inWorld: value }, contents: { getURL: () => side.url(), getTitle: () => 'Testkasse' }, doc: 1, refs: new Map() };
    const lines = (await takeLook(tab)).snap.lines.join('\n');
    hidden(lines, 'side snapshot');
    for (const kept of [FILL.mail, FILL.city]) assert.ok(lines.includes(kept), `still shown: ${kept}`);
    assert.equal((lines.match(/\[hidden\]/g) ?? []).length, 6, 'six card fields of the main document are hidden; the iframe\'s fields are not in this tree');
    await side.close();
  });
});
