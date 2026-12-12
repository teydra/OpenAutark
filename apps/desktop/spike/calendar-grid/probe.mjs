// Second pass on the questions test.mjs left open: accidental moves (counted from every log line, not the last one),
// auto-scroll with a finger that trembles at the edge, the spring DST day, keyboard and accessibility tree.
//   BASE=http://127.0.0.1:8793 node probe.mjs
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
const scrollTop = (page) => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.sh-body *')].filter((el) => el.scrollHeight > el.clientHeight + 100 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)).map((el) => el.scrollTop)));
const reveal = (page, title) => page.evaluate((title) => {
  const el = [...document.querySelectorAll('.sh-body *')].find((e) => e.children.length === 0 && e.textContent.includes(title));
  let box = el.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 100 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (box) box.scrollTop += el.getBoundingClientRect().top - (box.getBoundingClientRect().top + box.clientHeight / 2);
}, title);

const browser = await chromium.launch();
async function open(options, url) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const lines = [];
  page.on('console', (m) => { if (m.text().startsWith('[spike]')) lines.push(m.text().slice(8)); });
  page.on('pageerror', (e) => lines.push('PAGE ERROR ' + e.message));
  await page.goto(url);
  await sleep(700);
  const cdp = await context.newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  return { context, page, lines, send };
}

for (const name of ['own', 'fc', 'ec']) {
  console.log(`\n== ${name}`);
  // 1. A hold without travel must never change a time.
  for (const jitter of [0, 3]) {
    const moved = [];
    for (let k = 0; k < 12; k++) {
      const t = await open(PHONE, `${BASE}/${name}.html?view=3day`);
      await reveal(t.page, 'Board games'); await sleep(300);
      const b = await boxOf(t.page, 'Board games'); const x = b.x + b.w / 2, y = b.y + 8 + k * ((b.h - 16) / 11);
      await t.send('touchStart', x, y);
      for (let i = 0; i < 7; i++) { await sleep(100); if (jitter) await t.send('touchMove', x, y + (i % 2 ? jitter : -jitter)); }
      await t.send('touchEnd'); await sleep(400);
      const change = t.lines.find((l) => /(moved|resized)/.test(l) && !/18:45.{1,14}20:30/.test(l));
      if (change) moved.push(`${k}: ${change.replace(/^.*? to /, '')}`);
      await t.context.close();
    }
    console.log(`hold still, jitter ${jitter}px: time changed ${moved.length}/12 ${moved.slice(0, 5).join(' ; ')}`);
  }
  // 2. Auto-scroll: hold an event, take it to the lower edge of the grid, tremble there for 1.5 s.
  {
    const t = await open(PHONE, `${BASE}/${name}.html?view=3day`);
    const b = await boxOf(t.page, 'Lecture'); const x = b.x + b.w / 2, y = b.y + b.h / 2;
    const before = await scrollTop(t.page);
    await t.send('touchStart', x, y); await sleep(650);
    for (let i = 1; i <= 16; i++) { await t.send('touchMove', x, y + ((812 - y) * i) / 16); await sleep(30); }
    for (let i = 0; i < 50; i++) { await t.send('touchMove', x, 812 + (i % 2)); await sleep(30); }
    const during = await scrollTop(t.page);
    await t.send('touchEnd'); await sleep(400);
    console.log(`auto-scroll: ${Math.round(during - before)} px in 1.5 s; ${t.lines.at(-1) ?? '(no reaction)'}`);
    await t.context.close();
  }
  // 3. Spring DST day: a 01:00–04:00 event, then a mouse drag of the day-before event onto the change day.
  {
    const t = await open(PC, `${BASE}/${name}.html?view=week&dst=1&date=2027-03-22`);
    if (name !== 'own') { /* libraries take ?date */ }
    const night = await boxOf(t.page, 'Night shift'); const before = await boxOf(t.page, 'Before change'); const anchor = await boxOf(t.page, 'Anchor');
    if (!night || !before || !anchor) console.log('dst: events not found', !!night, !!before, !!anchor);
    else {
      const colWidth = (anchor.x - before.x) / 2;
      await t.page.screenshot({ path: `shots/${name}-pc-dst.png` });
      const x = before.x + before.w / 2, y = before.y + 6;
      await t.page.mouse.move(x, y); await t.page.mouse.down();
      for (let i = 1; i <= 12; i++) { await t.page.mouse.move(x + (colWidth * i) / 12, y); await sleep(20); }
      await t.page.mouse.up(); await sleep(400);
      const hour = before.h; // 1 h event
      console.log(`dst: 01:00–04:00 block is ${(night.h / hour).toFixed(1)} h tall; ${t.lines.at(-1) ?? '(no reaction)'}`);
    }
    await t.context.close();
  }
  // 4. Keyboard and accessibility tree on the PC week.
  {
    const t = await open(PC, `${BASE}/${name}.html?view=week`);
    const seen = new Set(); let inGrid = 0, opened = 0;
    for (let i = 0; i < 60; i++) {
      await t.page.keyboard.press('Tab');
      const info = await t.page.evaluate(() => { const a = document.activeElement; if (!a || !a.closest('.sh-body')) return null; return { key: (a.getAttribute('aria-label') ?? a.textContent).slice(0, 50) + Math.round(a.getBoundingClientRect().x) + ':' + Math.round(a.getBoundingClientRect().y), role: a.getAttribute('role') ?? a.tagName.toLowerCase(), label: a.getAttribute('aria-label') ?? a.textContent.slice(0, 50) }; });
      if (info && !seen.has(info.key)) {
        seen.add(info.key); inGrid++;
        if (!opened && /(Vet visit|Workshop|Climbing|Picnic)/.test(info.label)) { const n = t.lines.length; await t.page.keyboard.press('Enter'); await sleep(200); opened = t.lines.length > n ? 1 : -1; console.log(`keyboard: first event focus is <${info.role}> "${info.label}", Enter ${opened > 0 ? 'opens it' : 'does nothing'}`); }
      }
    }
    const tree = await t.page.locator('.sh-body').ariaSnapshot();
    const count = (re) => (tree.match(re) ?? []).length;
    console.log(`keyboard: ${inGrid} focus stops in the grid; tree: grid=${count(/- grid\b/g)} row=${count(/- row\b/g)} columnheader=${count(/- columnheader/g)} gridcell=${count(/- gridcell/g)} button=${count(/- button/g)} link=${count(/- link/g)}; lines=${tree.split('\n').length}`);
    await t.context.close();
  }
}
await browser.close();
