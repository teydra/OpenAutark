// Throwaway: the phone page's cold start without its PC, before and after, on one machine and taking turns.
//   node measure.mjs <apps/desktop before> <apps/desktop after> <out folder> [rounds]
// Each state has its own built page, server and profile, filled with the same rows. All times in ms since the page's start.
import { mkdirSync, mkdtempSync, rmSync, appendFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [beforeDir, afterDir, outDir, roundsText = '7'] = process.argv.slice(2);
const rounds = Number(roundsText);
mkdirSync(outDir, { recursive: true });
const lib = (dir) => import(pathToFileURL(path.resolve(dir, 'test/ui/lib/phone-page.mjs')).href);
const states = [['before', await lib(beforeDir)], ['after', await lib(afterDir)]];
const { TODAY, TENFOLD } = states[1][1];

/** When the tapped chat's newest line was drawn: two frames after it stood in the page. */
// The phone opens chat 7 in every run. Observe its line directly: the two MutationObservers can run in either order.
const paint = () => {
  let asked = false;
  new MutationObserver(() => {
    if (asked || !document.querySelector('.message-scroller [data-message-id="msg_zz_7"]')) return;
    asked = true;
    requestAnimationFrame(() => requestAnimationFrame(() => { window.phonePainted = Math.round(performance.now()); }));
  }).observe(document, { childList: true, subtree: true });
};
const sorted = (list) => list.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
const at = (list, part) => { const s = sorted(list); return s.length ? s[Math.min(s.length - 1, Math.round((s.length - 1) * part))] : null; };
const spread = (list) => sorted(list).length ? `${at(list, 0.5)} (${at(list, 0)}–${at(list, 1)})${sorted(list).length < list.length ? ` [${list.length - sorted(list).length} without]` : ''}` : 'never';
const log = (text) => { console.log(text); appendFileSync(path.join(outDir, 'numbers.md'), `${text}\n`); };

const hasRows = (page) => page.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('workforce-pwa', 1);
  req.onerror = () => resolve(false);
  req.onsuccess = () => { const ask = req.result.transaction('kv').objectStore('kv').get('first:list'); ask.onsuccess = () => { req.result.close(); resolve(ask.result !== undefined); }; };
}));

async function start(kit, origin, profile, options, rest) {
  const phone = await kit.startPhone(origin, profile, { ...options, also: paint });
  try {
    await phone.page.waitForFunction(() => window.phonePainted !== undefined, undefined, { timeout: 45_000 }).catch(() => undefined);
    await phone.page.waitForTimeout(rest);
    const marks = await phone.marks();
    const painted = await phone.page.evaluate(() => window.phonePainted);
    return {
      frame: marks.frame, list: marks.list, tap: marks.tap, line: marks.line, painted, shown: marks.shown,
      fromTap: painted - marks.tap, block: Math.max(0, ...marks.long.map(([, d]) => d)),
      spinner: marks.spinnerFrom === undefined ? 0 : (marks.spinnerTo ?? painted) - marks.spinnerFrom, errors: phone.errors.slice(0, 2),
      reads: marks.reads.slice(0, 12), page: phone,
    };
  } catch (error) { return { errors: [String(error)], page: phone }; }
}

/** What the person saw at these moments of one start: the last frame the browser had drawn by then. */
async function film(kit, origin, profile, name, moments) {
  const phone = await kit.startPhone(origin, profile, { at: 'list', slow: 4, also: paint });
  const frames = [];
  try {
    const cdp = await phone.context.newCDPSession(phone.page);
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => { frames.push([metadata.timestamp * 1000, data]); cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined); });
    await cdp.send('Page.startScreencast', { format: 'png' });
    await phone.page.waitForTimeout(Math.max(...moments) + 1_500);
    const zero = await phone.page.evaluate(() => performance.timeOrigin);
    for (const moment of moments) {
      const seen = frames.filter(([when]) => when - zero <= moment).at(-1);
      if (seen) writeFileSync(path.join(outDir, `${name}-at-${moment}ms.png`), Buffer.from(seen[1], 'base64'));
      log(`- picture ${name}, ${moment} ms after the start (cpu/4): ${seen ? `frame drawn at ${Math.round(seen[0] - zero)} ms` : 'nothing drawn yet'}`);
    }
    await phone.page.screenshot({ path: path.join(outDir, `${name}-end.png`), timeout: 60_000 });
  } catch (error) { log(`- picture ${name}: ${error}`); } finally { await phone.context.close(); }
}

const all = [];
for (const [name, size, rest] of [['small', TODAY, 700], ['large', TENFOLD, 2_500]]) {
  log(`\n## ${name} history: ${size.chats} chats, ${size.lines} lines, ${size.tasks} tasks\n`);
  const kits = [];
  for (const [label, kit] of states) {
    const web = await kit.serveInterface();
    const profile = mkdtempSync(path.join(tmpdir(), `phone-${label}-`));
    const from = Date.now();
    await kit.fillStore(web.origin, profile, size);
    const filled = Date.now() - from;
    // The first start with a store that a version before left: the new state has no first rows yet.
    const first = await start(kit, web.origin, profile, { at: 'list' }, 1_000);
    let rows = false;
    for (let i = 0; label === 'after' && !rows && i < 120; i += 1) { await first.page.page.waitForTimeout(500); rows = await hasRows(first.page.page); }
    await first.page.context.close();
    log(`- ${label}: filled in ${filled} ms; first start after an update: list ${first.list}, line drawn ${first.painted}, ${first.fromTap} after the tap, errors ${JSON.stringify(first.errors)}${label === 'after' ? `; rows for the next start written: ${rows}` : ''}`);
    if (label === 'after' && !rows) process.exitCode = 1;
    kits.push({ label, kit, web, profile });
  }
  const runs = [];
  const missed = new Set();
  for (let round = 0; round < rounds; round += 1) for (const slow of [1, 4]) for (const way of ['list', 'link']) {
    for (const { label, kit, web, profile } of round % 2 ? [...kits].reverse() : kits) {
      const key = label + slow + way;
      if (missed.has(key)) continue;
      const { page, ...run } = await start(kit, web.origin, profile, { at: way, slow }, slow * rest);
      await page.context.close();
      runs.push({ name, label, round, slow, way, ...run });
      if (!Number.isFinite(run.painted) || (way === 'list' && !Number.isFinite(run.fromTap))) {
        missed.add(key);
        log(`- No usable time for ${key}: ${JSON.stringify(run)}. Not repeating this case.`);
        process.exitCode = 1;
      }
    }
  }
  all.push(...runs);
  log(`\n${rounds} rounds taking turns; median (least–most), ms\n\n| start | what | before | after |\n|---|---|---|---|`);
  for (const slow of [1, 4]) for (const way of ['list', 'link']) {
    const of = (label, key) => spread(runs.filter((run) => run.label === label && run.slow === slow && run.way === way).map((run) => run[key]));
    const what = way === 'list' ? [['list', 'the chat list stands there'], ['fromTap', 'from the tap to the chat\'s newest line drawn'], ['painted', 'from the start to that line']] : [['painted', 'from the start to the opened chat\'s newest line drawn']];
    for (const [key, text] of [...what, ['spinner', 'loading sign for'], ['shown', 'lines at once'], ['block', 'longest block']]) log(`| ${way === 'list' ? 'app opened, chat tapped' : 'opened at the chat'}, cpu/${slow} | ${text} | ${of('before', key)} | ${of('after', key)} |`);
  }
  const wrong = runs.filter((run) => run.errors.length);
  if (wrong.length) process.exitCode = 1;
  log(`\nerrors in ${wrong.length} of ${runs.length} starts${wrong.length ? `: ${JSON.stringify(wrong[0].errors)}` : ''}\n`);
  for (const { label, kit, web, profile } of kits) {
    await film(kit, web.origin, profile, `${name}-${label}`, [500, 1_500]);
    await web.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
  writeFileSync(path.join(outDir, 'runs.json'), JSON.stringify(all));
}
