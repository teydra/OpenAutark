// Runs the same gestures on the three spike pages: mouse at 1280×800, finger at the S23's CSS size (384×832, real touch
// events through CDP, so long press and native scrolling behave as in Chrome). Each step records the page's log line,
// whether an event changed and whether the grid scrolled, with a screenshot.
//   BASE=http://127.0.0.1:8791 node test.mjs   (needs `playwright` and its Chromium)
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8791';
const ONLY = process.env.ONLY?.split(',');
const OUT = process.env.OUT ?? 'shots';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};

/** The absolutely placed block that shows `title` (the event itself, in any of the three DOMs). */
const boxOf = (page, title) => page.evaluate((title) => {
  const walker = document.createTreeWalker(document.querySelector('.sh-body'), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.includes(title)) continue;
    let el = node.parentElement;
    // Own grid and FullCalendar place the block absolutely; EventCalendar's block is its article.ec-event (relative).
    while (el && getComputedStyle(el).position !== 'absolute' && !el.classList.contains('ec-event')) el = el.parentElement;
    if (!el) continue;
    const own = el.getBoundingClientRect();
    return { x: own.x, y: own.y, w: own.width, h: own.height };
  }
  return null;
}, title);

/** How far the time grid is scrolled (the element that scrolls vertically and is the tallest). */
const scrollTop = (page) => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.sh-body *')].filter((el) => el.scrollHeight > el.clientHeight + 100 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)).map((el) => el.scrollTop)));
const logOf = (page) => page.$eval('.sh-log', (el) => el.textContent);
const changes = async (page) => Number(/changes: (\d+)/.exec(await logOf(page))?.[1] ?? 0);

async function run(name, kind, steps, options) {
  const browser = await chromium.launch();
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const rows = (results[`${name}-${kind}`] = []);
  try {
    await steps(page, rows, context);
  } catch (error) {
    rows.push({ step: 'ERROR', log: String(error.message).split('\n')[0] });
  }
  if (errors.length) rows.push({ step: 'page errors', log: [...new Set(errors)].slice(0, 5).join(' | ') });
  await browser.close();
}

async function record(page, rows, name, step, act) {
  const before = { changes: await changes(page), scroll: await scrollTop(page), log: await logOf(page) };
  await act();
  await sleep(350);
  const after = { changes: await changes(page), scroll: await scrollTop(page), log: await logOf(page) };
  await page.screenshot({ path: `${OUT}/${name}-${String(rows.length + 1).padStart(2, '0')}-${step.replace(/[^a-z0-9]+/gi, '-')}.png` });
  rows.push({ step, changed: after.changes - before.changes, scrolled: Math.round(after.scroll - before.scroll), log: after.log === before.log ? '(no reaction)' : after.log });
}

// ---- mouse, 1280×800 ----
const desktop = (name) => async (page, rows) => {
  await page.goto(`${BASE}/${name}.html?view=week`);
  await sleep(900);
  await page.screenshot({ path: `${OUT}/${name}-pc-week.png` });
  // hour height and 08:00 from two tops: Workshop 08:30 and Lecture Thu 13:15 (blocks leave a gap below)
  const hour = async () => { const s = await boxOf(page, 'Workshop'); const p = await boxOf(page, 'Lecture'); const px = (p.y - s.y) / 4.75; return { px, eight: s.y - 0.5 * px }; };
  const at = async (title, h) => { const g = await hour(); const b = await boxOf(page, title); return { x: b.x + b.w / 2, y: g.eight + (h - 8) * g.px, px: g.px, box: b }; };
  const drag = async (x1, y1, x2, y2) => {
    await page.mouse.move(x1, y1); await page.mouse.down();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(x1 + ((x2 - x1) * i) / 12, y1 + ((y2 - y1) * i) / 12); await sleep(20); }
    await page.mouse.up();
  };
  const pc = `${name}-pc`;
  await record(page, rows, pc, 'drag empty Thu 12-13', async () => { const a = await at('Lecture', 12); await drag(a.x, a.y + 2, a.x, a.y + a.px - 2); });
  await record(page, rows, pc, 'click empty Thu 17', async () => { const a = await at('Lecture', 17); await page.mouse.click(a.x, a.y + 3); });
  await record(page, rows, pc, 'move Vet visit to Tue 15-45', async () => {
    const from = await boxOf(page, 'Vet visit'); const tue = await boxOf(page, 'Garden plan'); const g = await hour();
    await drag(from.x + from.w / 2, from.y + 6, tue.x + tue.w / 2, from.y + 6 + 2 * g.px);
  });
  await record(page, rows, pc, 'resize Sort photos to 17-15', async () => {
    const b = await boxOf(page, 'Sort photos'); const g = await hour();
    await page.mouse.move(b.x + b.w / 2, b.y + b.h - 8); await sleep(150);
    await drag(b.x + b.w / 2, b.y + b.h - 3, b.x + b.w / 2, b.y + b.h - 3 + 1.25 * g.px);
  });
  await record(page, rows, pc, 'click an event', async () => { const b = await boxOf(page, 'Film night') ?? await boxOf(page, 'Lecture'); await page.mouse.click(b.x + b.w / 2, b.y + 6); });
  for (const view of ['month', 'list', 'day', '3day']) {
    const button = page.locator(`[data-view="${view}"]`);
    if (await button.isDisabled()) { rows.push({ step: `${view} view`, log: 'not built' }); continue; }
    await button.click(); await sleep(500);
    await page.screenshot({ path: `${OUT}/${name}-pc-${view}.png` });
    rows.push({ step: `${view} view`, log: 'shown' });
  }
  await page.goto(`${BASE}/${name}.html?view=week&theme=dark`);
  await sleep(900);
  await page.screenshot({ path: `${OUT}/${name}-pc-week-dark.png` });
};

// ---- finger, S23 CSS size ----
const phone = (name) => async (page, rows, context) => {
  const cdp = await context.newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  /** Finger down at (x1,y1), rest `hold` ms, travel to (x2,y2) in `ms`, rest, lift. */
  const finger = async (x1, y1, x2 = x1, y2 = y1, { hold = 0, ms = 250, rest = 50 } = {}) => {
    await send('touchStart', x1, y1);
    await sleep(hold || 30);
    if (x2 !== x1 || y2 !== y1) for (let i = 1; i <= 16; i++) { await send('touchMove', x1 + ((x2 - x1) * i) / 16, y1 + ((y2 - y1) * i) / 16); await sleep(ms / 16); }
    await sleep(rest);
    await send('touchEnd');
  };
  await page.goto(`${BASE}/${name}.html?view=3day`);
  await sleep(900);
  await page.screenshot({ path: `${OUT}/${name}-phone-3day.png` });
  const grid = async () => { const s = await boxOf(page, 'Workshop'); const p = await boxOf(page, 'Lecture'); const px = (p.y - s.y) / 4.75; return { px, eight: s.y - 0.5 * px }; }; // Wed Workshop 08:30, Thu Lecture 13:15
  /** Scroll the time grid so that the event sits in the middle of the screen. */
  const reveal = (title) => page.evaluate((title) => {
    const el = [...document.querySelectorAll('.sh-body *')].find((e) => e.children.length === 0 && e.textContent.includes(title));
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 100 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box) box.scrollTop += el.getBoundingClientRect().top - (box.getBoundingClientRect().top + box.clientHeight / 2);
  }, title);
  const at = async (title, h) => { const g = await grid(); const b = await boxOf(page, title); return { x: b.x + b.w / 2, y: g.eight + (h - 8) * g.px, px: g.px }; };
  const mid = async (title) => { const b = await boxOf(page, title); return { x: b.x + b.w / 2, y: b.y + b.h / 2, box: b }; };
  const ph = `${name}-phone`;
  await record(page, rows, ph, 'swipe up on empty grid', async () => { const a = await at('Lecture', 12.5); await finger(a.x, a.y, a.x, a.y - 160, { ms: 200, rest: 0 }); await sleep(600); });
  await record(page, rows, ph, 'swipe down starting on an event', async () => { const a = await mid('Lecture'); await finger(a.x, a.y, a.x, a.y + 160, { ms: 200, rest: 0 }); await sleep(600); });
  await record(page, rows, ph, 'tap empty Thu 12-00', async () => { const a = await at('Lecture', 12); await finger(a.x, a.y + 3); });
  await record(page, rows, ph, 'hold empty Thu 17 and drag 1h', async () => { const a = await at('Lecture', 17); await finger(a.x, a.y + 3, a.x, a.y + a.px - 3, { hold: 650, ms: 500 }); });
  await record(page, rows, ph, 'hold Lecture and drag to Fri +3h', async () => {
    const from = await mid('Lecture'); const fri = await mid('Film night').catch(() => null) ?? await mid('Cutoff'); const g = await grid();
    await finger(from.x, from.y, fri.x, from.y + 3 * g.px, { hold: 650, ms: 700 });
  });
  await page.goto(`${BASE}/${name}.html?view=3day`);
  await sleep(900);
  await reveal('Board games'); await sleep(300);
  await record(page, rows, ph, 'hold Board games to select', async () => { const a = await mid('Board games'); await finger(a.x, a.y, a.x, a.y, { hold: 700 }); });
  const resize = (hold) => async () => {
    const b = await boxOf(page, 'Board games'); const g = await grid();
    // own: the bottom dot sits right of the middle, on the lower edge; the libraries: the lower edge itself
    const x = name === 'own' ? b.x + b.w - 20 : b.x + b.w / 2;
    await finger(x, b.y + b.h + (name === 'own' ? 0 : -2), x, b.y + b.h + g.px, { hold, ms: 600 });
  };
  await record(page, rows, ph, 'drag Board games bottom edge 1h', resize(0));
  if (rows.at(-1).changed === 0) await record(page, rows, ph, 'hold Board games bottom edge, then drag 1h', resize(600));
  await page.goto(`${BASE}/${name}.html?view=3day`);
  await sleep(900);
  await record(page, rows, ph, 'hold event and drag to the lower edge (auto-scroll)', async () => {
    const from = await mid('Lecture'); await finger(from.x, from.y, from.x, 832 - 30, { hold: 650, ms: 500, rest: 900 });
  });
  for (const view of ['week', 'month', 'list', 'day']) {
    const button = page.locator(`[data-view="${view}"]`);
    if (await button.isDisabled()) { rows.push({ step: `${view} view`, log: 'not built' }); continue; }
    await button.tap(); await sleep(500);
    await page.screenshot({ path: `${OUT}/${name}-phone-${view}.png` });
    rows.push({ step: `${view} view`, log: 'shown' });
  }
  // Accidental moves: hold an event still (no finger travel) at 12 heights inside it; its times must stay.
  let moved = 0;
  for (let k = 0; k < 12; k++) {
    await page.goto(`${BASE}/${name}.html?view=3day`); await sleep(700);
    await reveal('Board games'); await sleep(300);
    const b = await boxOf(page, 'Board games'); const x = b.x + b.w / 2, y = b.y + 8 + k * ((b.h - 16) / 11);
    await finger(x, y, x, y, { hold: 700 }); await sleep(400);
    const log = await logOf(page);
    if (/(moved|resized)/.test(log) && !/18:45.{1,12}20:30/.test(log)) moved++;
  }
  rows.push({ step: 'hold still 700 ms at 12 heights', log: `event time changed in ${moved}/12` });
};

for (const name of ONLY ?? ['own', 'fc', 'ec']) {
  await run(name, 'pc', desktop(name), { viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Vienna', locale: 'en-GB' });
  await run(name, 'phone', phone(name), { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2.8125, isMobile: true, hasTouch: true, timezoneId: 'Europe/Vienna', locale: 'en-GB', userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0 Mobile Safari/537.36' });
}
writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
for (const [key, rows] of Object.entries(results)) {
  console.log(`\n== ${key}`);
  for (const r of rows) console.log(`${r.step} | ${r.changed ?? ''} | ${r.scrolled ?? ''} | ${r.log}`);
}
