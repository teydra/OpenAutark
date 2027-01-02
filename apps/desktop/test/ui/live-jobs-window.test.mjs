// Electron window check of the jobs at the end of a chat (27.12.2026: ui/chat/jobs.ts, work-view.ts, WorkView.tsx,
// WorkRow.tsx, glance.ts) with the demo engine in an isolated profile. One agent has six jobs from one chat – its own turn, three parts, two
// tasks that wait for their turn – and asks the person one question; a task from another chat runs on beside them:
//   * the question and two running jobs stand there, a few words tell the rest and open them all; the other chat's task is nowhere;
//   * the question stands first, the only one in the warm colour and with "Answer"; its tap shows that message; answered, it is gone;
//   * Stop on one part ends that part alone; Pause and Resume of one task leave the others as they are;
//   * while somebody looks, the helper's graphic says how far the work is beside two words, opened with its sentence and amount;
//     the step stays in the title;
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
const GLANCE = `[[structured:${JSON.stringify({ jobs: [{ job: 'J1', show: 'count', label: 'Booking page', stage: STAGE, done: 0, total: 3, unit: 'pages' }] })}]]`;
/** A run gets no progress line before this age (runtime/chat/glance.ts FIRST_MS). */
const FIRST_MS = 45_000;

async function until(what, check, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const hit = await check(); if (hit) return hit; await sleep(300); }
  throw new Error(`waited ${ms / 1000} s for ${what}`);
}

test('six jobs of one agent: each its own entry and its own Stop or Pause; only the question stands out', { timeout: 300_000 }, async (t) => {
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
  assert.equal(await page.locator('.work-view').count(), 0, 'nothing to do: no bar, and no line that says so');

  // ---- one message starts it: a question to the person, three parts and a turn that goes on; two more tasks wait for their turn
  const contact = 'Contact page and booking confirmation for visiting customers';
  const parts = ['Home page', 'Prices page', contact];
  const began = Date.now();
  await rpc.call('messages.send', { conversationId: chat.id, body: [
    GLANCE,
    tool('tasks.save', { title: 'Which logo goes on the new website?', for: 'person', notes: 'Two logos are ready. I build the header with the one you pick.\n\nThe bread sign is known in town since 1987.', ask: { type: 'choice', options: [{ label: 'Bread sign', value: 'bread' }, { label: 'Wheat ear', value: 'wheat' }] } }),
    tool('agents.split', { goal: 'Build the bakery website', wait: true, parts: parts.map((title) => ({ title, brief: `Build the ${title} [[hang:bash]]` })) }), // wait: her own turn stays at work beside its parts
  ].join(' ') });
  const bar = page.locator('.work-view');
  const working = () => bar.locator('.work-tap[data-run-id]').count();
  await until('her turn and its three parts', async () => (await rpc.call('agents.activity')).filter((run) => run.chats?.includes(chat.id)).length === 4 && (await working()) >= 1).catch(async (error) => {
    await shot('00-start');
    const active = await rpc.call('agents.activity');
    throw new Error(`${error.message}: ${await working()} lines; ${JSON.stringify(active.map((run) => ({ part: run.split?.title, step: run.step, chats: run.chats })))}`);
  });
  const flyer = await rpc.call('tasks.create', { conversationId: chat.id, title: 'Design the flyer', to: lena.id });
  const menu = await rpc.call('tasks.create', { conversationId: chat.id, title: 'Write the menu card', to: lena.id });
  const secret = await rpc.call('tasks.create', { conversationId: other.id, title: 'Unrelated work [[hang:bash]]', to: manager.id });
  await until('the other chat\'s task to run', async () => (await rpc.call('agents.activity')).some((run) => run.taskId === secret.id));

  // ---- each job its line; the question first, the waiting ones folded, nothing of the other chat
  const fold = bar.locator('.work-rest');
  await fold.waitFor({ timeout: 15_000 });
  const rows = () => bar.locator('.work-job').evaluateAll((all) => all.map((row) => ({ place: ['need', 'line'].find((name) => row.classList.contains(name)), text: row.innerText.replace(/\s+/g, ' ').trim(), stop: Boolean(row.querySelector('.stop-run')) })));
  const short = await rows();
  assert.deepEqual(short.map((row) => row.place), ['need', 'line', 'line'], `the question first, then two jobs: ${JSON.stringify(short)}`);
  await until('the rest in a few words', async () => /^2 more · 2 open$/.test((await fold.innerText()).replace(/\s+/g, ' ').trim()));
  assert.ok((await bar.boundingBox()).height <= 110, 'closed it is no higher than about four lines');
  await shot('01-short');
  await fold.click();
  await until('all jobs, opened by the last sentence', async () => (await rows()).length === 7);
  assert.match(await fold.innerText(), /Show less/);
  const every = await rows();
  const first = every.slice(0, 5);
  assert.deepEqual(first.map((row) => row.place), ['need', 'line', 'line', 'line', 'line'], 'only the question stands out, and first');
  assert.ok(every.slice(5).some((row) => row.text.includes('Design the flyer')) && every.slice(5).some((row) => row.text.includes('Write the menu card')), 'the two that are open stand last, by their names');
  assert.match(first[0].text, /Which logo goes on the new website\?/);
  assert.ok(first.slice(1).every((row) => row.stop), 'every running job has its own Stop');
  for (const title of parts) assert.equal(first.filter((row) => row.text.includes(title)).length, 1, `${title}: one entry`);
  assert.doesNotMatch(await bar.innerText(), /Unrelated|nothing needed/i);
  const colours = await page.evaluate(() => {
    const fill = (el) => getComputedStyle(el).backgroundColor;
    const ink = (el) => getComputedStyle(el).color;
    return { need: ink(document.querySelector('.work-job.need .work-words')), others: [...document.querySelectorAll('.work-job:not(.need) .work-words')].map(ink), boxes: [...document.querySelectorAll('.work-view, .work-job')].map(fill), chips: [...document.querySelectorAll('.work-chip')].map((el) => el.textContent.trim()) };
  });
  assert.ok(colours.others.length > 0 && !colours.others.includes(colours.need), `only the question has a colour of its own: ${JSON.stringify(colours)}`);
  assert.ok(colours.boxes.every((fill) => fill === 'rgba(0, 0, 0, 0)'), `nothing stands in a box: ${JSON.stringify(colours)}`);
  assert.deepEqual(colours.chips, ['Answer'], 'one visible way to the answer');
  await shot('01-light');

  // ---- its tap leads to the question itself
  const question = (await rpc.call('tasks.list', { includeSteps: true })).find((entry) => entry.title === 'Which logo goes on the new website?');
  await bar.locator('.work-job.need .work-tap').click();
  await page.waitForFunction((id) => location.hash === '#/tasks/' + id, question.id, { timeout: 10_000 });
  await page.getByText('Bread sign', { exact: true }).first().waitFor({ timeout: 10_000 });
  await shot('01-question');
  await page.evaluate(() => history.back());
  await page.waitForFunction((id) => location.hash.includes(id), chat.id, { timeout: 10_000 });
  await fold.waitFor({ timeout: 15_000 });

  const line = (title) => bar.locator('.work-job', { hasText: title });
  // ---- Pause of one waiting task: only that one, and Resume in the same place
  await line('Design the flyer').hover(); // with a mouse the action stands where the time was
  const hold = line('Design the flyer').locator('.stop-run.hold');
  assert.match(await hold.innerText(), /Pause/);
  await hold.click();
  await line('Design the flyer').locator('.stop-run.hold', { hasText: 'Resume' }).waitFor({ timeout: 10_000 });
  const task = async (id) => (await rpc.call('tasks.list', { includeSteps: true })).find((entry) => entry.id === id);
  assert.equal((await task(flyer.id)).waitingOn?.on, 'paused');
  assert.equal((await task(menu.id)).status, 'open', 'her other task is as it was');
  assert.match(await line('Design the flyer').innerText(), /paused/i);
  assert.equal(await working(), 4);
  await shot('02-unfolded');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('03-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await line('Design the flyer').locator('.stop-run.hold').click();
  await line('Design the flyer').locator('.stop-run.hold', { hasText: 'Pause' }).waitFor({ timeout: 10_000 });

  // ---- while somebody looks: how far the work is, as a graphic beside two words; the step is in the title
  await sleep(Math.max(0, began + FIRST_MS + 4_000 - Date.now()));
  await until('the progress line', async () => { await rpc.call('chats.look', { id: chat.id }); return bar.locator('.work-mini.steps').count(); }, 40_000).catch(async (err) => {
    await shot('04-missing');
    throw new Error(err.message + ': ' + JSON.stringify(await rpc.call('agents.activity')));
  });
  const drawn = bar.locator('.work-job', { has: page.locator('.work-mini.steps') });
  assert.equal((await drawn.locator('.work-say').innerText()).trim(), 'Booking page');
  assert.equal(await drawn.locator('.work-mini.steps > i').count(), 3, 'a piece for each page');
  assert.match((await drawn.locator('.work-mini').getAttribute('aria-label')) ?? '', /0 of 3 pages/, 'the graphic says it to a screen reader too');
  await shot('04-graphic');
  const told = bar.locator('.work-job', { has: page.locator(`.work-tap[data-run-id="${await drawn.locator('.work-tap').getAttribute('data-run-id')}"]`) });
  await told.locator('.work-tap').click();
  assert.equal((await told.locator('.work-say').innerText()).trim(), STAGE, 'opened, the whole sentence');
  assert.equal((await told.locator('.work-picture .work-amount').innerText()).trim(), '0 of 3 pages');
  assert.ok(((await told.locator('.work-tap').getAttribute('title')) ?? '').split('\n').length >= 3, 'its step and what it runs on stay in the title');
  await shot('04-progress');

  // ---- phone width: on screen, nothing scrolls sideways, every control in reach
  await size(360, 800);
  await page.waitForTimeout(800);
  await bar.waitFor();
  const phone = await page.evaluate(() => {
    const box = document.querySelector('.work-view').getBoundingClientRect();
    const out = [...document.querySelectorAll('.work-head, .work-view .stop-run, .work-picture, .work-rest')].filter((el) => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < 0; }).length;
    return { left: box.left, right: box.right, bottom: box.bottom, width: innerWidth, height: innerHeight, out, page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  assert.ok(phone.left >= 0 && phone.right <= phone.width + 0.5 && phone.bottom <= phone.height && phone.out === 0 && phone.page <= 1, JSON.stringify(phone));
  const narrow = await told.evaluate((job) => {
    const amount = job.querySelector('.work-amount'), track = job.querySelector('.work-track').getBoundingClientRect();
    const words = job.querySelector('.work-words').getBoundingClientRect();
    return {
      fullCount: amount.scrollWidth <= amount.clientWidth,
      barUnderWords: track.top >= words.bottom - 1, longBar: track.width >= 100, barBesideCount: track.right <= amount.getBoundingClientRect().left,
    };
  });
  assert.deepEqual(narrow, { fullCount: true, barUnderWords: true, longBar: true, barBesideCount: true });
  await told.locator('.work-tap').click();
  await drawn.waitFor();
  assert.ok((await drawn.locator('.work-head').boundingBox()).height <= 32, 'closed, the words and the graphic share one line');
  const titleFits = await line(contact).evaluate((job) => {
    const words = job.querySelector('.work-words').getBoundingClientRect();
    return words.right <= job.getBoundingClientRect().right + 0.5 && words.height <= 32
      && getComputedStyle(job.querySelector('.work-end')).opacity === '0' && job.querySelector('.work-tap').title.includes('in all');
  });
  assert.ok(titleFits, 'a long part name stays on its line; the time is in the title');
  await shot('05-phone');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('06-phone-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(1280, 820);

  // ---- Stop on one part ends that part; the others and the agent's own turn work on
  // setSize returns before Shell replaces MobileShell. A press on the outgoing button can lose focus before Enter.
  await page.locator('.shell .work-job', { hasText: 'Prices page' }).locator('.stop-run').press('Enter');
  await line('Prices page').waitFor({ state: 'detached', timeout: 20_000 });
  await page.waitForFunction(() => document.activeElement?.matches('.work-tap, .work-rest'));
  const [group] = await rpc.call('splits.list', { agentId: lena.id });
  assert.deepEqual([...group.splits].sort((a, b) => a.idx - b.idx).map((part) => [part.title, part.status === 'running']), [['Home page', true], ['Prices page', false], [contact, true]]);
  // A stopped part can wake the parent's waiting split call. The demo parent then returns normally.
  await line('Home page').waitFor();
  await line(contact).waitFor();
  assert.ok(await working() >= 2, 'both siblings work on');

  // ---- answered: the emphasis is gone, the work stays
  await rpc.call('tasks.finish', { id: question.id, answer: { choice: 'bread' } });
  await bar.locator('.work-job.need').waitFor({ state: 'detached', timeout: 15_000 });
  assert.ok(await working() >= 1, 'her work goes on');
  await shot('07-answered');

  // ---- the one Stop (ui/chat/ChatStop.tsx), in another chat of hers: that chat says nothing of the work, one press ends all of it
  const quiet = await rpc.call('chats.create', { title: 'Weekly video', agentIds: [manager.id, lena.id] }); // two agents: a 1:1 shows her name instead
  const go = async (id, title) => {
    await page.evaluate((to) => { location.hash = `#/chat/${to}`; }, id);
    await page.waitForFunction((want) => document.querySelector('.chat-header .chat-title')?.textContent?.trim() === want, title, { timeout: 10_000 });
  };
  await go(quiet.id, 'Weekly video');
  await bar.locator('.work-stop').waitFor({ timeout: 10_000 });
  assert.equal(await bar.locator('.work-tap').count(), 0, 'no job of the other chat');
  assert.equal((await bar.innerText()).trim(), 'Working elsewhere', 'and nothing of what it is about');
  await bar.locator('.work-stop').click();
  await page.locator('.work-view[data-state="stopped"]').waitFor({ timeout: 20_000 });
  assert.equal(await working(), 0, 'nobody works any more');
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.work-view[data-state="stopped"]').waitFor({ timeout: 10_000 });
  assert.equal(await bar.locator('.work-tap').count(), 0, 'the jobs of the first chat ended too');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((entry) => !/Autofill|DevTools|Electron Security Warning/i.test(entry));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
