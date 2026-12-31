// The person's own to-dos stand first on the Tasks page; the agents' work that waits for them is one folded line under them,
// open by itself only while they have no to-do of their own (31.12.2026: twelve such lines stood above his two to-dos).
// The real page and styles with made-up tasks, on a phone's and a window's width.
// Run: node --test test/ui/task-waits.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS;
const TITLE = 'Agents wait for your answer';

function fixtures() {
  const now = Date.now();
  const task = (i, title, patch) => ({
    id: `1.1.${20 + i}`, rev: 1, title, kind: 'todo', notes: '', createdBy: '1.1.2', assigneeKind: 'human', priority: 0, createdAt: now - 9000 + i,
    updatedAt: now, sort: i, steps: [], progress: { done: 0, total: 0 }, running: false, conversationTitle: '', ledger: {}, status: 'open', ...patch,
  });
  const waits = (i, title, why) => task(i, title, { assigneeKind: 'agent', assigneeId: '1.1.2', status: 'waiting', waitingOn: { on: 'who', who: 'human', why, since: now } });
  return [
    waits(0, 'Print the flyers', 'Anna: which paper, matt or glossy?'),
    waits(1, 'Try the new meeting room', `Anna Berg: one meeting with laptop and phone. ${'Tell me whether both hear each other and how long it took. '.repeat(6)}`),
    task(2, 'Sign the lease', { notes: 'The landlord needs it by Friday.' }),
    task(3, 'Buy flour', { createdBy: 'human' }),
  ];
}

test('Tasks: the own to-dos first, the agents\' waits folded under them', { timeout: 120_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { TasksPage } from './src/ui/tasks/TasksPage.tsx';
      import { replaceTasks } from './src/ui/lib/task-map.ts';
      import { session } from './src/ui/lib/session.ts';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { loaded, isMobile, allAgents, settings } from './src/ui/lib/store.ts';
      window.start = ({ phone, tasks }) => {
        rpc.call = async () => [];
        session.value = { kind: 'device', secure: true, device: 'sample', allowedMethods: [] };
        loaded.value = true;
        isMobile.value = phone;
        if (phone) {
          document.body.className = 'mobile-shell';
          document.querySelector('#root').className = 'mobile-main';
        }
        settings.value = { profile: { name: 'Anna Berg' } };
        allAgents.value = [{ id: '1.1.2', name: 'Felix' }];
        window.setTasks = (list) => replaceTasks([list], true);
        window.setTasks(tasks);
        render(h(TasksPage, {}), document.querySelector('#root'));
      };
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  for (const [width, height] of [[360, 780], [1180, 800]]) {
    const phone = width < 500;
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: phone });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root" style="display:flex;height:100dvh;flex-direction:column"></div></body>' });
    });
    if (!phone) await page.addInitScript(() => { window.workforce = { connect() {}, platform: 'win32' }; });
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    const tasks = fixtures();
    await page.evaluate((data) => window.start(data), { phone, tasks });

    const titles = () => page.locator('.tasks-list .todo-title').allInnerTexts();
    const fold = page.getByRole('button', { name: `${TITLE} 2` });
    const capture = async (name) => {
      for (const theme of ['light', 'dark']) {
        await page.evaluate(async (value) => { document.documentElement.dataset.theme = value; await document.fonts.ready; }, theme);
        if (shots) await page.screenshot({ path: path.join(shots, `${name}-${width}-${theme}.png`), animations: 'disabled' });
      }
    };

    await fold.waitFor();
    assert.equal(await fold.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(await titles(), ['Sign the lease', 'Buy flour'], 'only their own while it is folded');
    await capture('waits-folded');

    await (phone ? fold.tap() : fold.click());
    assert.deepEqual(await titles(), ['Sign the lease', 'Buy flour', 'Print the flyers', 'Try the new meeting room']);
    const row = page.getByRole('list', { name: TITLE }).getByRole('listitem');
    assert.match(await row.nth(0).innerText(), /^Print the flyers\s+Which paper, matt or glossy\?\s+Felix waits for you\s+Open$/);
    const lines = await row.nth(1).locator('.todo-overview').evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
    assert.ok(lines <= 2, `a long reason takes two lines at most, not ${lines}`);
    await capture('waits-open');

    await (phone ? fold.tap() : fold.click());
    assert.deepEqual(await titles(), ['Sign the lease', 'Buy flour'], 'a click folds it again');
    assert.deepEqual(errors, []);
    await page.close();
  }

  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><div id="root"></div></body>' }));
  await page.goto('http://127.0.0.1/');
  await page.addScriptTag({ content: script.text });
  await page.evaluate((data) => window.start(data), { phone: true, tasks: fixtures().slice(0, 2) });
  assert.equal(await page.getByRole('button', { name: `${TITLE} 2` }).getAttribute('aria-expanded'), 'true', 'nothing of their own: the waits stand open');
  assert.equal(await page.getByText('Nothing to do.').count(), 0);
  await page.evaluate(() => window.setTasks([]));
  await page.getByText('Nothing to do.').waitFor();
});
