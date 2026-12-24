// The phone app's cold start without its PC (24.12.2026: a tapped chat was a black screen that loaded, although its last
// version lay on the phone). The built page in a real Chromium, the app's port stood in for, a store filled as a phone holds
// it (lib/phone-page.mjs). While the reads of the whole history are held back, the chat list and a chat's newest lines
// already stand there, so the time until then cannot depend on how much the phone holds; when the history comes, nothing the
// person looks at moves. A chat the phone does not have says so, and a start that fails offers another one.
// Needs the built page (npm run build) and a Chromium: AUTARK_TEST_CHROMIUM, else Playwright's own.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fillStore, lastLine, serveInterface, startPhone } from './lib/phone-page.mjs';

const LONG = { timeout: 30_000 };
const profile = mkdtempSync(path.join(tmpdir(), 'phone-start-'));
let web;

before(async () => {
  web = await serveInterface();
  await fillStore(web.origin, profile, { chats: 12, lines: 1_200, tasks: 60, agents: 5 }); // chat 0 holds 200 of them
});
after(async () => {
  await web?.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
});

const lineShown = (page) => page.waitForFunction(() => window.phoneMarks.line !== undefined, undefined, LONG);
const linesDrawn = (page) => page.evaluate(() => document.querySelectorAll('.message-scroller [data-message-id]').length);
const spinners = (page) => page.evaluate(() => document.querySelectorAll('.chat-view .spinner').length);
const topOf = (page, id) => page.evaluate((id) => document.querySelector(`.message-scroller [data-message-id="${id}"]`)?.getBoundingClientRect().top, id);

/** The rows the next start begins with are written in a quiet moment after this one. */
const firstRowsWritten = (page) => page.waitForFunction(() => new Promise((resolve) => {
  const req = indexedDB.open('workforce-pwa', 1);
  req.onsuccess = () => {
    const ask = req.result.transaction('kv').objectStore('kv').get('first:list');
    ask.onsuccess = () => { req.result.close(); resolve(ask.result !== undefined); };
  };
}), undefined, { ...LONG, polling: 250 });

test('the first start with the store of the version before shows the chat and prepares the next start', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 0, at: 'list' });
  try {
    await lineShown(phone.page);
    await firstRowsWritten(phone.page);
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

test('a tapped chat shows its newest lines while the history is still being read, and stays where it is when it comes', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 0, at: 'list', hold: true });
  try {
    await lineShown(phone.page);
    const marks = await phone.marks();
    assert.equal(marks.spinnerFrom, undefined, 'no loading sign on the way to the lines');
    assert.ok(marks.shown >= 20, `a screenful or more at once: ${marks.shown}`);
    await phone.page.waitForTimeout(500); // held: this is all there is, and it must look finished
    assert.equal(await spinners(phone.page), 0);
    const drawn = await linesDrawn(phone.page);
    const top = await topOf(phone.page, lastLine(0));
    await phone.page.evaluate(() => window.letGo());
    await phone.page.waitForFunction((drawn) => document.querySelectorAll('.message-scroller [data-message-id]').length > drawn, drawn, LONG);
    await phone.page.waitForTimeout(300);
    assert.ok(Math.abs(await topOf(phone.page, lastLine(0)) - top) <= 2, 'the newest line did not move');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

test('a chat opened from a link shows its lines as early, and someone reading further up is not moved', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 0, at: 'link', hold: true });
  try {
    await lineShown(phone.page);
    assert.equal((await phone.marks()).spinnerFrom, undefined, 'no loading sign on the way to the lines');
    await phone.page.waitForTimeout(300);
    await phone.page.evaluate(() => { const list = document.querySelector('.message-scroller'); list.scrollTop = Math.max(0, list.scrollHeight - list.clientHeight - 900); });
    await phone.page.waitForTimeout(300);
    const seen = await phone.page.evaluate(() => {
      const list = document.querySelector('.message-scroller').getBoundingClientRect();
      return [...document.querySelectorAll('.message-scroller [data-message-id]')].find((line) => line.getBoundingClientRect().top >= list.top)?.dataset.messageId;
    });
    assert.ok(seen, 'a line further up is on screen');
    const drawn = await linesDrawn(phone.page);
    const top = await topOf(phone.page, seen);
    await phone.page.evaluate(() => window.letGo());
    await phone.page.waitForFunction((drawn) => document.querySelectorAll('.message-scroller [data-message-id]').length > drawn, drawn, LONG);
    await phone.page.waitForTimeout(300);
    assert.ok(Math.abs(await topOf(phone.page, seen) - top) <= 2, 'the line being read did not move');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

test('a task opened while the history is still being read shows its room\'s newest lines, not a header over an empty page', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 'none', at: 'list', hold: true }); // no row to tap: the list stays
  const newest = () => phone.page.evaluate(() => [...document.querySelectorAll('.message-scroller [data-message-id]')].at(-1)?.dataset.messageId);
  try {
    await phone.page.locator('.chat-row').first().waitFor(LONG);
    await phone.page.evaluate(() => { location.hash = '#/tasks/task_00000000'; }); // an agent's task with a room of its own: on no list of the first screen
    await phone.page.waitForFunction(() => document.querySelectorAll('.message-scroller [data-message-id]').length > 0, undefined, LONG);
    await phone.page.waitForTimeout(500); // held: this is all there is, and it must look finished
    assert.equal((await phone.marks()).spinnerFrom, undefined, 'no loading sign on the way to the lines');
    assert.ok(await linesDrawn(phone.page) >= 10, `a screenful or more: ${await linesDrawn(phone.page)}`);
    const last = await newest();
    const top = await topOf(phone.page, last);
    await phone.page.evaluate(() => window.letGo());
    await phone.page.waitForTimeout(1_000);
    assert.equal(await newest(), last, 'the history brings no newer line');
    assert.ok(Math.abs(await topOf(phone.page, last) - top) <= 2, 'the newest line did not move');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

test('a chat that is not on the phone says so instead of loading without end', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 'none', at: 'link', hold: true });
  const text = () => phone.page.evaluate(() => document.querySelector('.chat-view')?.textContent ?? '');
  try {
    await phone.page.locator('.chat-view').waitFor(LONG);
    await phone.page.waitForTimeout(500);
    assert.doesNotMatch(await text(), /not on this phone/, 'nothing is claimed before the store is read');
    assert.equal(await spinners(phone.page), 0);
    await phone.page.evaluate(() => window.letGo());
    await phone.page.getByText('This chat is not on this phone yet').waitFor(LONG);
    assert.equal(await spinners(phone.page), 0);
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

test('a link still being made claims nothing: that a chat is not on the phone is said once the PC is away, and then stays', { timeout: 90_000 }, async () => {
  const GRACE = 2_000; // shell/connection-line.ts COLD_GRACE_MS, counted from the page's start at the earliest
  const watch = () => {
    const said = window.said = { from: undefined, gone: 0 };
    let there = false;
    new MutationObserver(() => {
      const now = (document.querySelector('.chat-view')?.textContent ?? '').includes('not on this phone yet');
      if (now) said.from ??= Math.round(performance.now()); else if (there) said.gone += 1;
      there = now;
    }).observe(document, { childList: true, subtree: true });
  };
  const phone = await startPhone(web.origin, profile, { chat: 'none', at: 'link', also: watch });
  try {
    await phone.page.getByText('This chat is not on this phone yet').waitFor(LONG);
    await phone.page.waitForTimeout(4_000); // the page tries again and again meanwhile
    const said = await phone.page.evaluate(() => window.said);
    assert.ok(said.from >= GRACE, `not before the grace: ${said.from} ms`);
    assert.equal(said.gone, 0, 'a new try does not take the words away');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

test('a start that fails says so and can be tried again', { timeout: 90_000 }, async () => {
  // One step of the start (the router's) breaks, once.
  const breakOnce = () => {
    if (sessionStorage.getItem('broke')) return;
    const real = window.addEventListener;
    window.addEventListener = function listen(type, ...rest) {
      if (type === 'hashchange') { sessionStorage.setItem('broke', '1'); throw new Error('broken on purpose'); }
      return real.call(this, type, ...rest);
    };
  };
  const phone = await startPhone(web.origin, profile, { chat: 0, at: 'link', also: breakOnce });
  try {
    await phone.page.getByText('Autark could not start').waitFor(LONG);
    await phone.page.getByRole('button', { name: 'Try again' }).click();
    await lineShown(phone.page);
    assert.equal(await phone.page.getByText('Autark could not start').count(), 0);
  } finally { await phone.context.close(); }
});
