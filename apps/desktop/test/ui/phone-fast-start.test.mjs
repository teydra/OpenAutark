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
const root = mkdtempSync(path.join(tmpdir(), 'phone-start-'));
const profile = path.join(root, 'used');
const size = { chats: 14, lines: 1_200, tasks: 60, agents: 5 }; // chats 12 and 13 are outside the first twelve prepared on startup
let web;

before(async () => {
  web = await serveInterface();
  // Give the cold-start cases their own phone. They must work even when run alone, without the update test.
  await fillStore(web.origin, profile, size);
  const phone = await startPhone(web.origin, profile, { chat: 'none' }); // stay on the list
  try {
    await phone.page.locator('.chat-row').first().waitFor(LONG);
    await firstRowsWritten(phone.page);
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});
after(async () => {
  await web?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const lineShown = (page) => page.waitForFunction(() => window.phoneMarks.line !== undefined, undefined, LONG);
const linesDrawn = (page) => page.evaluate(() => document.querySelectorAll('.message-scroller [data-message-id]').length);
const spinners = (page) => page.evaluate(() => document.querySelectorAll('.chat-view .spinner').length);
const topOf = (page, id) => page.evaluate((id) => document.querySelector(`.message-scroller [data-message-id="${id}"]`)?.getBoundingClientRect().top, id);

/** On a failed cold start distinguish missing first rows, a missed tap and an empty view. */
async function whileHeld(phone, check) {
  try { await check(); }
  catch (error) {
    const marks = await phone.marks();
    const counts = await phone.page.evaluate(() => ({
      route: location.hash, chats: document.querySelectorAll('.chat-row').length, lines: document.querySelectorAll('[data-message-id]').length,
    }));
    console.error({ ...counts, errors: phone.errors, ...marks, reads: marks.reads.slice(0, 15) });
    throw error;
  }
}

/** The app's own list and both rooms, read together after the write committed. */
const hasFirstRows = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const req = indexedDB.open('workforce-pwa', 1);
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const tx = req.result.transaction('kv');
    const kv = tx.objectStore('kv');
    const list = kv.get('first:list');
    const chat = kv.get('first:chat/chat_0');
    const room = kv.get('first:chat/task_00000000');
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve(list.result?.chats.some((c) => c.id === 'chat_0')
      && chat.result?.ids.at(-1) === 'msg_zz_0' && room.result?.ids.length > 0);
    req.result.close();
  };
}));

async function firstRowsWritten(page) {
  // waitForFunction stops at the first truthy return, even a Promise that resolves to false. Poll the resolved value.
  const until = Date.now() + LONG.timeout;
  do {
    if (await hasFirstRows(page)) return;
    await page.waitForTimeout(250);
  } while (Date.now() < until);
  assert.fail('the app did not save its chat list, newest chat line and task room for the next start');
}

test('the first start with the store of the version before shows the chat and prepares the next start', { timeout: 90_000 }, async () => {
  const older = path.join(root, 'older');
  await fillStore(web.origin, older, size);
  const phone = await startPhone(web.origin, older, { chat: 0, at: 'list' });
  try {
    await lineShown(phone.page);
    await firstRowsWritten(phone.page);
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

test('a tapped chat shows its newest lines while the history is still being read, and stays where it is when it comes', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 0, at: 'list', hold: true });
  try {
    await whileHeld(phone, () => lineShown(phone.page));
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

// Delay just the two local reads, separately from the whole store. A tap must not replace the list
// with an empty chat. If a second row is tapped, the first answer must not take over the screen.
function holdOlderChats() {
  const get = IDBObjectStore.prototype.get;
  window.releaseChat = {};
  IDBObjectStore.prototype.get = function read(key) {
    const req = get.call(this, key);
    if (key === 'first:chat/chat_12' || key === 'first:chat/chat_13') {
      Object.defineProperty(req, 'onsuccess', { set(fn) {
        req.addEventListener('success', (event) => {
          window.releaseChat[key.slice(-2)] = () => fn.call(req, event);
        });
      } });
    }
    return req;
  };
}

test('the list stays until the last tapped older chat has its own messages', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 'none', hold: true, also: holdOlderChats });
  const { page } = phone;
  const row = (n) => page.locator('.chat-row-open').filter({ hasText: 'Chat number ' + n });
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  try {
    for (const n of [13, 12]) {
      await row(n).click(LONG);
      await page.waitForFunction(n => !!window.releaseChat[n], n, LONG);
      await frame();
      assert.equal(await row(n).isVisible(), true, 'the list stays on screen');
      assert.equal(await page.locator('.chat-view').count(), 0, 'not a header over an empty chat');
    }
    await page.evaluate(() => window.releaseChat[13]());
    await frame();
    assert.equal(await row(12).isVisible(), true, 'the first answer cannot open its chat');
    await page.evaluate(() => window.releaseChat[12]());
    const line = page.locator('.chat-view [data-message-id="msg_zz_12"] .message-body');
    await line.waitFor(LONG);
    assert.ok((await line.innerText()).includes('The newest line of chat 12'));
    assert.equal(await page.locator('[data-message-id="msg_zz_13"]').count(), 0);
    assert.equal((await phone.marks()).spinnerFrom, undefined);
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }
});

/** In the page: where one row of the chat list stands, frame by frame, until and after the line about the missing PC comes. */
function watchRow(where) {
  const place = window.rowPlace = { title: undefined, before: undefined, after: undefined, moved: 0, frames: 0 };
  const titleOf = (row) => row.querySelector('.row-title')?.textContent;
  const look = () => {
    requestAnimationFrame(look);
    const rows = [...document.querySelectorAll('.mobile-main .chat-row')];
    if (rows.length < 12) return;
    const main = document.querySelector('.mobile-main').getBoundingClientRect();
    if (!place.title) {
      let list = rows[0].parentElement;
      while (list && !(list.scrollHeight > list.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(list).overflowY))) list = list.parentElement;
      if (!list) return;
      const end = list.scrollHeight - list.clientHeight;
      list.scrollTop = where === 'top' ? 0 : where === 'middle' ? Math.round(end / 2) : end;
      place.scrolled = list.scrollTop;
      place.title = titleOf(rows.find((row) => row.getBoundingClientRect().top >= main.top));
    }
    const top = rows.find((row) => titleOf(row) === place.title)?.getBoundingClientRect().top;
    const line = document.querySelector('.mobile-shell > .status-host > .status-note[data-notice="connection"]');
    if (!line) { place.before = top; return; }
    place.after ??= top;
    place.moved = Math.max(place.moved, Math.abs(top - (place.before ?? top)));
    place.frames += 1;
  };
  requestAnimationFrame(look);
}

// 24.12.2026: "PC not reachable" came two seconds after the start, above the list, and pushed every row down by about one
// row – the tap on its way met the row before.
test('the line about the missing PC moves no row of the chat list, and covers none', { timeout: 120_000 }, async () => {
  for (const where of ['top', 'middle', 'end']) {
    let place;
    // Slow computers may draw the list only after the line's two seconds: such a start shows nothing, so another one is made.
    for (let start = 0; start < 4 && place?.before === undefined; start += 1) {
      const phone = await startPhone(web.origin, profile, { chat: 'none', at: 'list', also: { content: `(${watchRow})(${JSON.stringify(where)})` } });
      try {
        await phone.page.setViewportSize({ width: 390, height: 600 }); // a small phone: the chats do not all fit
        await phone.page.waitForFunction(() => window.rowPlace.frames >= 20, undefined, LONG);
        place = await phone.page.evaluate(() => {
          const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
          return { ...window.rowPlace, main: box('.mobile-main'), line: box('.mobile-shell > .status-host'), tabs: box('.tab-bar') };
        });
        if (process.env.WORKFORCE_SHOTS) await phone.page.screenshot({ path: path.join(process.env.WORKFORCE_SHOTS, `phone-line-${where}.png`) });
        assert.deepEqual(phone.errors, []);
      } finally { await phone.context.close(); }
    }
    console.log(`# ${where}: ${JSON.stringify(place)}`);
    assert.notEqual(place.before, undefined, `${where}: the list stood there before the line came`);
    if (where !== 'top') assert.ok(place.scrolled > 40, `${where}: the list is scrolled (${place.scrolled} px)`);
    assert.ok(place.moved <= 0.5, `${where}: "${place.title}" moved ${place.moved} px when the line came`);
    assert.ok(place.line.bottom > place.line.top, `${where}: the line has its own room`);
    assert.ok(place.main.bottom <= place.line.top + 0.5 && place.line.bottom <= place.tabs.top + 0.5, `${where}: the line covers neither the list nor the tabs`);
  }
});

test('a chat opened from a link shows its lines as early, and someone reading further up is not moved', { timeout: 90_000 }, async () => {
  const phone = await startPhone(web.origin, profile, { chat: 0, at: 'link', hold: true });
  try {
    await whileHeld(phone, () => lineShown(phone.page));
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
    await whileHeld(phone, () => phone.page.locator('.chat-row').first().waitFor(LONG));
    await phone.page.evaluate(() => { location.hash = '#/tasks/task_00000000'; }); // an agent's task with a room of its own: on no list of the first screen
    await whileHeld(phone, () => phone.page.waitForFunction(() => document.querySelectorAll('.message-scroller [data-message-id]').length > 0, undefined, LONG));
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
