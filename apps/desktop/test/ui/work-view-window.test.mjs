// Electron window check of the chat's work view (13.11.2026, ui/chat/WorkView.tsx, runtime/chat/live.ts) with the demo
// engine in an isolated profile. Two agents of a group chat work on hanging tasks ([[hang:bash]]):
//   * the view is the last thing in the message list, one line for each job – a face, since two agents work, and what it does –,
//     without a name in sight; the title and a screen reader have it, the title also the model · effort of the activity; no
//     run is a row in the history (no .working-message);
//   * the person's newest message stays right above the view (the list keeps its end); further up in the chat the view is out
//     of sight and nothing moves;
//   * another chat of the same agent, where nothing comes from, shows no bar;
//   * the header's live line opens both lines of the bar (their steps) and closes them again; the header and the
//     composer do not move (20.11.2026: no popover draws the same rows a second time);
//   * a click on a job opens it in place: its last steps and "Watch live", which leads to the agent's own area;
//   * the one Stop stands above the composer, also in another chat of these agents; one press ends both jobs for good;
//   * light, dark, 640×480 (no horizontal page scroll) and phone width 390; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { expectStable } from './lib/stable.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
/** The UI's effort words (src/ui/chat/live-text.ts EFFORT_LABEL). */
const EFFORT = { none: 'None', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Max' };

test('work view: who works for the chat, above the composer; nothing in the history; other chats stay quiet', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-work-view-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setMinimumSize(320, 480);
    win.setSize(w, h);
  }, [width, height]);
  await size(1280, 820);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const quill = await rpc.call('agents.create', { name: 'Quill', role: 'Writer', managerId: manager.id });
  const chat = await rpc.call('chats.create', { title: 'Launch plan', agentIds: [manager.id, quill.id] });
  const quiet = await rpc.call('chats.create', { title: 'Weekly video', agentIds: [manager.id, quill.id] });
  await rpc.call('events.subscribe', { topics: ['chats', 'tasks', `chat:${chat.id}`, 'org', 'system'] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.message-scroller').waitFor({ timeout: 15_000 });
  await page.locator('.composer').waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.work-view').count(), 0, 'nobody works: no bar');

  // Both agents work for this chat (native tools that never end by themselves): since rebuild tasks P2 (986d6dc6) a task's run
  // lives in the task's own room and works FOR the chat it was started from – its `chats` (runtime/chat/live.ts), not its conversationId.
  const routed = (event, agentId) => event.active.find((run) => run.agentId === agentId && run.chats?.includes(chat.id) && run.conversationId !== chat.id && run.modelName && run.effort);
  const bothRouted = rpc.waitFor('agent.activity', (event) => Boolean(routed(event, manager.id) && routed(event, quill.id)), 60_000);
  await rpc.call('tasks.create', { conversationId: chat.id, title: 'Plan the launch [[hang:bash]]', to: manager.id });
  await rpc.call('tasks.create', { conversationId: chat.id, title: 'Draft the post [[hang:bash]]', to: quill.id });
  const activity = await bothRouted;

  const bar = page.locator('.work-view');
  await page.waitForFunction(() => document.querySelectorAll('.work-view .work-tap').length === 2, undefined, { timeout: 20_000 });
  for (const agent of [manager, quill]) {
    const run = routed(activity, agent.id);
    const line = bar.locator(`.work-tap[data-run-id="${run.runId}"]`);
    const row = bar.locator('.work-head', { has: page.locator(`.work-tap[data-run-id="${run.runId}"]`) });
    assert.ok(((await line.textContent()) ?? '').includes(agent.name), `${agent.name}: whose job it is`);
    assert.ok(((await line.locator('.work-say').textContent()) ?? '').trim().length > 0, `${agent.name}: what it does`);
    assert.match((await row.textContent()) ?? '', /min/);
    // The line's summary arrives through the throttled activity stream (GAP_MS), so right after both runs are routed
    // the title may still read "Quill · Working". Wait for it instead of reading once (Noah 17.11.2026, task_3f52djfp).
    const effortText = `· ${EFFORT[run.effort]}`;
    await line.evaluate((el, expected) => new Promise((resolve) => {
      const done = () => (el.getAttribute('title') ?? '').includes(expected);
      if (done()) return resolve(true);
      const observer = new MutationObserver(() => { if (done()) { observer.disconnect(); resolve(true); } });
      observer.observe(el, { attributes: true, attributeFilter: ['title'] });
      setTimeout(() => { observer.disconnect(); resolve(false); }, 5_000);
    }), effortText);
    const title = (await line.getAttribute('title')) ?? '';
    assert.ok(title.includes(effortText), `${agent.name}: model · effort on hover (${title})`);
  }
  assert.equal(await page.locator('.working-message, .run-disclosure').count(), 0, 'no run is a row in the history');
  // Mika's pass 17.11.2026: a long text never squeezes out whose job it is.
  await page.evaluate(() => { for (const el of document.querySelectorAll('.work-say')) el.textContent = 'Running cd "./projects/company/workspace/a/very/long/path/that/keeps/going/and/going/and/going/on"'; });
  assert.equal(await bar.locator('.work-job.lead').count(), 1, 'one job leads');
  assert.equal(await bar.locator('.work-job.line').count(), 1, 'the other stands under it');
  const long = await bar.locator('.work-job').evaluateAll((all) => all.map((el) => {
    const face = el.querySelector('.work-mark .avatar')?.getBoundingClientRect();
    return { face: face?.width ?? 0, wide: el.scrollWidth > el.clientWidth + 1, height: el.getBoundingClientRect().height };
  }));
  assert.ok(long.every((job) => job.face >= 15 && !job.wide && job.height <= 32), `a long text keeps the face and its one line (${JSON.stringify(long)})`);

  // The view is the list's last thing, on the messages' own axis, right above the composer while the list is at its end.
  const boxes = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    const last = [...document.querySelectorAll('.message-scroller .message')].at(-1)?.getBoundingClientRect();
    return { inside: Boolean(document.querySelector('.message-scroller .work-view')), bar: box('.work-view'), composer: box('.composer-area') ?? box('.composer'), last };
  });
  assert.ok(boxes.inside && boxes.bar.height <= 64 && boxes.bar.bottom <= boxes.composer.top + 1, `two lines in the list, above the composer: ${JSON.stringify(boxes)}`);
  assert.ok(!boxes.last || boxes.last.bottom <= boxes.bar.top + 1, 'the messages end above it');

  // The person's newest line stays right above the view.
  await rpc.call('messages.send', { conversationId: chat.id, body: `${Array.from({ length: 40 }, (_, at) => `Point ${at + 1} for the launch.`).join('\n\n')}\n\nHow far are you?` });
  await page.locator('.message.human', { hasText: 'How far are you?' }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(500);
  const gap = await page.evaluate(() => {
    const own = [...document.querySelectorAll('.message.human')].at(-1)?.getBoundingClientRect();
    const view = document.querySelector('.message-scroller .work-view')?.getBoundingClientRect();
    return own && view ? view.top - own.bottom : -1;
  });
  assert.ok(gap >= 0 && gap < 120, `the newest message stands right above the view (${gap}px)`);
  // Further up it is out of sight, and what works there moves nothing under the reader's eyes.
  const place = () => page.evaluate(() => {
    const list = document.querySelector('.message-scroller');
    return { top: list.scrollTop, below: document.querySelector('.work-view').getBoundingClientRect().top - list.getBoundingClientRect().bottom };
  });
  await page.evaluate(() => { document.querySelector('.message-scroller').scrollTop = 0; });
  await page.waitForTimeout(300);
  const up = await place();
  assert.ok(up.below >= 0, `scrolled up, the view is out of sight (${JSON.stringify(up)})`);
  await page.waitForTimeout(1_200);
  assert.equal((await place()).top, up.top, 'the reader stays where they are');
  await page.evaluate(() => { const list = document.querySelector('.message-scroller'); list.scrollTop = list.scrollHeight; });
  await page.waitForTimeout(300);
  await shot('work-view-01-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('work-view-02-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // The header's live line opens the bar's lines (both) and closes them again; the header and the composer stay.
  const fixed = ['.chat-header', '.composer'];
  await expectStable(page, fixed, async () => { await page.locator('.chat-header .chat-live').click(); await page.locator('.work-more').first().waitFor(); });
  await page.waitForFunction(() => document.querySelectorAll('.work-view .work-more').length === 2, undefined, { timeout: 10_000 });
  assert.equal(await page.locator('.chat-header .chat-live').getAttribute('aria-expanded'), 'true');
  await shot('work-view-03-open');
  await expectStable(page, fixed, async () => { await page.locator('.chat-header .chat-live').click(); await page.locator('.work-more').first().waitFor({ state: 'detached' }); });
  assert.equal(await page.locator('.work-view .work-more').count(), 0, 'closed again');

  // Hover only colours a line, once the view has glided to its closed height (useCalmHeight).
  await page.waitForFunction(() => {
    const top = document.querySelector('.work-view')?.getBoundingClientRect().top;
    const still = top === window.workTop ? (window.workStill ?? 0) + 1 : 0;
    window.workTop = top; window.workStill = still;
    return still > 20;
  }, undefined, { timeout: 10_000, polling: 'raf' });
  await expectStable(page, ['.work-view', '.work-tap', '.composer'], () => page.locator('.work-tap').first().hover());

  // A chat nothing comes from shows no bar.
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, quiet.id);
  await page.waitForFunction((title) => document.querySelector('.chat-header .chat-title')?.textContent?.trim() === title, 'Weekly video', { timeout: 10_000 });
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.work-view').count(), 0, 'an old chat shows nothing');
  await shot('work-view-04-other-chat');
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await bar.waitFor({ timeout: 10_000 });

  // 640×480 and phone width: on screen, no horizontal page scroll.
  for (const [width, height, name] of [[640, 480, '05-640x480'], [390, 844, '06-phone']]) {
    await size(width, height);
    await page.waitForTimeout(800);
    await bar.waitFor();
    const box = await bar.boundingBox();
    const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    assert.ok(box && box.x >= 0 && box.x + box.width <= view.width + 0.5 && box.y + box.height <= view.height, `the bar is on screen at ${width}×${height}: ${JSON.stringify({ box, view })}`);
    assert.ok(await overflow() <= 1, `no horizontal page scroll at ${width}×${height} (${await overflow()}px)`);
    await shot(`work-view-${name}`);
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('work-view-07-phone-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // A tap on a job opens it in place – its last steps and "Watch live" – on the phone too; the composer keeps its place.
  const quillRow = bar.locator('.work-job', { has: page.locator('.work-tap', { hasText: 'Quill' }) });
  const tap = quillRow.locator('.work-tap');
  await expectStable(page, ['.composer'], async () => { await tap.click(); await quillRow.locator('.work-more').waitFor(); });
  assert.equal(await tap.getAttribute('aria-expanded'), 'true');
  await quillRow.locator('.work-more .run-item').first().waitFor({ timeout: 15_000 });
  assert.ok(await quillRow.locator('.work-more .run-item').count() >= 1, 'its steps show');
  const watch = quillRow.locator('.work-way', { hasText: 'Watch live' });
  await watch.waitFor();
  const phoneOpen = await page.evaluate(() => {
    const steps = document.querySelector('.work-more')?.getBoundingClientRect();
    return { steps, view: { width: innerWidth, height: innerHeight }, page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  assert.ok(phoneOpen.steps && phoneOpen.steps.right <= phoneOpen.view.width + 0.5 && phoneOpen.page <= 1, `the open line fits the phone: ${JSON.stringify(phoneOpen)}`);
  await shot('work-view-07b-phone-open');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('work-view-07c-phone-open-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 820);
  await page.waitForTimeout(800);
  await shot('work-view-07d-open');
  await watch.click();
  await page.locator('.browser-live-empty, .browser-live-address').first().waitFor({ timeout: 10_000 }); // Quill's own area (it does not browse here)
  await shot('work-view-07e-watch-live');
  await tap.click();
  await quillRow.locator('.work-more').waitFor({ state: 'detached' });
  assert.equal(await tap.getAttribute('aria-expanded'), 'false', 'a second tap closes it again');

  // The one Stop (29.12.2026, ui/chat/ChatStop.tsx), at phone width and in the other chat of the same agents: in sight without a
  // tap though nothing here comes from it, one press ends both runs, and nothing starts again by itself.
  await size(390, 844);
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, quiet.id);
  const stop = page.locator('.chat-stop');
  const press = stop.getByRole('button', { name: 'Stop all' });
  await press.waitFor({ timeout: 10_000 });
  await page.waitForTimeout(400);
  const seen = await page.evaluate(() => ({ stop: document.querySelector('.chat-stop button').getBoundingClientRect(), composer: document.querySelector('.composer').getBoundingClientRect(), width: innerWidth }));
  assert.ok(seen.stop.left >= 0 && seen.stop.right <= seen.width && seen.stop.bottom <= seen.composer.top + 1, `Stop all stands in sight above the composer: ${JSON.stringify(seen)}`);
  await shot('work-view-08-phone-stop');
  await expectStable(page, ['.composer'], async () => { await press.click(); await page.locator('.chat-stop[data-state="stopped"]').waitFor({ timeout: 20_000 }); });
  assert.match((await stop.textContent()) ?? '', /Stopped\. Write to go on\./);
  assert.equal(await stop.locator('button').count(), 0, 'nobody works: no button');
  await page.waitForTimeout(3_000);
  assert.equal(await page.locator('.chat-stop[data-state="stopped"]').count(), 1, 'it stays stopped');
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.chat-stop[data-state="stopped"]').waitFor({ timeout: 10_000 });
  assert.equal(await page.locator('.work-view .work-tap').count(), 0, 'the jobs of the first chat ended too');
  await shot('work-view-09-phone-stopped');
  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((entry) => !/Autofill|DevTools|Electron Security Warning/i.test(entry));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
