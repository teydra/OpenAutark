// One-time codes split over one-digit fields, against a real browser (23.12.2026: on a sign-in page only the first digit
// was masked, and that digit then hid every like digit on the page). Local pages with six fields that jump on by
// themselves: only the first one named, none named and typed from a `secret://` handle, two codes on a page, one see-through
// field over six drawn boxes, a frame, and a puzzle's grid that has to stay readable. Read back through the own browser
// (change list, snapshot, text, title, address, console, network, screenshot) and the side tabs' own reading.
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without. Local server only.
// Owns: these assertions only. Never: a real page, a real code or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { BrowserService } from '../../src/runtime/browser/service.ts';
import { hiddenBoxes } from '../../src/runtime/browser/page-secrets.ts';
import { consoleOf, evaluate, networkOf } from '../../src/runtime/browser/inspect.ts';
import { pageScript } from '../../src/main/side-driver/page-script.ts';
import { pageText, takeLook } from '../../src/main/side-driver/read.ts';
import { HiddenFields } from '../../src/shared/secrets/hidden-fields.ts';

const CODE = '481516';
const SECOND = '907352';
/** Ordinary text with the code's own digits in it. */
const TEXT = 'You have 6 new letters since 2026, room 481, 5 of 8 done.';

let channel;
try { channel = detectChannel(); } catch { channel = undefined; }

const JUMP = `<script>
for (const row of document.querySelectorAll('.code')) {
  const boxes = [...row.querySelectorAll('input')];
  boxes.forEach((box, i) => {
    box.addEventListener('input', () => { if (box.value && boxes[i + 1]) boxes[i + 1].focus(); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !box.value && boxes[i - 1]) { boxes[i - 1].value = ''; boxes[i - 1].focus(); e.preventDefault(); } });
  });
}
</script>`;
const boxes = (names, extra = '') => `<div class="code">${names.map((name) => `<div><input type="text" inputmode="numeric" maxlength="1"${name ? ` aria-label="${name}"` : ''} ${extra}></div>`).join('')}</div>`;
const page = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in</title><style>.code{display:flex;gap:8px}.code input{width:32px;height:40px;font-size:24px}</style></head><body><h1>Sign in</h1><p>${TEXT}</p>${body}${JUMP}</body></html>`;
const SHADOW = `<script>
const field = '<input type="text" inputmode="numeric" maxlength="1" style="width:32px">';
const all = (root = document) => [...root.querySelectorAll('*')].flatMap((item) => [...(item.matches('input') ? [item] : []), ...(item.shadowRoot ? all(item.shadowRoot) : [])]);
const jump = (root) => root.addEventListener('input', (e) => { const list = all(); if (e.target.value) list[list.indexOf(e.target) + 1]?.focus(); });
customElements.define('otp-code', class extends HTMLElement { connectedCallback() { const root = this.attachShadow({ mode: 'open' }); root.innerHTML = '<div>' + ('<div>' + field + '</div>').repeat(6) + '</div>'; jump(root); } });
customElements.define('otp-digit', class extends HTMLElement { connectedCallback() { const root = this.attachShadow({ mode: 'open' }); root.innerHTML = field; jump(root); } });
</script>`;
const SIX = ['Enter the verification code. Digit 1', 'Digit 2', 'Digit 3', 'Digit 4', 'Digit 5', 'Digit 6'];
const PAGES = {
  '/six': page(boxes(SIX)),
  '/bare': page(boxes(Array(6).fill(''))),
  // no maxlength and no digits-only hint: nothing but the typed code tells what these are
  '/plain': page(`<div class="code">${'<input type="text" class="d">'.repeat(6)}</div>`),
  '/two': page(boxes(SIX) + '<hr>' + boxes(SIX.map((name) => name.replace('verification', 'backup')))),
  '/frame': page('<iframe title="Code" src="/six" width="600" height="300"></iframe>'),
  '/grid': page(`<table>${Array.from({ length: 9 }, () => `<tr>${Array.from({ length: 9 }, () => '<td><input class="cell" inputmode="numeric" maxlength="1" style="width:20px"></td>').join('')}</tr>`).join('')}</table>`),
  '/drawn': page(`<div class="otp" style="position:relative;width:300px;height:50px">
<input autocomplete="one-time-code" inputmode="numeric" maxlength="6" aria-label="One-time code" style="position:absolute;inset:0;opacity:0;width:300px;height:50px">
<div style="display:flex;gap:8px">${'<div class="box" style="width:32px;height:40px;border:1px solid;font-size:24px"></div>'.repeat(6)}</div></div>
<script>document.querySelector('.otp input').addEventListener('input', (e) => { document.querySelectorAll('.box').forEach((box, i) => { box.textContent = e.target.value[i] || ''; }); });</script>`),
  // web components: all six fields in one shadow root, and two codes with a shadow root around every single digit
  '/shadow': page(`<otp-code></otp-code>${SHADOW}`),
  '/digits': page(`<div><p>First</p>${'<otp-digit></otp-digit>'.repeat(6)}</div><div><p>Second</p>${'<otp-digit></otp-digit>'.repeat(6)}</div>${SHADOW}`),
};

/** No digit of a code as the value of a field or alone on a line, and the code in no spelling. */
function hidden(text, where) {
  for (const code of [CODE, SECOND]) assert.ok(!new RegExp([...code].join('[^A-Za-z0-9]{0,12}')).test(text), `${where}: the code shows`);
  assert.ok(!/^\s*(?:[-+−] .*)?(?:textbox|spinbutton)\b[^\n]*:\s*"?\d"?\s*$/m.test(text), `${where}: a digit shows in a field`);
  assert.ok(!/^\s*(?:[-+−]\s+(?:text|generic|paragraph)[^\n]*:\s*)?"?\d"?\s*$/m.test(text), `${where}: a digit shows alone`);
}

test('a code split over one-digit fields in a real browser: no digit shows, the text around it stays', {
  timeout: 180_000,
  skip: channel ? false : 'No installed Google Chrome or Microsoft Edge was found – this test uses an installed browser and never downloads one.',
}, async (t) => {
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, 'http://local').pathname;
    if (at === '/check') { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ boxes: [...CODE] })); return; }
    response.writeHead(PAGES[at] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGES[at] ?? '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const data = await mkdtemp(path.join(tmpdir(), 'wf-split-'));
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

  const refsOf = (snapshot) => [...snapshot.matchAll(/textbox[^\n]*?\[ref=([a-z0-9]+)\]/g)].map((found) => found[1]);
  /** Opens a page for an agent of its own (nothing learned from another case) and types into its `nth` field from a secret. */
  const typeInto = async (at, code = CODE, nth = 0, key = `ag_${at.slice(1)}`) => {
    if (!browser.isOpen(key)) await browser.open(key, { url: base + at });
    const refs = refsOf((await browser.snapshot(key)).snapshot);
    return browser.batch(key, { steps: [{ action: 'type', target: { ref: refs[nth] }, secretId: 'code' }], secret: async () => code });
  };
  const clean = async (key, acted, where) => {
    hidden(acted.snapshot, `${where}: the step's snapshot`);
    hidden(acted.changes.text, `${where}: the change list`);
    const fresh = await browser.snapshot(key);
    hidden(fresh.snapshot, `${where}: a fresh snapshot`);
    assert.ok(fresh.snapshot.includes(TEXT), `${where}: the text on the page stays`);
    const read = (await browser.extract(key, {})).text;
    hidden(read, `${where}: the page text`);
    return { fresh, read };
  };
  const covered = async (key) => {
    const { session, page: open } = await browser.tabOf(key);
    return Promise.all((await hiddenBoxes(open, session.hidden.known())).map((box) => box.count()));
  };

  await t.test('own browser: six fields, only the first one named; the page jumps on by itself', async () => {
    const acted = await typeInto('/six');
    const { fresh, read } = await clean('ag_six', acted, 'six');
    assert.equal(await (await browser.tabOf('ag_six')).page.evaluate('[...document.querySelectorAll("input")].map((box) => box.value).join("")'), CODE, 'the code really is in the fields');
    assert.equal((fresh.snapshot.match(/password field/g) ?? []).length, 6, 'all six fields are masked, nothing else');
    assert.ok(read.includes(TEXT));
    assert.deepEqual(await covered('ag_six'), [6]);
    const shot = await browser.screenshot('ag_six');
    assert.ok(shot.data.byteLength > 1000);
    if (process.env.WF_SPLIT_SHOT) await writeFile(process.env.WF_SPLIT_SHOT, shot.data); // to look at by eye
  });

  await t.test('own browser: title, address, console, network and eval after the page used the code', async () => {
    const { page: open } = await browser.tabOf('ag_six');
    await open.evaluate(`(async () => {
      const typed = [...document.querySelectorAll('input')].map((box) => box.value);
      console.log('code ' + typed.join('')); console.log('boxes ' + JSON.stringify(typed)); console.log('6 letters in 2026');
      await (await fetch('/check?code=' + typed.join(''))).text();
      document.title = 'Code ' + typed.join(''); history.replaceState(null, '', '/six?code=' + typed.join(''));
    })()`);
    const state = await browser.snapshot('ag_six');
    hidden(`${state.title}\n${state.url}`, 'title and address');
    const logged = (await consoleOf(browser, 'ag_six', {})).lines.join('\n');
    hidden(logged, 'console');
    assert.ok(logged.includes('6 letters in 2026'), 'other log lines stay');
    const list = (await networkOf(browser, 'ag_six', { urlPattern: '/check' })).lines;
    assert.equal(list.length, 1);
    hidden(list[0], 'network list');
    hidden((await networkOf(browser, 'ag_six', { requestId: list[0].split(' ')[0] })).lines.join('\n'), 'network body');
    hidden((await evaluate(browser, 'ag_six', { expression: '[...document.querySelectorAll("input")].map((box) => box.value).join("")' })).text, 'eval');
  });

  await t.test('own browser: half a code, backspace and a second code', async () => {
    await browser.open('ag_half', { url: `${base}/six` });
    const refs = refsOf((await browser.snapshot('ag_half')).snapshot);
    const half = await browser.batch('ag_half', { steps: [{ action: 'type', target: { ref: refs[0] }, value: '481' }] });
    await clean('ag_half', half, 'half');
    const back = await browser.batch('ag_half', { steps: Array.from({ length: 4 }, () => ({ action: 'press', key: 'Backspace' })) });
    await clean('ag_half', back, 'backspace');
    const again = await browser.batch('ag_half', { steps: [{ action: 'type', target: { ref: refs[0] }, secretId: 'code' }], secret: async () => SECOND });
    await clean('ag_half', again, 'second code');
  });

  for (const at of ['/bare', '/plain']) {
    await t.test(`own browser: six fields nothing names (${at}), typed from a secret`, async () => {
      const acted = await typeInto(at);
      await clean(`ag_${at.slice(1)}`, acted, at);
      assert.deepEqual(await covered(`ag_${at.slice(1)}`), [6]);
    });
  }

  await t.test('own browser: two codes on one page', async () => {
    await clean('ag_two', await typeInto('/two'), 'two, the first');
    await clean('ag_two', await typeInto('/two', SECOND, 6), 'two, the second');
    assert.deepEqual(await covered('ag_two'), [12]);
  });

  await t.test('own browser: the fields stand in a frame', async () => {
    await clean('ag_frame', await typeInto('/frame'), 'frame');
    assert.deepEqual((await covered('ag_frame')).sort(), [0, 6]);
  });

  for (const [at, fields] of [['/shadow', 6], ['/digits', 12]]) {
    await t.test(`own browser: the fields stand in shadow roots (${at}), typed by hand and from a secret`, async () => {
      const key = `ag_${at.slice(1)}`;
      await browser.open(key, { url: base + at });
      const refs = refsOf((await browser.snapshot(key)).snapshot);
      assert.equal(refs.length, fields);
      await clean(key, await browser.batch(key, { steps: [{ action: 'type', target: { ref: refs[0] }, value: '48' }] }), `${at}, half typed`);
      assert.deepEqual(await covered(key), [fields], 'the screenshot covers them');
      await browser.batch(key, { steps: [{ action: 'press', key: 'Backspace' }] });
      await clean(key, await typeInto(at, CODE, 0), at);
      if (fields === 12) await clean(key, await typeInto(at, SECOND, 6), `${at}, the second code`);
      assert.deepEqual(await covered(key), [fields]);
    });
  }

  await t.test('own browser: one see-through field, its code drawn in six boxes', async () => {
    const half = await typeInto('/drawn', '48');
    await clean('ag_drawn', half, 'drawn, half');
    await browser.batch('ag_drawn', { steps: [{ action: 'fill', target: { css: '.otp input' }, value: '' }] });
    await clean('ag_drawn', await typeInto('/drawn'), 'drawn');
    assert.deepEqual(await covered('ag_drawn'), [7], 'the field and the six boxes that draw it');
  });

  const fillGrid = `[...document.querySelectorAll('.cell')].forEach((cell, i) => { cell.value = i % 3 ? String(1 + (i * 7) % 9) : ''; })`;
  await t.test('own browser: a puzzle\'s grid of one-digit fields stays readable', async () => {
    await browser.open('ag_grid', { url: `${base}/grid` });
    await (await browser.tabOf('ag_grid')).page.evaluate(fillGrid);
    const state = await browser.snapshot('ag_grid');
    assert.equal((state.snapshot.match(/textbox[^\n]*: "?\d"?$/gm) ?? []).length, 54);
    assert.ok(!state.snapshot.includes('password field'));
    assert.deepEqual(await covered('ag_grid'), [0]);
  });

  // ---- the person's side tabs: their own reading over a real DevTools session
  const side = async (at, code) => {
    const open = await context.newPage();
    await open.goto(base + at);
    const session = await context.newCDPSession(open);
    await session.send('Runtime.evaluate', { expression: pageScript('__report') });
    const inWorld = async (expression) => (await session.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    const tab = { cdp: { send: (method, params) => session.send(method, params), world: async () => undefined, inWorld }, contents: { getURL: () => open.url(), getTitle: () => 'Sign in' }, doc: 1, refs: new Map(), hidden: new HiddenFields() };
    if (code) { tab.hidden.typed(code); await open.locator('input').first().focus(); await open.keyboard.type(code); }
    return { open, tab, lines: async () => (await takeLook(tab)).snap.lines.join('\n') };
  };
  for (const [at, masked] of [['/six', 6], ['/bare', 6], ['/plain', 6]]) {
    await t.test(`side tab: ${at}`, async () => {
      const { open, tab, lines } = await side(at, CODE);
      const shown = await lines();
      hidden(shown, 'side snapshot');
      assert.ok(shown.includes(TEXT), 'the text on the page stays');
      assert.equal((shown.match(/\[hidden\]/g) ?? []).length, masked);
      const read = await pageText(tab);
      hidden(read, 'side text');
      assert.ok(read.includes(TEXT));
      await open.close();
    });
  }
  for (const at of ['/shadow', '/digits']) {
    await t.test(`side tab: the fields stand in shadow roots (${at}), typed by hand`, async () => {
      const { open, tab, lines } = await side(at);
      await open.locator('input').first().focus();
      for (const part of ['48', '1516']) {
        await open.keyboard.type(part);
        const shown = await lines();
        hidden(shown, `side snapshot after ${part.length}`);
        assert.ok(shown.includes(TEXT));
        hidden(await pageText(tab), 'side text');
      }
      await open.close();
    });
  }
  await t.test('side tab: one see-through field with drawn boxes, half typed and whole', async () => {
    const { open, tab, lines } = await side('/drawn');
    await open.locator('input').first().focus();
    for (const part of ['48', '1516']) {
      await open.keyboard.type(part);
      const shown = await lines();
      hidden(shown, `side snapshot after ${part.length}`);
      assert.ok(shown.includes(TEXT));
      const read = await pageText(tab);
      hidden(read, `side text after ${part.length}`);
      assert.ok(read.includes(TEXT));
    }
    await open.close();
  });
  await t.test('side tab: the puzzle stays readable', async () => {
    const { open, lines } = await side('/grid');
    await open.evaluate(fillGrid);
    const shown = await lines();
    assert.ok(!shown.includes('[hidden]'));
    assert.equal((shown.match(/textbox[^\n]*: \d$/gm) ?? []).length, 54);
    await open.close();
  });
});
