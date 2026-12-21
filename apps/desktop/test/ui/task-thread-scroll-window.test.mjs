// Electron window check of 2.1.88 (Stanislaus, 21.12.2026, 0.3.74 on his phone: "a task: scrolling up jitters 5–10 px
// back and forth, and once at the top it jumped straight back down") at phone width with touch emulation and the fake
// engine in an isolated profile: a long task thread (seeded lines) gets new lines and the agent's answers while a finger
// scrolls up from the newest line to the start in slow drags and flings. A chat renamed every 80 ms draws the list again as
// often as a phone does (its local store renews the chat list for every synced page). Every frame records the list's scrollTop:
//   * a slow drag from the newest line moves the list up – the stick to the newest line does not pull it back;
//   * while a finger drags upwards the list never moves back towards the newest line (no back and forth);
//   * once at the top it stays there while lines keep arriving below – no jump back down;
//   * the trace and a screenshot go to SCREENSHOTS=<dir> when set (trace.json).
// Touches go through the DevTools protocol (Input.dispatchTouchEvent) with touch emulation on.
// Run: npm run build && node --test test/ui/task-thread-scroll-window.test.mjs

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const LINES = 160;

/** A seeded line's words: some short, some a few paragraphs, so the rows differ in height. */
function words(i) {
  const base = `Step ${i}: checked the invoice list and the bank export for the December run.`;
  if (i % 7 === 0) return `${base}\n\n- first point of ${i}\n- second point\n- third point with a longer sentence that wraps on a phone`;
  if (i % 3 === 0) return `${base} ${'The totals match the ledger and the open items are listed below. '.repeat(3)}`;
  return base;
}

test('phone: a long task thread scrolls up with the finger only and stays at its top while lines arrive', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-task-scroll-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const env = testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' });
  env.WORKFORCE_FEEDBACK_RECEIVER = path.join(profile, 'no-receiver.json');
  const app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env });
  let rpc;
  let feeding = false;
  t.after(async () => {
    feeding = false;
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setMinimumSize(320, 480);
    win.setContentSize(390, 844);
  });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });

  // ---- a task with a long thread: its room, then LINES seeded lines (agent text and status lines)
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const task = await rpc.call('tasks.create', { title: 'Reconcile the December invoices', to: manager.id, at: Date.now() + 86_400_000 });
  const room = await rpc.call('chats.thread', { taskId: task.id });
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  try {
    const insert = db.prepare(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments,
      mentions, priority, state, silent, meta, created_at)
      VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0)+1 FROM messages WHERE conversation_id=?), ?, ?, ?, ?, '[]', '[]', 'normal', 'final', 0, ?, ?)`);
    const at = Date.now() - LINES * 60_000;
    for (let i = 0; i < LINES; i++) {
      const status = i % 5 === 4;
      const meta = status ? { status: { type: 'note', text: `Note ${i}: updated the open items` } } : {};
      insert.run(`msg_seed_${i}`, room.id, room.id, status ? 'system' : manager.id, status ? 'system' : 'agent', status ? 'status' : 'text', status ? '' : words(i), JSON.stringify(meta), at + i * 60_000);
    }
    // the room's counter (ConversationRepo.nextSeq) goes on after the seeded lines, so lines sent later get the next seqs
    db.prepare('UPDATE conversations SET last_seq = (SELECT MAX(seq) FROM messages WHERE conversation_id = ?) WHERE id = ?').run(room.id, room.id);
  } finally { db.close(); }

  await rpc.call('events.subscribe', { topics: ['chats', `chat:${room.id}`] });
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, task.id);
  const scroller = page.locator('.mobile-shell .message-scroller');
  await scroller.waitFor({ timeout: 20_000 });
  await page.locator('[data-message-id="msg_seed_159"], [data-message-id="msg_seed_158"]').first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(800);

  // ---- every frame: the list's scrollTop, how far it can scroll, the frame's own scroller (which must not move), the
  // finger, and how far the line in the list's middle moved on screen since the frame before (> 0: down, as a drag
  // up shows older lines; lines paged in above leave it in place)
  await page.evaluate(() => {
    const trace = [];
    window.__scrollTrace = trace;
    window.__finger = 'idle';
    const t0 = performance.now();
    let line = null;
    let lineTop = 0;
    const tick = () => {
      const el = document.querySelector('.mobile-shell .message-scroller');
      const main = document.querySelector('.mobile-main');
      if (el) {
        const moved = line?.isConnected ? Math.round((line.getBoundingClientRect().top - lineTop) * 10) / 10 : 0;
        const box = el.getBoundingClientRect();
        line = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('[data-message-id]') ?? null;
        lineTop = line ? line.getBoundingClientRect().top : 0;
        // for reading a trace: the oldest rendered line, the loading spinners and where the middle line sits in the column
        const first = el.querySelector('[data-message-id]')?.getAttribute('data-message-id') ?? '';
        trace.push([Math.round(performance.now() - t0), Math.round(el.scrollTop * 10) / 10, Math.round(el.scrollHeight - el.clientHeight), main ? Math.round(main.scrollTop) : -1, window.__finger, moved,
          first, el.querySelectorAll('.older-loading').length, line?.getAttribute('data-message-id') ?? '', line ? Math.round(line.offsetTop) : -1]);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const finger = (state) => page.evaluate((s) => { window.__finger = s; }, state);

  // ---- lines keep arriving below: the person's lines (the fake agent answers each, streaming) every 1.2 s
  feeding = true;
  let fed = 0;
  const sendErrors = [];
  const feed = (async () => {
    while (feeding && fed < 60) {
      await rpc.call('messages.send', { conversationId: room.id, body: `Check ${fed + 1}: one more open item` }).then(() => { fed++; }, (error) => { sendErrors.push(String(error?.message ?? error)); });
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  })();
  // ---- and the page re-renders the list often without a new line in it, as a phone app does while an agent works: each
  // page of rows its sync brings makes the chats' summaries again (pwa/local-page.ts flush → conversations). Here another
  // chat's title changes ~12 times a second.
  const other = await rpc.call('chats.create', { title: 'Other 0', agentIds: [manager.id] });
  let pulses = 0;
  const pulse = (async () => {
    while (feeding) {
      await rpc.call('chats.update', { id: other.id, title: `Other ${++pulses}` }).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  })();

  const x = 200;
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  /** A slow finger: from y0 down to y1 (the list scrolls up) in steps of `step` px, one per frame. */
  const drag = async (y0, y1, step) => {
    await finger('drag');
    await touch('touchStart', y0);
    for (let y = y0 + step; y <= y1; y += step) {
      await touch('touchMove', y);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(60);
    await touch('touchEnd', y1);
    await finger('idle');
    await page.waitForTimeout(120);
  };
  const top = () => scroller.evaluate((el) => el.scrollTop);

  // the start: at the newest line
  const startTop = await top();
  // 1. slow drags up from the newest line (finger 2, 3 and 6 px per frame), with lines arriving
  await drag(250, 650, 2);
  const slowTop = await top();
  for (let i = 0; i < 4; i++) await drag(250, 650, 3);
  for (let i = 0; i < 4; i++) await drag(250, 650, 6);
  // 2. long drags until the start of the thread
  for (let i = 0; i < 60 && (await top()) > 2; i++) await drag(150, 750, 12);
  // 3. at the top: more pulls down (the person checks there is nothing above), then rest while lines arrive
  for (let i = 0; i < 3; i++) await drag(250, 650, 8);
  await finger('rest');
  await page.waitForTimeout(4000);
  const restTop = await top();
  feeding = false;
  await feed;
  await pulse;
  await page.screenshot({ path: path.join(shots, 'task-thread-top.png') });

  const trace = await page.evaluate(() => window.__scrollTrace);
  await writeFile(path.join(shots, 'trace.json'), JSON.stringify({ startTop, slowTop, restTop, fed, pulses, sendErrors, trace }));
  // a drag moves the lines down on screen only: a frame where the middle line moves up by more than a pixel while the
  // finger drags is the list moving back towards the newest line
  const back = trace.filter((row, i) => i > 0 && row[4] === 'drag' && trace[i - 1][4] === 'drag' && row[5] < -1).map((row) => ({ ms: row[0], top: row[1], moved: row[5] }));
  const restFrames = trace.filter((row) => row[4] === 'rest');
  const restMoved = restFrames.filter((row) => Math.abs(row[5]) > 1);
  const mainMoved = trace.filter((row) => row[3] > 0);
  console.log(JSON.stringify({ startTop, slowTop, restTop, fed, pulses, sendErrors: sendErrors.slice(0, 3), frames: trace.length, back: back.length, firstBack: back.slice(0, 12), restMoved: restMoved.slice(0, 6), mainMoved: mainMoved.length }));
  assert.ok(startTop > 2000, `the thread opened at its newest line (scrollTop ${startTop})`);
  assert.ok(fed >= 10, `lines arrived while the finger scrolled (${fed}; ${sendErrors[0] ?? ''})`);
  assert.ok(startTop - slowTop > 200, `a slow finger moves the list up from the newest line (scrollTop ${startTop} → ${slowTop})`);
  assert.deepEqual(back, [], 'while the finger drags up the list never moves back towards the newest line');
  assert.ok(restTop <= 2 && restMoved.length === 0, `at the top it stays there while lines arrive (rest scrollTop ${restTop}, moves ${JSON.stringify(restMoved.slice(0, 3))})`);
  assert.equal(mainMoved.length, 0, 'the phone frame itself never scrolls');
  assert.deepEqual(errors, [], 'no renderer errors');
});
