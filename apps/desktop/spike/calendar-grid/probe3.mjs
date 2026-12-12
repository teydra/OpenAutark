// Control for the DST move: the same one-column drag from Saturday back to Friday (no clock change).
import { chromium } from 'playwright';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
for (const name of ['own', 'fc', 'ec']) {
  for (const dir of [-1, 1]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Vienna', locale: 'en-GB' });
    const page = await context.newPage();
    const lines = [];
    page.on('console', (m) => { if (m.text().startsWith('[spike]')) lines.push(m.text().slice(8)); });
    await page.goto(`http://127.0.0.1:8793/${name}.html?view=week&dst=1&date=2027-03-22`);
    await sleep(900);
    const boxes = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector('.sh-body'), NodeFilter.SHOW_TEXT);
      const out = {};
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        for (const title of ['Before change', 'Night shift']) {
          if (!n.textContent.includes(title)) continue;
          let el = n.parentElement;
          while (el && getComputedStyle(el).position !== 'absolute' && !el.classList.contains('ec-event')) el = el.parentElement;
          const r = el.getBoundingClientRect();
          out[title] = { x: r.x, y: r.y, w: r.width };
        }
      }
      return out;
    });
    const b = boxes['Before change'], col = boxes['Night shift'].x - b.x;
    const x = b.x + b.w / 2, y = b.y + 6;
    await page.mouse.move(x, y); await page.mouse.down();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(x + (dir * col * i) / 12, y); await sleep(20); }
    await page.mouse.up(); await sleep(400);
    console.log(`${name} ${dir < 0 ? 'Sat→Fri' : 'Sat→Sun'}: ${lines.at(-1) ?? '(no reaction)'}`);
    await context.close();
  }
}
await browser.close();
