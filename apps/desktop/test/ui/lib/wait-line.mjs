// Owns: what the two window tests of a waiting step share (wait-line-window.test.mjs, wait-line-go-window.test.mjs): the
// app over the scripted fake engine (WORKFORCE_FAKE_ENGINE=1) on a fresh profile, and the looks at what a person reads.
// "Reads" means what is really visible: seen() below keeps only letters whose place on screen is not cut, hidden or
// outside the window. What a look finds wrong is collected in `problems` and fails the test at its end, so one run shows
// all of it with all pictures; a missing line or a wake that never comes fails at once.
// Clocks are matched by shape only (the runner's zone and 12/24 h do not matter).
// Never: a test of its own.

import { testNetworkEnv } from '../../../scripts/test-network-env.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/** A command's id, or the words from before 2.1.189: neither tells a person anything. */
export const BARE = /\b(?:bg|run)_[0-9a-f]{8}\b|\bWait for command\b/i;
export const SINCE = /since \d{1,2}[:.]\d{2}/;
export const WAITED = /^waiting (?:<1|\d+) min\b/;
/** In a chat narrower than 600 px (live-bar.css) the words before it say "Waiting" already: the time alone. */
export const NARROW_WAITED = /^(?:<1|\d+) min$/;
export const TOTAL = /(?:<1|\d+) min total$/;
export const WIDE = [1280, 820, 'pc'];
export const SIZES = [WIDE, [640, 480, '640x480'], [390, 844, 'phone']];
export const PHONE = SIZES[2];

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const exec = (args) => `[[tool:shell.exec ${JSON.stringify(args)}]]`;
/** Reads until `check` holds; after `ms` it fails with `label` and what it read last. */
export async function until(read, check, label, ms = 30_000) {
  const end = Date.now() + ms;
  for (let last; ;) {
    last = await read();
    if (check(last)) return last;
    if (Date.now() > end) assert.fail(`${label} – not within ${ms / 1000} s (last: ${JSON.stringify(last)?.slice(0, 600)})`);
    await pause(400);
  }
}

/** In the page: the text of the first `selector` as a person sees it – no letter that is hidden, cut or off screen. */
export function seen(selector) {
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

/** Starts the app on a fresh profile with a window at PC size; `atEnd` names the picture of a failed run. */
export async function openWaitWindow(t, atEnd) {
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
    if (page && !t.passed) await page.screenshot({ path: path.join(shots, atEnd), timeout: 10_000 }).catch(() => undefined);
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
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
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

  return {
    profile, shots, page, rpc, manager, errors, problems, expect, looks, go, openChat, openActivity, newChat, send, results, wakesOf,
    commandId, quiet, woken, waitingLine, checkLine, checkNow, checkStep, barGone,
  };
}
