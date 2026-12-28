// "Who is working" (team/WhoWorks.tsx) in the whole real frame (shell/Shell.tsx) with its real styles in a real renderer.
// What it holds: from the phone's first screen one line says how many work and one tap shows who; nobody at work takes no
// room; the line never covers the tab bar; who needs the person stands first; an agent's parts are one line; Stop ends one
// run and says its word; a line leads to the watches in Tasks when there are any; a tap on a line opens its task or chat, Back closes the view; a changing step moves nothing; an agent with only a
// job is there; a run this window may not read says "Working" and no more; a wide window shows the same view beside.
// Made-up names only. SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const MIN = 60_000;

/** Fills the window's own lists the way the runtime would; runs in the page. */
const PAGE = `
  import { h, render } from 'preact';
  import { Shell } from './src/ui/shell/Shell.tsx';
  import { agentJobs, jobDoor } from './src/ui/lib/agent-jobs.ts';
  import { conversations } from './src/ui/lib/chat-map.ts';
  import { devices } from './src/ui/lib/devices.ts';
  import { isMobile } from './src/ui/lib/platform.ts';
  import { navigate, route } from './src/ui/lib/router.ts';
  import { oneColumn } from './src/ui/tasks/page-state.ts';
  import { rpc } from './src/ui/lib/rpc.ts';
  import { session } from './src/ui/lib/session.ts';
  import { activity, allAgents, loaded, settings } from './src/ui/lib/store.ts';
  import { putTasks } from './src/ui/lib/task-map.ts';
  import { openWork } from './src/ui/lib/working.ts';
  import { closeWhoWorks } from './src/ui/team/WhoWorks.tsx';
  window.calls = [];
  // what this page asks beside the view stays unanswered, as on a slow line: nothing fails and nothing is made up
  rpc.call = (method, params) => { window.calls.push([method, params]); return ['runs.cancel', 'splits.stop'].includes(method) ? Promise.resolve({ ok: true }) : new Promise(() => {}); };
  rpc.on = () => () => {};
  window.fill = (data) => {
    activity.value = data.runs ?? [];
    agentJobs.value = data.jobs ?? [];
    openWork.value = data.open ?? [];
  };
  window.start = (data, phone) => {
    session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: ['runs.cancel', 'splits.stop', 'tasks.list', 'devices.list'] };
    settings.value = { profile: { name: 'Test Person', company: 'Harbor Lab' } };
    allAgents.value = data.agents;
    conversations.value = data.chats;
    putTasks(data.tasks);
    devices.value = [{ id: 'pc-2', name: 'Studio PC', kind: 'pc', status: 'online', self: false }];
    window.fill(data);
    window.stopped = [];
    jobDoor.value = { stop: async (job) => { window.stopped.push(job.id); }, detail: (job) => [h('p', { class: 'job-output' }, 'Output of ' + job.id),
      h('button', { type: 'button', class: 'link', onClick: () => { closeWhoWorks(); navigate({ view: 'chats' }); } }, 'Recent jobs')] };
    loaded.value = true;
    isMobile.value = phone;
    rpc.status.value = 'open';
    window.closeDoor = () => { jobDoor.value = {}; };
    window.go = navigate;
    window.toCalendar = () => { oneColumn.value = 'calendar'; };
    window.route = route;
    render(h(Shell, {}), document.getElementById('app'));
  };
`;

const NOW = Date.now();
const AGENTS = [['ada', 'Ada', 'Bookkeeping'], ['bo', 'Bo', 'Website'], ['cleo', 'Cleo', 'Research'], ['dev', 'Dev', 'App builder'], ['eli', 'Eli', 'Mail'], ['finn', 'Finn', 'Video'], ['gia', 'Gia', 'Travel']]
  .map(([id, name, role], color) => ({ id, name, role, avatar: { kind: 'initials', value: name.slice(0, 1), color: color % 6 }, mode: 'default', skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 1, updatedAt: 1 }));
const task = (id, title, assigneeId, more = {}) => ({
  id, kind: 'todo', title, notes: '', status: 'open', assigneeKind: 'agent', assigneeId, createdBy: 'human', priority: 0, ledger: {}, sort: 0, rev: 1,
  createdAt: NOW - 90 * MIN, updatedAt: NOW - 5 * MIN, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...more,
});
const TASKS = [
  task('t-tax', 'Sort the receipts for March', 'ada'),
  task('t-site', 'New opening hours on the website, in both languages and on the map', 'bo'),
  task('t-app', 'Build the phone app for the shop', 'dev'),
  task('t-video', 'Cut the garden film', 'finn'),
  task('t-ask', 'May Ada look into the folder “Documents”?', undefined, {
    assigneeKind: 'human', createdBy: 'system', ledger: { askedFor: 't-tax', askedRun: 'r-ada' },
    widget: { type: 'choice', question: 'May Ada look into the folder “Documents”?', options: [{ value: 'once', label: 'Allow once' }, { value: 'decline', label: 'No' }] },
  }),
  task('t-mine', 'Call the harbour office', undefined, { assigneeKind: 'human' }),
];
const member = (conversationId, memberId, kind) => ({ conversationId, memberId, kind, role: 'member', readSeq: 0, joinedAt: 1 });
const chat = (id, title, agents) => ({
  id, title, titleNamed: title !== '', createdBy: 'human', pinned: false, settings: {}, lastSeq: 1, lastMessageAt: NOW - 3 * MIN, createdAt: 1, updatedAt: NOW - 3 * MIN,
  members: [member(id, 'human', 'human'), ...agents.map((one) => member(id, one, 'agent'))], unread: 0, openTasks: 0,
});
const CHATS = [chat('c-cleo', '', ['cleo']), chat('c-plan', 'Spring plan', ['ada', 'bo'])];
const run = (agentId, minutes, more = {}) => ({ agentId, runId: `r-${agentId}`, note: '', startedAt: NOW - minutes * MIN - 20_000, ...more });
const part = (idx, title, step, more = {}) => run('dev', 12, { runId: `p-${idx}`, taskId: 't-app', step, split: { id: `s-${idx}`, groupId: 'g-1', idx, of: 3, parentRunId: 'r-dev', title }, ...more });
const RUNS = [
  run('ada', 4, { taskId: 't-tax', chats: ['t-tax'], step: 'Reading the folder Documents' }),
  run('bo', 38, { taskId: 't-site', chats: ['t-site'], step: 'Editing opening-hours.html' }),
  run('cleo', 2, { conversationId: 'c-cleo', chats: ['c-cleo'], step: 'Searching the web for ferry times' }),
  run('dev', 65, { taskId: 't-app', chats: ['t-app'], step: 'Waiting for the tests to end', waiting: true, stepSince: NOW - 6 * MIN }),
  part(1, 'Order page', 'Editing order.tsx'), part(2, 'Pictures', 'Making smaller pictures'), part(3, 'Tests', 'Running the tests'),
  run('eli', 1, { deviceId: 'pc-2' }), // a run elsewhere this window may not read: no step, no chat
];
const OPEN = [{ agentId: 'finn', open: 1, held: { why: 'Every plan is used up for now.', taskIds: ['t-video'], until: NOW + 90 * MIN } }];
const JOBS = [
  { id: 'j-1', agentId: 'dev', kind: 'command', label: 'Building the Android app', startedAt: NOW - 9 * MIN, state: 'running' },
  { id: 'j-3', agentId: 'dev', kind: 'cloud', label: 'Checking every page of the shop in three languages and on four phone sizes', startedAt: NOW - 5 * MIN, state: 'running', machineId: 'm-1' },
  { id: 'j-2', agentId: 'gia', kind: 'cloud', label: 'Testing the booking form', startedAt: NOW - MIN, state: 'queued', machineId: 'm-1' },
];
const BUSY = { agents: AGENTS, chats: CHATS, tasks: TASKS, runs: RUNS, open: OPEN };
const QUIET = { ...BUSY, runs: [], open: [] };
// the other place for the line, only for the comparison picture: under the top row instead of above the tab bar
const UNDER_TOP = '.mobile-shell > .mobile-top { order: -2; } .mobile-shell > .who-entry { order: -1; border-top: 0; border-bottom: 1px solid var(--line); }';

test('Who is working: one place on the phone', { timeout: 420_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({ stdin: { resolveDir: root, contents: PAGE } });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  const start = async (data, width = 360, height = 740) => {
    const phone = width < 700;
    const context = await browser.newContext({
      viewport: { width, height }, reducedMotion: 'reduce', deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, ...(phone ? { userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' } : {}),
    });
    t.after(() => context.close());
    const page = await context.newPage();
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="app"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate(([given, small]) => window.start(given, small), [data, phone]);
    await page.locator(phone ? '.mobile-shell' : '.shell').waitFor();
    const theme = (value) => page.evaluate((given) => { document.documentElement.dataset.theme = given; }, value);
    await theme('light');
    const shoot = async (name) => {
      if (!shots) return;
      await page.waitForTimeout(400); // a finger's mark on what was tapped has gone
      for (const look of ['light', 'dark']) { await theme(look); await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) }); }
      await theme('light');
    };
    return { page, errors, shoot, entry: page.getByRole('button', { name: /^Who is working:/ }), view: page.getByRole('dialog', { name: 'Who is working' }) };
  };
  const block = (view, name) => view.locator('.who-agent', { has: view.page().locator('.who-name', { hasText: new RegExp(`^${name}$`) }) });

  for (const width of [360, 412, 320]) {
    await t.test(`the first screen says how many, one tap shows who, at ${width}px`, async () => {
      const { page, errors, shoot, entry, view } = await start(QUIET, width, width === 412 ? 860 : 740);
      const bar = page.locator('.tab-bar');
      await bar.waitFor();
      assert.equal(await entry.count(), 0, 'nobody works: no line, no empty band');
      const before = await bar.boundingBox();
      await shoot(`before-${width}`);
      await page.evaluate((data) => window.fill(data), BUSY);
      await entry.waitFor();
      assert.equal(await entry.getAttribute('aria-label'), 'Who is working: 1 needs you, 4 working, 1 at a limit');
      assert.deepEqual(await bar.boundingBox(), before, 'the tab bar stays where it was');
      const line = await entry.boundingBox();
      assert.ok(line.y + line.height <= before.y + 0.5 && line.height >= 44, 'above the tab bar, big enough for a finger');
      const counts = entry.locator('.who-counts');
      assert.ok(await counts.evaluate((one) => one.scrollWidth <= one.clientWidth + 1), 'nothing cut');
      assert.deepEqual(await counts.locator('span:not(.who-ruler)').allInnerTexts(), ['1 needs you', '4 working', width === 320 ? '+1' : '1 at a limit']);
      await shoot(`first-screen-${width}`);
      if (shots && width !== 320) {
        const other = await page.addStyleTag({ content: UNDER_TOP });
        await shoot(`other-place-${width}`);
        await other.evaluate((one) => one.remove());
      }
      await entry.tap();
      await view.waitFor();
      await shoot(`view-${width}`);
      const wide = await view.evaluate((one) => [...one.querySelectorAll('.who-list *')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 0.5).map((el) => el.className));
      assert.deepEqual(wide, [], 'nothing reaches out of the screen');
      const small = await view.locator('.who-row > .stop-run').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).filter((box) => box.width < 44 || box.height < 44).length);
      assert.equal(small, 0, 'every Stop is big enough for a finger');
      assert.deepEqual(errors, []);
    });
  }

  await t.test('who needs the person is first; task, chat, step, time and PC in plain words', async () => {
    const { page, errors, entry, view } = await start(BUSY);
    await entry.tap();
    await view.waitFor();
    assert.deepEqual(await view.locator('.who-group > h3').allInnerTexts(), ['Needs you', 'At work', 'At a limit']);
    assert.deepEqual(await view.locator('.who-name').allInnerTexts(), ['Ada', 'Dev', 'Bo', 'Cleo', 'Eli', 'Finn']);
    assert.match(await block(view, 'Ada').innerText(), /Sort the receipts for March[\s\S]*Waits for you/);
    assert.match(await block(view, 'Bo').innerText(), /New opening hours[\s\S]*Editing opening-hours\.html[\s\S]*38 min/);
    assert.match(await block(view, 'Cleo').innerText(), /Chat with you[\s\S]*Searching the web for ferry times/);
    assert.equal((await block(view, 'Eli').locator('.who-lines').innerText()).replace(/\s+/g, ' ').trim(), 'Eli Working 1 min on Studio PC Stop', 'a run this window may not read says no more');
    assert.match(await block(view, 'Finn').innerText(), /Cut the garden film[\s\S]*Every plan is used up for now\. Next try/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('parts are one line under their agent and open; Stop ends one run or one part', async () => {
    const { page, errors, shoot, entry, view } = await start(BUSY);
    await entry.tap();
    const dev = block(view, 'Dev');
    const fold = dev.getByRole('button', { name: /3 parts working/ });
    assert.equal(await dev.locator('.who-row').count(), 1, 'folded');
    await fold.tap();
    assert.equal(await dev.locator('.who-row').count(), 4);
    await shoot('parts-open-360');
    await dev.locator('.who-under .stop-run').nth(1).tap();
    await view.getByRole('button', { name: 'Stop Bo', exact: true }).tap();
    const sent = await page.evaluate(() => window.calls.filter(([method]) => method === 'runs.cancel' || method === 'splits.stop'));
    assert.deepEqual(sent, [['splits.stop', { id: 's-2' }], ['runs.cancel', { runId: 'r-bo', agentId: 'bo', chatId: 't-site' }]]);
    assert.ok(await view.isVisible(), 'Stop opens nothing');
    assert.deepEqual(errors, []);
  });

  for (const width of [360, 412]) {
    await t.test(`Stop says its word beside every run at ${width}px, and "Stopping…" moves nothing`, async () => {
      const { page, errors, shoot, entry, view } = await start(BUSY, width);
      await entry.tap();
      await view.waitFor();
      const stops = view.locator('.who-row > .stop-run');
      const words = () => stops.evaluateAll((all) => all.map((one) => {
        const word = one.querySelector('span:not(.icon)');
        const [box, text] = [one, word].map((el) => el.getBoundingClientRect());
        return { text: word.textContent, seen: text.width > 0 && text.left >= box.left - 0.5 && text.right <= box.right + 0.5 };
      }));
      const before = await words();
      assert.ok(before.length >= 4, String(before.length));
      assert.deepEqual(before.filter((one) => one.text !== 'Stop' || !one.seen), [], 'the word is read on every one');
      await shoot(`stop-word-${width}`);
      const places = () => view.locator('.who-agent, .who-row, .who-row *:not(.stop-run *)').evaluateAll((all) => all.map((one) => { const { x, y, width: w, height } = one.getBoundingClientRect(); return [x, y, w, height]; }));
      const still = await places();
      await view.getByRole('button', { name: 'Stop Bo', exact: true }).tap();
      await view.getByRole('button', { name: 'Stopping Bo', exact: true }).waitFor();
      assert.deepEqual((await words()).filter((one) => !one.seen), [], '"Stopping…" is read whole');
      assert.deepEqual(await places(), still, 'nothing moves');
      await shoot(`stopping-${width}`);
      assert.deepEqual(errors, []);
    });

    await t.test(`one line leads to the watches in Tasks at ${width}px, none without a watch`, async () => {
      const none = await start(BUSY, width);
      await none.entry.tap();
      await none.view.waitFor();
      assert.equal(await none.view.getByRole('button', { name: /watch/i }).count(), 0, 'no watch: no line');
      const watch = (id, title, page, part) => task(id, title, 'gia', { ledger: { watch: { since: NOW - 60 * MIN, on: { page, part } } } });
      const mine = Array.from({ length: 24 }, (_, i) => task(`t-mine-${i}`, `Errand ${i + 1}`, undefined, { assigneeKind: 'human' }));
      const { page, errors, shoot, entry, view } = await start({ ...BUSY, tasks: [...TASKS, ...mine,
        watch('t-w1', 'Tell me when the ferry has seats', 'https://ferry.example.invalid/', 'Seats'), watch('t-w2', 'Watch the price of the tent', 'https://shop.example.invalid/', 'Price')] }, width);
      await page.evaluate(() => { window.toCalendar(); window.go({ view: 'chats' }); });
      await entry.tap();
      await view.waitFor();
      const line = view.getByRole('button', { name: '2 watches in Tasks' });
      await line.scrollIntoViewIfNeeded();
      await shoot(`watches-line-${width}`);
      const box = await line.boundingBox();
      assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width + 0.5, JSON.stringify(box));
      await line.tap();
      await view.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.route.value.view), 'tasks');
      const fold = page.locator('.task-watches[aria-expanded=true]');
      await fold.waitFor();
      await page.waitForFunction(() => { const at = document.querySelector('ul[aria-label=Watches]').getBoundingClientRect(); return at.top > 0 && at.bottom < document.querySelector('.who-entry').getBoundingClientRect().top; }, undefined, { timeout: 5000 });
      assert.deepEqual(await page.locator('ul[aria-label=Watches] .watch-label').evaluateAll((all) => all.map((one) => one.firstChild.textContent)), ['Tell me when the ferry has seats', 'Watch the price of the tent']);
      await shoot(`watches-tasks-${width}`);
      await fold.waitFor();
      await page.locator('.task-watches').tap();
      assert.equal(await page.locator('.task-watches').getAttribute('aria-expanded'), 'false', 'it still folds by hand');
      assert.deepEqual(errors, []);
    });
  }

  await t.test('a tap on a line goes to its task or chat, on a waiting one to its question; Back closes the view', async () => {
    const { page, errors, entry, view } = await start(BUSY);
    const to = async (name, want) => {
      await page.evaluate(() => window.go({ view: 'tasks' }));
      await entry.tap();
      await block(view, name).locator('.who-line').first().tap();
      await view.waitFor({ state: 'hidden' });
      const at = await page.evaluate(() => window.route.value);
      for (const [key, value] of Object.entries(want)) assert.equal(at[key], value, `${name}: ${JSON.stringify(at)}`);
    };
    await to('Bo', { view: 'tasks', task: 't-site' });
    await to('Cleo', { view: 'chat', id: 'c-cleo' });
    await to('Ada', { view: 'tasks', task: 't-ask' });
    await page.evaluate(() => window.go({ view: 'tasks' }));
    await entry.tap();
    await view.waitFor();
    await page.keyboard.press('Escape');
    await view.waitFor({ state: 'hidden' });
    assert.ok(await entry.isVisible(), 'back on the same screen');
    assert.deepEqual(errors, []);
  });

  await t.test('two questions at once: each row leads to its own; a part that waits stands before the folded ones', async () => {
    const ask = (id, askedRun) => ({ ...TASKS.find((one) => one.id === 't-ask'), id, ledger: { askedFor: 't-app', askedRun } });
    const runs = RUNS.map(({ taskId, ...one }) => (one.split ? one : { ...one, ...(taskId ? { taskId } : {}) })); // a part's run names no task
    const { page, errors, shoot, entry, view } = await start({ ...BUSY, runs, tasks: [...TASKS, ask('t-ask-2', 'p-2'), ask('t-ask-3', 'p-3')] });
    const dev = block(view, 'Dev');
    const opened = async (row, want) => {
      await page.evaluate(() => window.go({ view: 'tasks' }));
      await entry.tap();
      await row.tap();
      await view.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.route.value.task), want);
    };
    await entry.tap();
    await dev.getByRole('button', { name: /1 more part working/ }).waitFor();
    assert.equal(await dev.locator('.who-row.needs').count(), 2, 'only those that ask, without a tap');
    assert.equal(await dev.locator('.who-row').count(), 3);
    await shoot('part-asks-360');
    await page.keyboard.press('Escape');
    await view.waitFor({ state: 'hidden' });
    await opened(dev.locator('.who-line', { hasText: '#3 Tests' }), 't-ask-3');
    await opened(dev.locator('.who-line', { hasText: '#2 Pictures' }), 't-ask-2');
    await opened(dev.locator('.who-line', { hasText: 'Build the phone app' }), 't-app');
    assert.deepEqual(errors, []);
  });

  await t.test('letters twice as large: names whole in height, the step still has room', async () => {
    const runs = RUNS.map((one) => one.runId === 'p-3' ? { ...one, waiting: true } : one);
    const { page, errors, shoot, entry, view } = await start({ ...BUSY, runs });
    await page.evaluate(() => document.documentElement.style.setProperty('--ui-text', '2'));
    await entry.tap();
    await view.waitFor();
    const counts = block(view, 'Dev').locator('.who-fold .who-doing');
    assert.equal(await counts.textContent(), '2 parts working · 1 waiting');
    assert.ok(await counts.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), 'the whole part count fits');
    await counts.scrollIntoViewIfNeeded();
    await shoot('large-letters-360');
    const bad = await view.evaluate((one) => [
      ...[...one.querySelectorAll('.who-name')].filter((el) => parseFloat(getComputedStyle(el).lineHeight) < parseFloat(getComputedStyle(el).fontSize)),
      ...[...one.querySelectorAll('.who-doing')].filter((el) => el.clientWidth < 100),
      ...[...one.querySelectorAll('.who-list *')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 0.5),
    ].map((el) => `${el.className}: ${el.textContent}`));
    assert.deepEqual(bad, []);
    assert.deepEqual(errors, []);
  });

  await t.test('a step that changes, waits or goes moves no line', async () => {
    const { page, errors, entry, view } = await start(BUSY);
    await entry.tap();
    await view.waitFor();
    const places = () => view.locator('.who-agent').evaluateAll((all) => all.map((one) => { const { top, height } = one.getBoundingClientRect(); return [top, height]; }));
    const before = await places();
    const steps = ['Reading a very long file name that will never fit into one line on a phone.pdf', undefined, 'Waiting for the checks'];
    for (const step of steps) {
      await page.evaluate(([data, to]) => window.fill({ ...data, runs: data.runs.map((one) => (one.agentId === 'bo' ? { ...one, step: to, ...(to?.startsWith('Waiting') ? { waiting: true } : {}) } : one)) }), [BUSY, step]);
      assert.deepEqual(await places(), before, String(step));
    }
    assert.deepEqual(errors, []);
  });

  await t.test('jobs that go on without a turn: under their agent, with their output and their own Stop', async () => {
    const { page, errors, shoot, entry, view } = await start({ ...QUIET, jobs: JOBS });
    assert.equal(await entry.getAttribute('aria-label'), 'Who is working: 1 working, 1 waiting', 'counted without any turn');
    await entry.tap();
    assert.match(await block(view, 'Gia').innerText(), /Testing the booking form[\s\S]*Waiting to start · cloud machine/);
    await block(view, 'Dev').getByRole('button', { name: /Building the Android app/ }).tap();
    assert.equal(await view.locator('.job-output').innerText(), 'Output of j-1');
    await shoot('jobs-360');
    const link = await view.getByRole('button', { name: 'Recent jobs' }).boundingBox();
    assert.ok((await view.getByRole('button', { name: 'Stop this job' }).boundingBox()).y >= link.y + link.height - 0.5, 'Stop has its own line');
    await view.getByRole('button', { name: 'Stop this job' }).tap();
    assert.deepEqual(await page.evaluate(() => window.stopped), ['j-1']);
    await view.getByRole('button', { name: 'Recent jobs' }).tap();
    await view.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.route.value.view), 'chats', 'a link in an opened row leaves the view');
    assert.deepEqual(errors, []);
  });

  await t.test("a job's name has its own line, what it does stands whole under it", async () => {
    for (const width of [360, 412]) {
      const { page, errors, shoot, entry, view } = await start({ ...QUIET, jobs: JOBS }, width);
      await entry.tap();
      await view.waitFor();
      for (const door of ['open', 'closed']) {
        if (door === 'closed') await page.evaluate(() => window.closeDoor());
        assert.equal(await view.getByRole('button', { name: /booking form/ }).count(), door === 'open' ? 1 : 0, 'without actions a job is only read');
        const cut = await view.locator('.who-title, .who-doing').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent));
        assert.deepEqual(cut, [JOBS[1].label], `${width}px, ${door}: only a name longer than the screen is cut`);
        const { name, line } = await view.locator('.who-title', { hasText: 'every page' }).evaluate((one) => ({ name: one.getBoundingClientRect().width, line: one.parentElement.getBoundingClientRect().width }));
        assert.ok(name >= line - 17, 'a long name has the whole line');
        await shoot(`jobs-${door}-${width}`);
      }
      assert.deepEqual(errors, []);
    }
  });

  await t.test('the last one ends: the view says so, the line goes', async () => {
    const { page, errors, entry, view } = await start(BUSY);
    await entry.tap();
    await page.evaluate((data) => window.fill(data), QUIET);
    await view.getByText('Nobody is working right now.').waitFor();
    await page.keyboard.press('Escape');
    await view.waitFor({ state: 'hidden' });
    assert.equal(await entry.count(), 0);
    assert.deepEqual(errors, []);
  });

  await t.test('a wide window: the line at the foot of the sidebar, the view beside, both stay', async () => {
    const { page, errors, shoot, entry, view } = await start(BUSY, 1280, 800);
    await page.evaluate(() => window.go({ view: 'chats' }));
    await entry.waitFor();
    await shoot('pc-1280');
    await entry.click();
    await view.waitFor();
    await shoot('pc-1280-view');
    await block(view, 'Cleo').locator('.who-line').first().click();
    await page.waitForFunction(() => window.route.value.id === 'c-cleo');
    assert.ok(await view.isVisible(), 'it stays beside the chat');
    assert.deepEqual(errors, []);
  });
});
