// Electron window check of the jobs above a chat's text field (27.12.2026: ui/chat/jobs.ts, LiveBar.tsx, LiveBarJobs.tsx,
// glance.ts) with the demo engine in an isolated profile. One agent has six jobs from one chat – its own turn, three parts, two
// tasks that wait for their turn – and asks the person one question; a task from another chat runs on beside them:
//   * every running job is a line of its own, the waiting ones fold under one quiet line, the other chat's task is nowhere;
//   * the question stands first, in the attention colour with a bell; its tap shows that message; answered, it is gone;
//   * Stop on one part ends that part alone; Pause and Resume of one task leave the others as they are;
//   * while somebody looks, the helper's line says how far the work is, with a meter, and the step stays in the title;
//   * light, dark and phone width; no sideways scrolling, no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
/** A tool call of the demo engine; directives inside it are escaped, so only the part's own turn runs them. */
const tool = (name, args) => `[[tool:${name} ${JSON.stringify(args).split('[[').join('\\u005b\\u005b').split(']]').join('\\u005d\\u005d')}]]`;
/** What the demo helper answers about the chat's first job. It stands first in the message: the helper reads only a line's beginning. */
const STAGE = 'Checking that the booking page works with keyboard navigation';
const GLANCE = `[[structured:${JSON.stringify({ jobs: [{ job: 'J1', show: 'count', stage: STAGE, done: 0, total: 3, unit: 'pages' }], next: 2 })}]]`;
/** A run gets no progress line before this age (runtime/chat/glance.ts FIRST_MS). */
const FIRST_MS = 45_000;

async function until(what, check, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const hit = await check(); if (hit) return hit; await sleep(300); }
  throw new Error(`waited ${ms / 1000} s for ${what}`);
}

test('six jobs of one agent: each its own line and its own Stop or Pause; only the question stands out', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-live-jobs-'));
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
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `live-jobs-${name}.png`) }); };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const lena = await rpc.call('agents.create', { name: 'Lena', role: 'Web designer', managerId: manager.id });
  const chat = await rpc.call('chats.create', { title: 'Bakery website', agentIds: [lena.id] });
  const other = await rpc.call('chats.create', { title: 'Something private', agentIds: [manager.id] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.composer').waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.live-bar').count(), 0, 'nothing to do: no bar, and no line that says so');

  // ---- one message starts it: a question to the person, three parts and a turn that goes on; two more tasks wait for their turn
  const contact = 'Contact page and booking confirmation for visiting customers';
  const parts = ['Home page', 'Prices page', contact];
  const began = Date.now();
  await rpc.call('messages.send', { conversationId: chat.id, body: [
    GLANCE,
    tool('tasks.save', { title: 'Which logo goes on the new website?', for: 'person', notes: 'Two logos are ready. I build the header with the one you pick.\n\nThe bread sign is known in town since 1987.', ask: { type: 'choice', options: [{ label: 'Bread sign', value: 'bread' }, { label: 'Wheat ear', value: 'wheat' }] } }),
    tool('agents.split', { goal: 'Build the bakery website', wait: true, parts: parts.map((title) => ({ title, brief: `Build the ${title} [[hang:bash]]` })) }), // wait: her own turn stays at work beside its parts
  ].join(' ') });
  const bar = page.locator('.live-bar');
  const working = () => bar.locator('.live-bar-line[data-run-id]').count();
  await until('her turn and its three parts, each a line', async () => (await working()) === 4).catch(async (error) => {
    await shot('00-start');
    const active = await rpc.call('agents.activity');
    throw new Error(`${error.message}: ${await working()} lines; ${JSON.stringify(active.map((run) => ({ part: run.split?.title, step: run.step, chats: run.chats })))}`);
  });
  const flyer = await rpc.call('tasks.create', { conversationId: chat.id, title: 'Design the flyer', to: lena.id });
  const menu = await rpc.call('tasks.create', { conversationId: chat.id, title: 'Write the menu card', to: lena.id });
  const secret = await rpc.call('tasks.create', { conversationId: other.id, title: 'Unrelated work [[hang:bash]]', to: manager.id });
  await until('the other chat\'s task to run', async () => (await rpc.call('agents.activity')).some((run) => run.taskId === secret.id));

  // ---- each job its line; the question first, the waiting ones folded, nothing of the other chat
  const fold = bar.locator('.live-bar-fold');
  await fold.waitFor({ timeout: 15_000 });
  const rows = () => bar.locator('.live-bar-row').evaluateAll((all) => all.map((row) => ({ needs: row.classList.contains('needs'), text: row.innerText.replace(/\s+/g, ' ').trim(), stop: Boolean(row.querySelector('.stop-run')) })));
  const first = await rows();
  assert.equal(first.length, 5, `the question and four running jobs: ${JSON.stringify(first)}`);
  assert.deepEqual(first.map((row) => row.needs), [true, false, false, false, false], 'only the question stands out, and first');
  assert.match(first[0].text, /Which logo goes on the new website\?/);
  assert.ok(first.slice(1).every((row) => row.stop), 'every running job has its own Stop');
  for (const title of parts) assert.equal(first.filter((row) => row.text.includes(title)).length, 1, `${title}: one line`);
  assert.match((await fold.innerText()).trim(), /^2 more: 2 open$/);
  assert.doesNotMatch(await bar.innerText(), /Unrelated|nothing needed/i);
  const colours = await page.evaluate(() => {
    const probe = document.createElement('i'); probe.style.color = 'var(--warn)'; document.body.append(probe);
    const warn = getComputedStyle(probe).color; probe.remove();
    return { warn, bell: getComputedStyle(document.querySelector('.live-bar-mark.needs')).color, dots: document.querySelectorAll('.live-bar-row:not(.needs) .live-bar-mark.needs').length };
  });
  assert.equal(colours.bell, colours.warn, 'the bell wears the attention colour');
  assert.equal(colours.dots, 0);
  await shot('01-light');

  // ---- its tap leads to the question itself
  const question = (await rpc.call('tasks.list', { includeSteps: true })).find((entry) => entry.title === 'Which logo goes on the new website?');
  await bar.locator('.live-bar-row.needs .live-bar-line').click();
  await page.waitForFunction((id) => location.hash === '#/tasks/' + id, question.id, { timeout: 10_000 });
  await page.getByText('Bread sign', { exact: true }).first().waitFor({ timeout: 10_000 });
  await shot('01-question');
  await page.evaluate(() => history.back());
  await page.waitForFunction((id) => location.hash.includes(id), chat.id, { timeout: 10_000 });
  await fold.waitFor({ timeout: 15_000 });

  const line = (title) => bar.locator('.live-bar-row', { hasText: title });
  // ---- Pause of one waiting task: only that one, and Resume in the same place
  await fold.click();
  const hold = line('Design the flyer').locator('.stop-run.hold');
  assert.match(await hold.innerText(), /Pause/);
  await hold.click();
  await line('Design the flyer').locator('.stop-run.hold', { hasText: 'Resume' }).waitFor({ timeout: 10_000 });
  const task = async (id) => (await rpc.call('tasks.list', { includeSteps: true })).find((entry) => entry.id === id);
  assert.equal((await task(flyer.id)).waitingOn?.on, 'paused');
  assert.equal((await task(menu.id)).status, 'open', 'her other task is as it was');
  assert.match((await fold.innerText()).trim(), /1 paused/);
  assert.equal(await working(), 4);
  await shot('02-unfolded');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('03-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await line('Design the flyer').locator('.stop-run.hold').click();
  await line('Design the flyer').locator('.stop-run.hold', { hasText: 'Pause' }).waitFor({ timeout: 10_000 });

  // ---- while somebody looks: how far the work is, with a meter; the step is in the title
  await sleep(Math.max(0, began + FIRST_MS + 4_000 - Date.now()));
  await until('the progress line', async () => { await rpc.call('chats.look', { id: chat.id }); return bar.locator('.live-bar-meter').count(); }, 40_000).catch(async (err) => {
    await shot('04-missing');
    throw new Error(err.message + ': ' + JSON.stringify(await rpc.call('agents.activity')));
  });
  const told = bar.locator('.live-bar-row', { has: page.locator('.live-bar-meter') });
  assert.equal((await told.locator('.live-bar-text').innerText()).trim(), STAGE);
  assert.equal((await told.locator('.live-bar-amount').innerText()).trim(), '0 of 3 pages');
  assert.equal(await told.locator('.live-bar-meter i').count(), 3, 'a piece each');
  assert.ok(((await told.locator('.live-bar-line').getAttribute('title')) ?? '').split('\n').length >= 3, 'its step and what it runs on stay in the title');
  await shot('04-progress');

  // ---- phone width: on screen, nothing scrolls sideways, every control in reach
  await size(360, 800);
  await page.waitForTimeout(800);
  await bar.waitFor();
  const phone = await page.evaluate(() => {
    const box = document.querySelector('.live-bar').getBoundingClientRect();
    const out = [...document.querySelectorAll('.live-bar-row, .live-bar .stop-run, .live-bar-fold')].filter((el) => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < 0; }).length;
    return { left: box.left, right: box.right, bottom: box.bottom, width: innerWidth, height: innerHeight, out, page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  assert.ok(phone.left >= 0 && phone.right <= phone.width + 0.5 && phone.bottom <= phone.height && phone.out === 0 && phone.page <= 1, JSON.stringify(phone));
  const narrowProgress = await told.evaluate((row) => {
    const amount = row.querySelector('.live-bar-amount');
    const stage = row.querySelector('.live-bar-text');
    const label = row.querySelector('.live-bar-identity');
    const progress = row.querySelector('.live-bar-progress');
    const meter = row.querySelector('.live-bar-meter').getBoundingClientRect();
    const bounds = progress.getBoundingClientRect();
    const fits = (el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return [...text.getClientRects()].every((rect) => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
        && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1);
    };
    return {
      fullCount: fits(amount),
      fullStage: fits(stage),
      besideDot: bounds.left >= label.getBoundingClientRect().right - 1,
      countBelow: amount.getBoundingClientRect().top >= stage.getBoundingClientRect().bottom - 1,
      meterBesideCount: meter.width > 0 && meter.left >= amount.getBoundingClientRect().right && meter.right <= bounds.right + 1,
    };
  });
  assert.deepEqual(narrowProgress, { fullCount: true, fullStage: true, besideDot: true, countBelow: true, meterBesideCount: true });
  const titleFits = await line(contact).evaluate((row) => {
    const title = row.querySelector('.live-bar-job') ?? row.querySelector('.live-bar-text');
    const body = row.querySelector('.live-bar-line');
    const time = row.querySelector('.live-bar-time');
    const stop = row.querySelector('.stop-run');
    const end = (el) => el.getBoundingClientRect().right;
    return title.scrollWidth > title.clientWidth && end(title) <= end(body)
      && end(body) < stop.getBoundingClientRect().left && getComputedStyle(time).display === 'none'
      && body.title.includes('in all');
  });
  assert.ok(titleFits, 'a long part name uses the space freed by the clock without covering Stop; time stays in the title');
  await shot('05-phone');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('06-phone-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 820);

  // ---- Stop on one part ends that part; the others and the agent's own turn work on
  // setSize returns before Shell replaces MobileShell. A press on the outgoing button can lose focus before Enter.
  await page.locator('.shell .live-bar-row', { hasText: 'Prices page' }).locator('.stop-run').press('Enter');
  await line('Prices page').waitFor({ state: 'detached', timeout: 20_000 });
  await page.waitForFunction(() => document.activeElement?.matches('.live-bar-line, .live-bar-fold'));
  const [group] = await rpc.call('splits.list', { agentId: lena.id });
  assert.deepEqual([...group.splits].sort((a, b) => a.idx - b.idx).map((part) => [part.title, part.status === 'running']), [['Home page', true], ['Prices page', false], [contact, true]]);
  // A stopped part can wake the parent's waiting split call. The demo parent then returns normally.
  await line('Home page').waitFor();
  await line(contact).waitFor();
  assert.ok(await working() >= 2, 'both siblings work on');

  // ---- answered: the emphasis is gone, the work stays
  await rpc.call('tasks.finish', { id: question.id, answer: { choice: 'bread' } });
  await bar.locator('.live-bar-row.needs').waitFor({ state: 'detached', timeout: 15_000 });
  assert.ok(await working() >= 1, 'her work goes on');
  await shot('07-answered');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((entry) => !/Autofill|DevTools|Electron Security Warning/i.test(entry));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
