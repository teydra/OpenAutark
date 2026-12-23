// 2.1.189 (owner, "Step 17 minutes": working or stuck?): a step that waits says what it waits for and since when, in
// words a person understands – in the real window, over the scripted fake engine (WORKFORCE_FAKE_ENGINE=1):
//  1. a command in the background with a why, waited on: the chat's live line, the Activity page; the wait ends, the
//     line goes, and the command's end wakes the agent with nobody writing;
//  2. the same without a why: the words come from the command, never its bare id;
//  3. a command that ran in the turn moves to the background: the turn ends, the command runs on, its end wakes the agent;
//  4. a part whose turn is over waits for its command: its row (closed and opened), its column on the Activity page and its
//     page say for what and since when.
// "Reads" means what is really visible: seen() below keeps only letters whose place on screen is not cut, hidden or
// outside the window. What a look finds wrong is collected and fails the test at its end, so one run shows all of it with
// all pictures; a missing line or a wake that never comes fails at once.
// Clocks are matched by shape only (the runner's zone and 12/24 h do not matter).
// Run: node --test --import ./test/ui/lib/env.mjs test/ui/wait-line-window.test.mjs (SCREENSHOTS=<dir> keeps the pictures).

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/** A command's id, or the words from before 2.1.189: neither tells a person anything. */
const BARE = /\b(?:bg|run)_[0-9a-f]{8}\b|\bWait for command\b/i;
const SINCE = /since \d{1,2}[:.]\d{2}/;
const WAITED = /^waiting (?:<1|\d+) min\b/;
/** In a chat narrower than 600 px (live-bar.css) the words before it say "Waiting" already: the time alone. */
const NARROW_WAITED = /^(?:<1|\d+) min$/;
const TOTAL = /(?:<1|\d+) min total$/;
const WIDE = [1280, 820, 'pc'];
const SIZES = [WIDE, [640, 480, '640x480'], [390, 844, 'phone']];
const PHONE = SIZES[2];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const exec = (args) => `[[tool:shell.exec ${JSON.stringify(args)}]]`;
/** An agents.split directive; the parts' own directives are escaped, so the parent does not run them. */
const splitCall = (goal, parts) => `[[tool:agents.split ${JSON.stringify({ goal, parts }).split('[[').join('\\u005b\\u005b').split(']]').join('\\u005d\\u005d')}]]`;

/** Reads until `check` holds; after `ms` it fails with `label` and what it read last. */
async function until(read, check, label, ms = 30_000) {
  const end = Date.now() + ms;
  for (let last; ;) {
    last = await read();
    if (check(last)) return last;
    if (Date.now() > end) assert.fail(`${label} – not within ${ms / 1000} s (last: ${JSON.stringify(last)?.slice(0, 600)})`);
    await pause(400);
  }
}

/** In the page: the text of the first `selector` as a person sees it – no letter that is hidden, cut or off screen. */
function seen(selector) {
  const el = document.querySelector(selector);
  if (!el) return null;
  let out = '';
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const clips = [];
    let hidden = false;
    for (let up = node.parentElement; up; up = up.parentElement) {
      const css = getComputedStyle(up);
      if (css.visibility !== 'visible' && up === node.parentElement) hidden = true;
      if (css.display === 'none' || Number(css.opacity) < 0.1) hidden = true;
      if (css.overflowX === 'visible' && css.overflowY === 'visible') continue;
      const box = up.getBoundingClientRect();
      const dots = css.textOverflow === 'ellipsis' && up.scrollWidth > up.clientWidth ? parseFloat(css.fontSize) : 0; // the room of "…"
      clips.push({ left: box.left, right: box.right - dots, top: box.top, bottom: box.bottom });
    }
    if (hidden) continue;
    clips.push({ left: 0, right: innerWidth, top: 0, bottom: innerHeight });
    for (let i = 0; i < node.data.length; i++) {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rect = range.getClientRects()[0];
      if (!rect) continue;
      if (/\s/.test(node.data[i])) { out += ' '; continue; } // the space at a line's end has no width
      if (!rect.width || !rect.height) continue;
      const y = (rect.top + rect.bottom) / 2;
      if (clips.every((c) => rect.left >= c.left - 0.5 && rect.right <= c.right + 0.5 && y > c.top && y < c.bottom)) out += node.data[i];
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** In the page: boxes wider than their place, texts over each other, fixed texts cut (as splits-window.test.mjs looks). */
function layoutProblems() {
  const out = [];
  const shown = (el) => el.getClientRects().length > 0;
  const place = (r) => `${Math.round(r.left)}–${Math.round(r.right)}`;
  for (const sel of ['html', '.shell', '.mobile-shell', '.message-scroller', '.agent-scroll', '.agent-column', '.live-bar', '.live-bar-parts']) {
    for (const el of document.querySelectorAll(sel)) if (shown(el) && el.scrollWidth > el.clientWidth + 1) out.push(`${sel} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})`);
  }
  for (const sel of ['.live-bar', '.activity-now', '.composer']) {
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (shown(el) && (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5)) out.push(`${sel} is not wholly on screen (${place(r)}, ${Math.round(r.top)}–${Math.round(r.bottom)} in ${innerWidth}×${innerHeight})`);
    }
  }
  for (const line of document.querySelectorAll('.live-bar-row, .live-bar-line, .activity-now, .split-row-head')) {
    if (!shown(line)) continue;
    const box = line.getBoundingClientRect();
    const kids = [...line.children].filter((kid) => kid.getBoundingClientRect().width > 0);
    kids.forEach((kid, index) => {
      const r = kid.getBoundingClientRect();
      const name = kid.className || kid.tagName;
      if (r.left < box.left - 0.5 || r.right > box.right + 0.5) out.push(`${name} sticks out of ${line.className} (${place(r)} in ${place(box)})`);
      const next = kids[index + 1]?.getBoundingClientRect();
      if (next && next.top < r.bottom - 0.5 && r.right > next.left + 0.5) out.push(`${name} overlaps ${kids[index + 1].className || kids[index + 1].tagName} in ${line.className}`);
    });
  }
  for (const el of document.querySelectorAll('.live-bar-time, .activity-now > time, .split-row-time')) {
    if (shown(el) && el.scrollWidth > el.clientWidth + 1) out.push(`${el.className || el.tagName} cut: "${el.textContent}"`);
  }
  return out;
}

test('a waiting step says what it waits for and since when; a long wait lets its agent go', { timeout: 900_000, skip: process.platform === 'win32' && 'its commands (sh, sleep) are for Linux and macOS' }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-wait-line-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  let page;
  t.after(async () => {
    if (page && !t.passed) await page.screenshot({ path: path.join(shots, 'wait-99-at-the-end.png'), timeout: 10_000 }).catch(() => undefined);
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = async ([width, height]) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => {
      const [win] = BrowserWindow.getAllWindows();
      win.setMinimumSize(320, 480);
      win.setSize(w, h);
    }, [width, height]);
    await page.waitForTimeout(800);
  };
  await size(WIDE);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');

  // ---- what is wrong with a look, collected: [what, where]
  const problems = [];
  const expect = (ok, what) => { if (!ok) problems.push(what); };
  /** `check` in light and dark at each size, with a picture each; leaves the window at PC size, light. */
  const looks = async (name, sizes, check) => {
    for (const one of sizes) {
      await size(one);
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(300);
        const where = `${name}, ${one[2]}, ${scheme}`;
        try { await check(one, where); } catch (error) { problems.push(`${where}: ${String(error.message ?? error).split('\n')[0]}`); }
        await page.screenshot({ path: path.join(shots, `${name}-${one[2]}-${scheme}.png`) });
        for (const problem of await page.evaluate(layoutProblems)) problems.push(`${where}: ${problem}`);
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await size(WIDE);
  };
  const go = async (hash, ready) => {
    await page.evaluate((to) => { location.hash = to; }, hash);
    await page.locator(ready).first().waitFor({ timeout: 20_000 });
  };
  const openChat = (chat) => go(`#/chat/${chat.id}`, '.message-scroller');
  const openActivity = () => go(`#/team/${encodeURIComponent(manager.id)}/activity`, '.agent-activity .activity-now');

  // ---- the runtime's side: only to know when, never as the proof of what a person reads
  const newChat = (title) => rpc.call('chats.create', { title, agentIds: [manager.id] });
  const send = (chat, body) => rpc.call('messages.send', { conversationId: chat.id, body });
  const runsOf = async (chat) => (await rpc.call('agents.runs', { id: manager.id, limit: 50 })).filter((run) => run.conversationId === chat.id && !run.splitId);
  const results = async (run) => (await rpc.call('runs.items', { runId: run.id })).filter((item) => item.kind === 'tool_result').map((item) => String(item.data?.preview ?? ''));
  const wakesOf = async (chat) => (await runsOf(chat)).filter((run) => run.trigger === 'schedule');
  /** The id a command got: `pattern` in a step's result of this chat's runs. */
  const commandId = async (chat, pattern, label, ms) => (await until(async () => {
    for (const run of await runsOf(chat)) for (const text of await results(run)) { const id = pattern.exec(text)?.[1]; if (id) return { id, run }; }
    return undefined;
  }, Boolean, label, ms));
  const quiet = (chat, label, ms = 30_000) => until(() => runsOf(chat), (runs) => runs.length > 0 && runs.every((run) => run.status === 'done'), label, ms);
  /** The command's end wakes the agent: one new turn nobody wrote for, and the Activity page shows it. */
  const woken = async (chat, label, ms) => {
    const [run] = await until(() => wakesOf(chat), (runs) => runs.length > 0 && runs[0].status === 'done', label, ms);
    await openActivity();
    const start = page.locator(`li.log-turn[data-run-id="${run.id}"] .log-system-text`);
    await start.waitFor({ timeout: 15_000 });
    assert.match(await start.innerText(), /^Schedule\b/, 'the Activity page shows the new turn as one that began by itself');
  };

  // ---- what a person reads
  const LINE = '.live-bar-line';
  const waitingLine = async (label) => {
    await page.locator(`${LINE} .live-bar-dot.waiting`).waitFor({ timeout: 25_000 }).catch(() => assert.fail(`${label}: no line with the waiting ring above the composer within 25 s`));
  };
  /** The live line of a wait. `words`: the whole line; `least`: how much of it a narrow window must still show. */
  const checkLine = (words, least) => async ([width], where) => {
    await page.locator('.live-bar-dot.waiting').waitFor({ timeout: 5_000 });
    const text = await page.evaluate(seen, '.live-bar-text');
    const time = await page.evaluate(seen, '.live-bar-time');
    const title = await page.locator(LINE).getAttribute('title');
    t.diagnostic(`${where}: "${text}" | "${time}"`);
    if (width === WIDE[0]) {
      expect(text === words, `${where}: the line reads "${text}", not "${words}"`);
      expect(TOTAL.test(time ?? ''), `${where}: the whole time is missing: "${time}"`);
    } else expect(words.startsWith(text || '?') && text.length >= least.length, `${where}: too little of the words is visible: "${text}" of "${words}" (at least "${least}")`);
    const narrow = await page.locator('.chat-column').evaluate((el) => el.clientWidth < 600);
    expect(narrow === (width < 600), `${where}: the chat column is ${narrow ? 'narrow' : 'wide'} here`);
    expect((narrow ? NARROW_WAITED : WAITED).test(time ?? ''), `${where}: how long it waits is not visible, or more than that: "${time}"`);
    expect((title ?? '').includes(words) && /Waiting for (?:<1|\d+) min · working (?:<1|\d+) min in all/.test(title ?? ''), `${where}: the title lacks the words or both times: "${title}"`);
    const all = await page.locator('.live-bar').innerText();
    expect(!BARE.test(`${all}\n${title}`), `${where}: a bare id or the old words: "${all}" / "${title}"`);
    const ring = await page.locator('.live-bar-dot.waiting').evaluate((el) => { const css = getComputedStyle(el); return { animation: css.animationName, moving: el.getAnimations().length, border: parseFloat(css.borderTopWidth), fill: css.backgroundColor, width: el.getBoundingClientRect().width }; });
    expect(ring.animation === 'none' && ring.moving === 0 && ring.border >= 1 && ring.fill === 'rgba(0, 0, 0, 0)' && ring.width >= 6, `${where}: not a still ring: ${JSON.stringify(ring)}`);
    const stop = page.locator('.live-bar').getByRole('button', { name: /^Stop \S/ });
    expect(await stop.count() === 1 && await stop.isVisible(), `${where}: no Stop with a name in the line`);
    if (await stop.count() !== 1) return;
    // The mark itself, on the element that draws it: on a phone it was hidden together with the word, and the square stood empty.
    const mark = await stop.locator('.icon').evaluate((el) => { const css = getComputedStyle(el); const box = el.getBoundingClientRect(); return { display: css.display, mask: css.maskImage, width: box.width, height: box.height }; }).catch(() => undefined);
    expect(mark && mark.display !== 'none' && mark.width >= 10 && mark.height >= 10 && /stop-circle/.test(mark.mask), `${where}: Stop shows no mark: ${JSON.stringify(mark)}`);
    if (narrow) { // a square as high as the row: 34 px for a finger, 28 px for a mouse (this window has one at 390 px too)
      const box = await stop.boundingBox();
      const side = await page.evaluate(() => (matchMedia('(pointer: coarse)').matches ? 34 : 28));
      expect(box && Math.abs(box.width - side) <= 0.5 && Math.abs(box.height - side) <= 0.5, `${where}: Stop is no square of ${side} px: ${JSON.stringify(box)}`);
      expect(await page.evaluate(seen, '.live-bar .stop-run') === '', `${where}: the word Stop takes the room of the words`);
    }
    if (width === WIDE[0]) expect(await page.evaluate(seen, '.live-bar .stop-run') === 'Stop', `${where}: the word Stop is not visible`);
  };
  const checkNow = (words, least) => async ([width], where) => {
    const text = await page.evaluate(seen, '.activity-now .activity-doing');
    const since = await page.evaluate(seen, '.activity-now time');
    t.diagnostic(`${where}: "${text}" | "${since}"`);
    if (width === WIDE[0]) expect(text === words, `${where}: the page says "${text}", not "${words}"`);
    else expect(words.startsWith(text || '?') && text.length >= least.length, `${where}: too little of the words is visible: "${text}" of "${words}" (at least "${least}")`);
    expect(SINCE.test(since ?? ''), `${where}: since when is not visible: "${since}"`);
    const icon = await page.locator('.activity-now > .icon').first().evaluate((el) => ({ style: el.getAttribute('style') ?? '', width: el.getBoundingClientRect().width })).catch(() => undefined);
    expect(icon && /hourglass-simple/.test(icon.style) && icon.width >= 8, `${where}: no hourglass beside it: ${JSON.stringify(icon)}`);
    expect(!BARE.test(await page.locator('.activity-now').innerText()), `${where}: a bare id or the old words`);
  };
  /** The step's own row in the Activity page's log (loaded a moment after the page): "Waiting for …" while it waits, "Waited for …" after. */
  const checkStep = async (words, label) => {
    const read = () => page.locator('.log-steps .run-item-head').evaluateAll((heads) => heads.map((head) => [head.querySelector('.run-item-verb'), head.querySelector('.run-item-target')].map((el) => el?.textContent?.trim() ?? '').join(' ').trim()));
    let rows = await read();
    for (const end = Date.now() + 15_000; !rows.includes(words) && Date.now() < end; rows = await read()) await pause(300);
    expect(rows.includes(words), `${label}: no step "${words}" in the log: ${JSON.stringify(rows.slice(-6))}`);
  };
  const barGone = (label, ms) => page.locator('.live-bar').waitFor({ state: 'detached', timeout: ms }).catch(() => assert.fail(`${label}: the line above the composer is still there after ${ms / 1000} s`));

  // ---- 1. A command with a why, waited on. The wait ends well before the command: only then its end wakes the agent.
  const login = await newChat('Login fix');
  await openChat(login);
  assert.equal(await page.locator('.live-bar').count(), 0, 'nobody works: no line');
  await send(login, `Start the checks. ${exec({ command: 'sleep 125 && echo ok', background: true, why: 'Waits for the checks of the login fix' })}`);
  const first = await commandId(login, /Started in the background as (bg_[0-9a-f]{8})/, 'the command starts in the background');
  const startedAt = Date.now();
  await quiet(login, 'the turn that started the command ends');
  await send(login, `Wait a little. ${exec({ wait: first.id, seconds: 75 })}`);
  await waitingLine('a wait with a why');
  const loginWords = 'Waiting for the checks of the login fix';
  await looks('wait-01-line', SIZES, checkLine(loginWords, 'Waiting for the c'));
  await openActivity();
  await checkStep(loginWords, 'while it waits');
  await checkStep('Started a wait for the checks of the login fix', 'the turn that left the command in the background');
  await looks('wait-02-activity', SIZES, checkNow(loginWords, 'Waiting for the checks'));
  await openChat(login);
  assert.equal(await page.locator('.live-bar-dot.waiting').count(), 1, `the wait lasts for all looks (${Math.round((Date.now() - startedAt) / 1000)} s after the command began; the runner was too slow if not)`);
  await barGone('the wait is over', 90_000);
  await quiet(login, 'the turn that waited ends');
  assert.equal((await wakesOf(login)).length, 0, 'the command still runs when the wait is over (else the next step proves nothing)');
  await openActivity();
  await page.locator('.activity-now', { hasText: 'Not working right now.' }).waitFor({ timeout: 10_000 });
  await checkStep('Waited for the checks of the login fix', 'after the wait');
  await woken(login, 'the end of the command wakes the agent, with no message from anyone', 120_000);

  // ---- 2. Without a why the words come from the command.
  const script = path.join(profile, 'check-login.sh');
  await writeFile(script, 'sleep 50\necho ok\n');
  const plain = await newChat('Login check');
  await openChat(plain);
  await send(plain, `Start the script. ${exec({ command: `sh "${script}"`, background: true })}`);
  const second = await commandId(plain, /Started in the background as (bg_[0-9a-f]{8})/, 'the script starts in the background');
  await quiet(plain, 'the turn that started the script ends');
  await send(plain, `Wait for it. ${exec({ wait: second.id, seconds: 120 })}`);
  await waitingLine('a wait without a why');
  const scriptWords = 'Waiting for the script check-login.sh';
  await looks('wait-03-no-why', [WIDE, PHONE], checkLine(scriptWords, 'Waiting for the s'));
  await openActivity();
  await checkStep(scriptWords, 'while it waits without a why');
  await looks('wait-04-no-why-activity', [WIDE], checkNow(scriptWords, scriptWords));
  await openChat(plain);
  await barGone('the script ended', 90_000); // the wait would last 120 s: the line goes with the command, not with the clock

  // ---- 3. A command that runs in the turn moves to the background. As a reading command it is held after 15 s
  // (command-kinds.ts); the pause after it keeps the turn alive until the line that moves it is there.
  const move = await newChat('Long read');
  await openChat(move);
  await send(move, `Read it. ${exec({ command: 'echo "$(sleep 80)done"' })} ${exec({ command: 'sleep 25' })}`);
  const held = await commandId(move, /\{wait: "(run_[0-9a-f]{8})"/, 'the reading command goes on past its first 15 s and gets an id', 45_000);
  await send(move, `Go on without it. ${exec({ wait: held.id, background: true })}`);
  await waitingLine('a pause of the turn itself');
  await looks('wait-05-pause', [WIDE], checkLine('Waiting for a pause of 25 s', 'Waiting for a pause'));
  await until(() => results(held.run), (texts) => texts.some((text) => text.includes(`runs on in the background as ${held.id}`)), 'the same turn moves the command to the background', 60_000);
  await barGone('the command moved to the background', 15_000);
  await quiet(move, 'the turn ends right after the move');
  assert.equal((await wakesOf(move)).length, 0, 'the turn is over while the command still runs');
  await woken(move, 'the end of the moved command wakes the agent', 120_000);

  // ---- 4. A part whose turn is over waits for its command. A second part works on, so the chat keeps its line and list.
  const parted = await newChat('App update');
  const GOAL = 'Update the app';
  await openChat(parted);
  await send(parted, `Split it. ${splitCall(GOAL, [
    { title: 'Fetch the app', brief: exec({ command: 'sleep 120 && echo ready', background: true, why: 'Waits for the new version of the app' }), context: 'brief' },
    { title: 'Write the notes', brief: 'Write the notes.\n[[hang:bash]]', context: 'brief' },
  ])}`);
  const group = async () => (await rpc.call('splits.list', { agentId: manager.id })).find((one) => one.goal === GOAL);
  /** A part's runs: how many, and the newest (`agents.runs` lists only an agent's own turns). */
  const partNow = async (id) => { const { split } = await rpc.call('splits.get', { id }); return { runs: split.runs ?? 0, run: split.run }; };
  const parts = await until(group, (one) => one?.splits[0]?.status === 'queued' && one.splits[0].run && one.splits[1]?.status === 'running', 'part 1 ended its turn and waits, part 2 works', 60_000);
  const item = page.locator('.live-bar-item', { has: page.locator('.live-bar-text', { hasText: 'Write the notes' }) });
  await item.waitFor({ timeout: 20_000 });
  const works = await item.locator('.live-bar-dot').evaluate((el) => ({ waiting: el.classList.contains('waiting'), animation: getComputedStyle(el).animationName, still: matchMedia('(prefers-reduced-motion: reduce)').matches }));
  expect(!works.waiting && (works.still || works.animation !== 'none'), `a part that works looks like one that waits: ${JSON.stringify(works)}`);
  const PART = /^Waiting for the new version of the app, since \d{1,2}[:.]\d{2}/;
  const row = item.locator('.live-bar-parts .split-row').nth(0);
  await looks('wait-06-part', SIZES, async (_size, where) => {
    if (await item.locator('.live-bar-caret').getAttribute('aria-expanded') !== 'true') await item.locator('.live-bar-caret').click();
    const head = row.locator('.split-row-head');
    await head.waitFor({ timeout: 10_000 });
    /** The line under the row, as a person sees it: the whole sentence, not one letter cut. */
    const under = async () => {
      const note = row.locator('.split-row-waits');
      await note.waitFor({ timeout: 10_000 });
      await note.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const text = await page.evaluate(seen, '.live-bar-parts .split-row .split-row-waits');
      expect(PART.test(text ?? '') && text === (await note.innerText()).replace(/\s+/g, ' ').trim(), `${where}: under the row stands "${text}"`);
      return text;
    };
    if (await head.getAttribute('aria-expanded') === 'true') await head.click();
    await row.locator('.split-row-body').waitFor({ state: 'detached', timeout: 10_000 });
    const text = await under(); // closed: nobody clicked the row
    const title = await head.getAttribute('title');
    t.diagnostic(`${where}: "${text}"`);
    expect(/ – Waiting for the new version of the app, since /.test(title ?? ''), `${where}: the closed row's title: "${title}"`);
    await page.screenshot({ path: path.join(shots, `${where.replaceAll(', ', '-')}-closed.png`) });
    await head.click();
    await row.locator('.split-row-body').waitFor({ timeout: 10_000 });
    expect(await under() === text, `${where}: the opened row says something else than the closed one`);
    expect((await row.innerText()).split('Waiting for the new version of the app, since').length === 2, `${where}: the opened row says it more than once`);
    expect(!BARE.test(`${text}\n${title}`), `${where}: a bare id or the old words: "${text}"`);
    const icon = await row.locator('.split-row-head .split-icon').getAttribute('class');
    expect(/\bwaiting\b/.test(icon ?? ''), `${where}: the row's icon is not the waiting one: ${icon}`);
  });
  /** While its command runs, the part's own step says that the wait started, nowhere that it is over. */
  const stillWaits = async (where) => {
    const all = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    expect(all.includes('Started a wait for the new version of the app') && !all.includes('Waited for the new version'), `${where}: the part's step does not say that its wait only started: "${/.{0,60}the new version of the app.{0,20}/g[Symbol.match](all)?.join(' | ')}"`);
  };
  // The Activity page shows the parts as columns from the start: the sentence stands in part 1's newest column, once.
  await openActivity();
  await looks('wait-07-part-column', [WIDE, PHONE], async (_size, where) => {
    const notes = page.locator('.split-lane .split-lane-waits');
    await notes.first().waitFor({ timeout: 10_000 });
    expect(await notes.count() === 1, `${where}: ${await notes.count()} columns say what part 1 waits for, not one`);
    await notes.first().evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    const text = await page.evaluate(seen, '.split-lane .split-lane-waits');
    t.diagnostic(`${where}: "${text}"`);
    expect(PART.test(text ?? ''), `${where}: the part's column reads "${text}"`);
    await stillWaits(where);
  });
  await go(`#/team/${encodeURIComponent(manager.id)}/split/${encodeURIComponent(parts.splits[0].id)}`, '.split-facts .split-fact-why');
  await looks('wait-08-part-page', [WIDE, PHONE], async (_size, where) => {
    await page.locator('.split-fact-why').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const text = await page.evaluate(seen, '.split-fact-why');
    const status = await page.evaluate(seen, '.split-facts dd');
    expect(status === 'Waiting', `${where}: a part that ran and waits for its command has the status "${status}"`);
    expect(PART.test(text ?? ''), `${where}: the part's page reads "${text}"`);
    await stillWaits(where);
  });
  t.diagnostic(`problems so far: ${JSON.stringify(problems, null, 1)}`); // a later assertion must not hide what the looks found
  assert.equal((await partNow(parts.splits[0].id)).runs, 1, 'part 1 still waits after all looks (else they were too slow)');
  await until(() => partNow(parts.splits[0].id), (part) => part.runs > 1, 'the end of its command brings part 1 back', 150_000);
  // The scripted engine answers with what it was given. It is given the brief again too and so starts the command anew: the
  // part never gets "done" here, a real model goes on instead (test/unit/splits/part-commands.test.ts has that end).
  await until(async () => {
    const { run } = await partNow(parts.splits[0].id);
    return Boolean(run) && JSON.stringify(await rpc.call('runs.items', { runId: run.id })).includes('ended – exit 0');
  }, Boolean, 'part 1 goes on with the end of its command in its input', 60_000);
  await rpc.call('splits.stop', { groupId: parts.id });

  const relevant = errors.filter((error) => !/Autofill|DevTools|Electron Security Warning/i.test(error));
  assert.deepEqual({ problems, errors: relevant }, { problems: [], errors: [] }, 'every look shows what it should, with no renderer errors');
});
