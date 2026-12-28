// The real Tasks page and styles, with a paired device session and a local stand-in for the task RPCs.
// Set SCREENSHOTS to keep pictures; WATCH_BASE=1 also permits a comparison run on a build without the control.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS;
const sources = [
  ['Track stock', { page: 'https://shop.example.invalid/catalog', part: 'Available' }],
  ['Check new files', { folder: '/sample/documents/' + 'reports'.repeat(18) }],
  ['Find receipts', { mail: { subject: 'Receipt' } }],
  ['Check deliveries', { notification: { app: 'Shipping', text: 'Delivered' } }],
  ['Sync orders', { hook: '' }],
  ['Old task', { folder: '/sample/archive' }],
];
const address = 'https://example.invalid/hook/sample';
const since = 1700000000000;
const ref = (i) => ({ id: '1.1.' + (10 + i), rev: 3, since: since + i });

function fixtures() {
  const now = Date.now();
  return sources.map(([title, on], i) => ({
    id: ref(i).id, rev: ref(i).rev, title, kind: 'todo', notes: '', createdBy: 'human',
    assigneeKind: 'agent', assigneeId: '1.1.2', priority: 0, createdAt: since, updatedAt: now,
    sort: i, steps: [], progress: { done: 0, total: 0 }, running: false, conversationTitle: '',
    ledger: { watch: { since: ref(i).since, on } }, status: 'open',
    ...(i === 1 && { status: 'waiting', waitingOn: { on: 'paused', who: 'human', why: 'Paused', since } }),
    ...(i === 5 && { status: 'done', completedAt: now }),
  }));
}

test('Tasks: inspect watches, reveal an address on demand and stop just one watch', { timeout: 120_000 }, async (t) => {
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
      import { loaded, isMobile, allAgents } from './src/ui/lib/store.ts';
      window.start = ({ phone, tasks, address }) => {
        window.calls = [];
        rpc.call = async (method, params) => {
          if (method === 'tasks.watchUrl' || method === 'tasks.stopWatch') {
            window.calls.push({ method, params });
            if (method === 'tasks.watchUrl') return { url: address };
            const task = tasks.find(t => t.id === params.id);
            return { ...task, rev: task.rev + 1, ledger: {} };
          }
          return [];
        };
        session.value = { kind: 'device', secure: true, device: 'sample',
          allowedMethods: ['tasks.watchUrl', 'tasks.stopWatch'] };
        loaded.value = true;
        isMobile.value = phone;
        if (phone) {
          document.body.className = 'mobile-shell';
          document.querySelector('#root').className = 'mobile-main';
        }
        allAgents.value = [{ id: '1.1.2', name: 'Assistant' }];
        replaceTasks([tasks.map(t => ({ ...t, ledger: {} }))], true);
        window.addWatches = () => replaceTasks([tasks], true);
        render(h(TasksPage, {}), document.querySelector('#root'));
      };
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  for (const [width, height] of [[360, 780], [412, 850], [1180, 800]]) {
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
    await page.evaluate((data) => window.start(data), { phone, tasks: fixtures(), address });
    await page.locator('.tasks-list').waitFor();

    const toggle = page.locator('button.task-watches');
    const rows = page.locator('button.watch-row');
    const row = (i) => rows.filter({ hasText: sources[i][0] });
    const detail = page.locator('.watch-detail');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const press = (control) => phone ? control.tap() : control.click();
    const fits = async () => {
      const overflow = await page.locator('.tasks-list, .task-watches, .watch-row, .watch-detail').evaluateAll((elements) =>
        elements.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth + 1 ||
          e.getBoundingClientRect().left < -1).map((e) => [e.className, e.scrollWidth, e.clientWidth]));
      assert.deepEqual(overflow, [], 'horizontal overflow at ' + width);
    };
    const capture = async (name) => {
      for (const theme of ['light', 'dark']) {
        await page.evaluate(async (theme) => { document.documentElement.dataset.theme = theme; await document.fonts.ready; }, theme);
        await fits();
        if (shots) await page.screenshot({ path: path.join(shots, name + '-' + width + '-' + theme + '.png'), animations: 'disabled' });
      }
    };
    assert.equal(await toggle.count(), 0);
    await capture('without-watches');
    await page.evaluate(() => window.addWatches());
    await page.evaluate(() => new Promise(requestAnimationFrame));
    if (process.env.WATCH_BASE === '1' && !(await toggle.count())) {
      await capture('base');
      assert.deepEqual(errors, []);
      await page.close();
      continue;
    }
    await press(toggle);
    await rows.first().waitFor();
    assert.equal(await rows.count(), 5);
    for (let i = 0; i < 5; i++) assert.equal(await row(i).count(), 1);
    assert.equal(await row(5).count(), 0);
    assert.match(await row(1).innerText(), /paused/i);
    const inset = await row(0).evaluate(e => e.querySelector('.watch-label').getBoundingClientRect().left - e.getBoundingClientRect().left);
    assert.ok(inset <= 38, 'title starts just after the caret');
    await press(row(0));
    await detail.getByText(/example\.invalid/).first().waitFor();
    await button('Open task').waitFor();
    await capture('with-watches');

    await press(row(1));
    await detail.getByText(/sample\/documents/).waitFor();
    await fits();
    await press(row(3));
    await detail.getByText(/Shipping.*Delivered/).waitFor();
    await press(row(4));
    await button('Show address').waitFor();
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    const revealed = detail.getByText(address, { exact: true });
    assert.equal(await revealed.count(), 0);
    await press(button('Show address'));
    await revealed.waitFor();
    await fits();
    await press(row(2));
    await detail.getByText(/Receipt/).first().waitFor();
    assert.equal(await revealed.count(), 0);
    await press(button('Stop watch'));
    await button('Yes, stop').waitFor();
    await fits();
    const shown = { method: 'tasks.watchUrl', params: ref(4) };
    assert.deepEqual(await page.evaluate(() => window.calls), [shown]);
    await press(button('Yes, stop'));
    await row(2).waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => window.calls), [shown, { method: 'tasks.stopWatch', params: ref(2) }]);
    assert.equal(await rows.count(), 4);
    for (const i of [0, 1, 3, 4]) assert.equal(await row(i).count(), 1);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
