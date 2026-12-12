// Third pass: is FullCalendar's move-on-still-hold an effect of test.mjs's programmatic scroll? Same hold on an event
// at its natural position, on a scrolled one after a long settle, and after a finger scroll. Plus the DST day and
// what a screen reader gets for one event.
import { chromium } from 'playwright';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8793';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2.8125, isMobile: true, hasTouch: true, timezoneId: 'Europe/Vienna', locale: 'en-GB' };
const PC = { viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Vienna', locale: 'en-GB' };

const boxOf = (page, title) => page.evaluate((title) => {
  const walker = document.createTreeWalker(document.querySelector('.sh-body'), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.includes(title)) continue;
    let el = node.parentElement;
    while (el && getComputedStyle(el).position !== 'absolute' && !el.classList.contains('ec-event')) el = el.parentElement;
    if (!el) continue;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }
  return null;
}, title);

const browser = await chromium.launch();
async function open(options, url) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const lines = [];
  page.on('console', (m) => { if (m.text().startsWith('[spike]')) lines.push(m.text().slice(8)); });
  await page.goto(url);
  await sleep(900);
  const cdp = await context.newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  return { context, page, lines, send };
}

for (const name of ['own', 'fc', 'ec']) {
  console.log(`\n== ${name}`);
  for (const [label, title, prepare] of [
    ['natural position (Lecture)', 'Lecture', async () => {}],
    ['after a finger scroll (Board games)', 'Board games', async (t) => {
      await t.send('touchStart', 250, 700);
      for (let i = 1; i <= 16; i++) { await t.send('touchMove', 250, 700 - (330 * i) / 16); await sleep(25); }
      await sleep(200); await t.send('touchEnd'); await sleep(1500);
    }],
  ]) {
    let moved = 0, ran = 0;
    for (let k = 0; k < 12; k++) {
      const t = await open(PHONE, `${BASE}/${name}.html?view=3day`);
      await prepare(t);
      const b = await boxOf(t.page, title);
      const x = b.x + b.w / 2, y = b.y + 6 + k * ((b.h - 14) / 11);
      if (y > 825) { await t.context.close(); continue; }
      ran++;
      await t.send('touchStart', x, y); await sleep(700); await t.send('touchEnd'); await sleep(400);
      if (t.lines.some((l) => /^changes: [1-9].*(moved|resized)/.test(l))) moved++;
      await t.context.close();
    }
    console.log(`hold still, ${label}: moved ${moved}/${ran}`);
  }
  {
    const t = await open(PC, `${BASE}/${name}.html?view=week&dst=1&date=2027-03-22`);
    const night = await boxOf(t.page, 'Night shift'); const before = await boxOf(t.page, 'Before change');
    if (!night || !before) console.log('dst: events not found', !!night, !!before);
    else {
      await t.page.screenshot({ path: `shots/${name}-pc-dst.png` });
      const x = before.x + before.w / 2, y = before.y + 6, x2 = night.x + night.w / 2;
      await t.page.mouse.move(x, y); await t.page.mouse.down();
      for (let i = 1; i <= 12; i++) { await t.page.mouse.move(x + ((x2 - x) * i) / 12, y); await sleep(20); }
      await t.page.mouse.up(); await sleep(400);
      console.log(`dst: 01:00–04:00 (2 real hours) is drawn ${(night.h / before.h).toFixed(1)} h tall; ${t.lines.at(-1) ?? '(no reaction)'}`);
    }
    await t.context.close();
  }
  {
    const t = await open(PC, `${BASE}/${name}.html?view=week`);
    const tree = await t.page.locator('.sh-body').ariaSnapshot();
    const at = tree.split('\n').findIndex((l) => l.includes('Lecture'));
    console.log('aria around Lecture:\n' + tree.split('\n').slice(Math.max(0, at - 3), at + 2).map((l) => l.slice(0, 110)).join('\n'));
    await t.context.close();
  }
}
await browser.close();
