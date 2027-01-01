// Electron window check of 2.1.88 (Stanislaus, 21.12.2026, 0.3.74 on his phone: "a task: scrolling up jitters 5–10 px
// back and forth, and once at the top it jumped straight back down") at phone width with touch emulation and the fake
// engine in an isolated profile: a long task thread (seeded lines) gets new lines and the agent's answers while a finger
// scrolls up from the newest line to the start in slow drags and flings. A chat renamed every 80 ms draws the list again as
// often as a phone does (its local store renews the chat list for every synced page). Every frame records the list's scrollTop
// and whether a finger is on the screen, as the page's own touch events say:
//   * a finger resting on the newest line holds the list while the agent's first answer lands below it, and when the list's
//     box changes (the work view closing) in the frame of the finger's first move, the list does not jump to the newest line
//     (22.12.2026: it did, 1123 px at once, whenever CI's timing put the two in one frame – PR 922, 925);
//   * a finger rests on the newest line, the box gets 50 px smaller under it (the work view opening), the finger slips up a few
//     px or not at all and lifts: the list ends at the newest line and keeps following it; a real pull up stays where the
//     finger left it (3.1.26: after a slip the list stayed those 50 px short and followed no more);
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
  // step, how far the line in the list's middle moved on screen since the frame before (> 0: down, as a drag up shows older
  // lines; lines paged in above leave it in place), and whether a finger is down (the page's touch events, not the step's
  // label: a CDP touch reaches the page a little after it is sent). Each touchstart notes where the list was as it landed.
  await page.evaluate(() => {
    const trace = [];
    window.__scrollTrace = trace;
    window.__chips = {}; // each state word the task's chip showed, with the widths it had
    window.__finger = 'idle';
    window.__down = false;
    window.__landedTop = -1;
    for (const type of ['touchstart', 'touchend', 'touchcancel']) {
      document.addEventListener(type, (event) => {
        window.__down = event.touches.length > 0;
        if (type === 'touchstart') window.__landedTop = document.querySelector('.mobile-shell .message-scroller')?.scrollTop ?? -1;
      }, { capture: true, passive: true });
    }
    const t0 = performance.now();
    let line = null;
    let lineTop = 0;
    const tick = () => {
      const el = document.querySelector('.mobile-shell .message-scroller');
      const main = document.querySelector('.mobile-main');
      for (const chip of el?.querySelectorAll('button.task-chip') ?? []) {
        const widths = window.__chips[chip.dataset.state] ??= [];
        const width = Math.round(chip.getBoundingClientRect().width);
        if (!widths.includes(width)) widths.push(width);
      }
      if (el) {
        const moved = line?.isConnected ? Math.round((line.getBoundingClientRect().top - lineTop) * 10) / 10 : 0;
        const box = el.getBoundingClientRect();
        line = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('[data-message-id]') ?? null;
        lineTop = line ? line.getBoundingClientRect().top : 0;
        // for reading a trace: the oldest rendered line, the loading spinners and where the middle line sits in the column
        const first = el.querySelector('[data-message-id]')?.getAttribute('data-message-id') ?? '';
        trace.push([Math.round(performance.now() - t0), Math.round(el.scrollTop * 10) / 10, Math.round(el.scrollHeight - el.clientHeight), main ? Math.round(main.scrollTop) : -1, window.__finger, moved,
          first, el.querySelectorAll('.older-loading').length, line?.getAttribute('data-message-id') ?? '', line ? Math.round(line.offsetTop) : -1,
          window.__down ? 1 : 0, el.clientHeight]);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const finger = (state) => page.evaluate((s) => { window.__finger = s; }, state);
  const x = 200;
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  /** A finger comes down at y; the step's label starts once the page has seen it. Returns the list's scrollTop as it landed. */
  const land = async (y, state) => {
    await touch('touchStart', y);
    await page.waitForFunction(() => window.__down, null, { timeout: 5000 });
    await finger(state);
    return page.evaluate(() => window.__landedTop);
  };
  const lift = async (y) => {
    await touch('touchEnd', y);
    await page.waitForFunction(() => !window.__down, null, { timeout: 5000 });
    await finger('idle');
  };
  /** A slow finger: from y0 down to y1 (the list scrolls up) in steps of `step` px, one per frame. Returns where the list was as it landed. */
  const drag = async (y0, y1, step) => {
    const landed = await land(y0, 'drag');
    for (let y = y0 + step; y <= y1; y += step) {
      await touch('touchMove', y);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(60);
    await lift(y1);
    await page.waitForTimeout(120);
    return landed;
  };
  const top = () => scroller.evaluate((el) => el.scrollTop);
  const end = () => scroller.evaluate((el) => el.scrollHeight - el.clientHeight);

  // ---- 0a. nothing is sent yet, so only the finger and a bar of this test change the list: the bar takes its height from the
  // list's box, as a held step's card above the composer does
  const gap = () => scroller.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  const bar = (height) => scroller.evaluate(async (el, px) => {
    const node = document.getElementById('test-bar') ?? Object.assign(document.createElement('div'), { id: 'test-bar' });
    node.style.cssText = `flex:none;height:${px}px`;
    if (!node.isConnected) el.after(node);
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }, height);
  /** A finger lands on the newest line, the bar opens under it, the finger takes the list up by at least `up` px, rests and lifts. How far the list then is from the newest line: under the finger, after the lift, and once the bar has grown by 30 px more. */
  const barUnderFinger = async (up) => {
    await bar(0);
    // away and back: the browser remembers a line the closing bar pushed down and would take the list along as the bar opens again
    await scroller.evaluate((el) => { el.scrollTop -= 100; });
    await page.waitForTimeout(100);
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(200);
    const from = await top();
    await land(250, 'bar');
    await bar(50);
    const opened = await gap();
    let y = 250;
    while (from - (await top()) < up && y < 600) { await touch('touchMove', ++y); await page.waitForTimeout(16); }
    await page.waitForTimeout(150); // it rests before it lifts: no fling
    const moved = Math.round((from - (await top())) * 10) / 10;
    await lift(y);
    await page.waitForTimeout(400);
    const lifted = await gap();
    await bar(80);
    return { opened, moved, lifted, grown: await gap() };
  };
  const still = await barUnderFinger(0);
  const slip = await barUnderFinger(3);
  const pull = await barUnderFinger(60);
  await page.evaluate(() => document.getElementById('test-bar')?.remove());
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  /** One touch: an answer grows 1500 px below the resting finger, which slips up a few px, reads on 400 px down, pulls 250 px back up, rests and lifts. How far the list is from the newest line before and after the lift. */
  const readOn = await (async () => {
    await land(500, 'read');
    await scroller.evaluate((el) => {
      const answer = Object.assign(document.createElement('div'), { id: 'test-answer' });
      answer.style.cssText = 'flex:none;height:1500px';
      el.firstElementChild.append(answer);
    });
    await page.waitForTimeout(100);
    const from = await top();
    let y = 500;
    while (from - (await top()) < 3 && y < 600) { await touch('touchMove', ++y); await page.waitForTimeout(16); }
    const slipped = Math.round((from - (await top())) * 10) / 10;
    for (const [px, step] of [[400, -10], [250, 10]]) {
      for (let done = 0; done < px; done += 10) { await touch('touchMove', y += step); await page.waitForTimeout(16); }
    }
    await page.waitForTimeout(150); // it rests before it lifts: no fling
    const held = await gap();
    await lift(y);
    await page.waitForTimeout(400);
    const lifted = await gap();
    await page.evaluate(() => document.getElementById('test-answer')?.remove());
    return { slipped, held, lifted };
  })();
  // away and back, as in barUnderFinger: the answer's end took the list up with it, and the browser would give those pixels
  // back under the resting finger below, line by line as the list grows (147 px, seen 22.12.2026)
  await scroller.evaluate((el) => { el.scrollTop -= 100; });
  await page.waitForTimeout(100);
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  console.log(JSON.stringify({ still, slip, pull, readOn }));

  // ---- 0b. a finger rests on the newest line before the first line is sent
  const heldEnd = await end();
  await land(250, 'hold');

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

  // the agent's first answer (over 1000 px) lands below the resting finger; the list holds
  for (const until = Date.now() + 20_000; Date.now() < until && (await end()) - heldEnd < 600;) await page.waitForTimeout(50);
  const grown = (await end()) - heldEnd;
  // then the list's box changes – a held step's card above the composer comes and goes – in the same task as the
  // finger's first move (a 2 px scroll), so the list sees both in one frame: on CI a slow finger's first scroll (after the
  // touch slop, ~500 ms in) and the first answer's work view met there now and then, and the list jumped to the newest line
  const flip = await scroller.evaluate(async (el) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 0)); // an ordinary task between frames, as the socket's messages are
    const before = { top: Math.round(el.scrollTop), end: Math.round(el.scrollHeight - el.clientHeight), box: el.clientHeight };
    const bar = document.createElement('div');
    bar.style.cssText = 'flex:none;height:50px';
    el.after(bar);
    const opened = el.clientHeight; // in this same task: the real work view closing in the next frames can take the change back
    el.scrollTop -= 2;
    for (let i = 0; i < 4; i++) await frame();
    const after = { top: Math.round(el.scrollTop), end: Math.round(el.scrollHeight - el.clientHeight), box: el.clientHeight };
    bar.remove();
    return { before, opened, after };
  });
  await page.waitForTimeout(200);
  await lift(250);
  // back to the newest line for the drags, as "↓ N new" takes it there
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(400);

  // 1. slow drags up from the newest line (finger 2, 3 and 6 px per frame), with lines arriving; the start is where the list
  // was as the first finger landed
  const startTop = await drag(250, 650, 2);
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
  await writeFile(path.join(shots, 'trace.json'), JSON.stringify({ startTop, slowTop, restTop, grown, flip, fed, pulses, sendErrors, trace }));
  // a drag moves the lines down on screen only: a frame where the middle line moves up by more than a pixel while the
  // finger is down and drags is the list moving back towards the newest line; a resting finger moves nothing at all
  const fingerFrames = (state) => trace.filter((row, i) => i > 0 && row[4] === state && trace[i - 1][4] === state && row[10] && trace[i - 1][10]);
  // One such move is the browser's own and no fault (seen 22.12.2026): the work view closes under a finger that has not moved
  // the list off its end yet, so the taller box leaves less to scroll and the browser takes the list down with it
  // (9378 → 9328); the next line below makes room again and it puts the list back where the finger had it. So within a touch
  // the browser may give back what it took, no more than that, and only in a frame in which the end grew by as much.
  const given = new Set(); // the trace rows in which it did
  let owed = 0;
  trace.forEach((row, i) => {
    const last = trace[i - 1];
    if (!row[10] || !last?.[10]) { owed = 0; return; }
    const step = row[1] - last[1];
    if (row[11] > last[11] && step < 0 && row[2] - row[1] <= 1) { owed -= step; return; }
    if (step > 0 && step <= owed + 1 && step <= row[2] - last[2] + 1 && row[2] > last[2] && owed > 0) { owed -= step; given.add(row); }
  });
  const backOf = (rows) => rows.filter((row) => row[5] < -1 && !given.has(row)).map((row) => ({ ms: row[0], top: row[1], moved: row[5], box: row[11] }));
  const back = backOf(fingerFrames('drag'));
  const holdBack = backOf(fingerFrames('hold'));
  const restFrames = trace.filter((row) => row[4] === 'rest');
  const restMoved = restFrames.filter((row) => Math.abs(row[5]) > 1);
  const mainMoved = trace.filter((row) => row[3] > 0);
  console.log(JSON.stringify({ startTop, slowTop, restTop, grown, flip, fed, pulses, sendErrors: sendErrors.slice(0, 3), frames: trace.length, back: back.length, firstBack: back.slice(0, 12), holdBack: holdBack.slice(0, 6), restMoved: restMoved.slice(0, 6), mainMoved: mainMoved.length }));
  const chips = await page.evaluate(() => window.__chips);
  assert.ok(chips.working && Object.keys(chips).length > 1, `the task's chip was seen running and at rest (${JSON.stringify(chips)})`);
  assert.equal(new Set(Object.values(chips).flat()).size, 1, `the chip keeps its width as its state changes, so no line wraps anew (${JSON.stringify(chips)})`);
  assert.ok(grown > 600, `the agent's first answer landed below the resting finger (the end grew ${grown} px)`);
  assert.ok(still.opened >= 49 && still.moved === 0, `the bar opened under a finger that did not move (${JSON.stringify(still)})`);
  assert.ok(still.lifted <= 1 && still.grown <= 1, `lifted at the newest line the list is at it again and follows (${JSON.stringify(still)})`);
  assert.ok(slip.opened >= 49 && slip.moved >= 3 && slip.moved <= 16, `the finger slipped up a few px over the open bar (${JSON.stringify(slip)})`);
  assert.ok(slip.lifted <= 1 && slip.grown <= 1, `after a slip the list is at the newest line again and follows (${JSON.stringify(slip)})`);
  assert.ok(pull.moved >= 60 && pull.lifted >= pull.moved + 49 && pull.grown >= pull.lifted + 29, `a real pull up leaves the newest line (${JSON.stringify(pull)})`);
  assert.ok(readOn.slipped >= 3 && readOn.slipped <= 16 && readOn.held > 1200 && readOn.held < 1500, `the finger slipped up, read on down and pulled back up (${JSON.stringify(readOn)})`);
  assert.ok(Math.abs(readOn.lifted - readOn.held) <= 1, `lifted there, the list stays where the finger left it (${JSON.stringify(readOn)})`);
  assert.ok(Math.abs(flip.before.top - heldEnd) <= 1, `the list is where it was as the resting finger landed (${heldEnd} → ${flip.before.top})`);
  assert.equal(flip.opened, flip.before.box - 50, `the list's box changed in the frame of the finger's first move (${JSON.stringify(flip)})`);
  assert.ok(flip.after.top <= flip.before.top, `a box change in the frame of the finger's first move leaves the list where the finger has it (scrollTop ${flip.before.top} → ${flip.after.top}, newest line at ${flip.after.end})`);
  assert.deepEqual(holdBack, [], 'while a finger rests on the list it never moves towards the newest line');
  assert.ok(startTop > 2000, `the thread opened at its newest line (scrollTop ${startTop})`);
  assert.ok(fed >= 10, `lines arrived while the finger scrolled (${fed}; ${sendErrors[0] ?? ''})`);
  assert.ok(startTop - slowTop > 200, `a slow finger moves the list up from the newest line (scrollTop ${startTop} → ${slowTop})`);
  assert.deepEqual(back, [], 'while the finger drags up the list never moves back towards the newest line');
  assert.ok(restTop <= 2 && restMoved.length === 0, `at the top it stays there while lines arrive (rest scrollTop ${restTop}, moves ${JSON.stringify(restMoved.slice(0, 3))})`);
  assert.equal(mainMoved.length, 0, 'the phone frame itself never scrolls');
  assert.deepEqual(errors, [], 'no renderer errors');
});
