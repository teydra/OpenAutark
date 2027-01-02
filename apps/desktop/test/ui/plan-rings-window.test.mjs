// The phone's top row with the plan icon and the Settings gear (shell/PlanRings.tsx): the real phone frame
// (MobileShell.tsx) and its real styles in a real renderer. What it holds: the row fits a narrow phone with nothing
// overlapping; the icon is one ring for each provider in use, each with its line, an unknown share none; a tap widens it into a bubble that stays inside
// the row and moves nothing below, every plan with its percent and reset, the last one a swipe away; a second tap, a tap
// beside it, Back and Escape make it the icon again; its arrow and the gear open Settings; without a reading there is no icon and
// the gear stays. Made-up names and numbers. SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';

/** What the frame draws besides its top row, as stand-ins. */
const FRAME = {
  './views.ts': `import { h } from 'preact';
    const TITLES = { chats: 'Chats', calls: 'Meetings', settings: 'Settings' }; // the longest real title
    export const phoneView = (at) => ({ key: at.view, pushed: false, title: TITLES[at.view] ?? 'Chats', back: at.view === 'settings' ? 'tasks' : undefined,
      body: h('p', {}, at.view) });`,
  './Rail.tsx': `export const destinations = new Proxy({}, { get: () => ({ icon: 'chat-circle', views: [], open() {} }) }); export const navBadge = () => 0;`,
  './StatusLine.tsx': 'export const StatusLine = () => null;',
  './UpdateButton.tsx': 'export const UpdateButton = () => null;',
  '../feedback/cell.tsx': `export const feedbackCells = () => [{ id: 'feedback', icon: 'megaphone', label: 'Feedback', onClick() {} }];`,
  '../workspace/attention.ts': 'export const workspaceAttention = { value: false };',
  '../workspace/phone-swipe.ts': 'export const chatSwipe = () => undefined; export const watchChatSwipe = () => undefined;',
  '../workspace/phone-tabs.ts': 'export const phonePane = () => window.hasPane === true;',
  '../workspace/WorkspacePane.tsx': 'export const WorkspacePane = () => null;',
  '../onboarding/TermsCard.tsx': 'export const TermsCard = () => null; export const termsAsked = { value: false };',
  '../calls/calls-list-store.ts': 'export const watchCalls = () => undefined;',
  '../calls/CallPill.tsx': 'export const CallPillRow = () => null;',
  '../plugins/BarIcon.tsx': 'export const TabDashboards = () => null;',
  '../chat/message-tools.ts': 'export const canReply = () => false; export const reply = () => false;',
};
const frame = {
  name: 'frame',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^\.\.?\// }, ({ path: at, importer }) => (/MobileShell\w*\.tsx$/.test(importer) && FRAME[at] ? { path: at, namespace: 'frame' } : undefined));
    esbuild.onLoad({ filter: /.*/, namespace: 'frame' }, ({ path: at }) => ({ contents: FRAME[at], loader: 'js', resolveDir: root }));
  },
};

const NAMES = { chats: 'Chats', calls: 'Meetings', settings: 'Settings' };

test('the phone top row: the plan icon and the Settings gear', { timeout: 300_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    plugins: [frame],
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { MobileShell } from './src/ui/shell/MobileShell.tsx';
      import { isMobile } from './src/ui/lib/platform.ts';
      import { navigate, route } from './src/ui/lib/router.ts';
      import { closeBackLayer } from './src/ui/lib/back-layers.ts';
      import { bubbleState } from './src/ui/pwa/bubble-handle.tsx';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { session } from './src/ui/lib/session.ts';
      import { settings, usage } from './src/ui/lib/store.ts';
      rpc.call = async (method) => (method === 'usage.list' ? usage.value : { ok: true });
      rpc.on = () => () => {};
      window.bubble = () => { bubbleState.value = { available: true, out: false }; }; // what the app says once it has phone use
      window.back = closeBackLayer; // what the phone's Back does first
      window.show = (plans) => {
        session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: ['usage.list'] };
        settings.value = { profile: { name: 'Test Person', company: 'Harbor Lab' } };
        usage.value = plans;
        isMobile.value = true;
        rpc.status.value = 'open';
        navigate({ view: 'chats' });
        window.route = route;
        window.go = (view) => navigate({ view });
        render(h(MobileShell, {}), document.getElementById('root'));
      };
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  const NOW = Date.now();
  const window5h = (left) => ({ readAt: NOW, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 100 - left, resetsAt: NOW + 7_500_000 }] });
  const plan = (accountId, provider, name, left, more = {}) => ({ accountId, provider, label: name, name, active: false, weeklyRemainingPercent: left, ...more });
  const inDays = (days) => ({ weeklyResetsAt: NOW + days * 86_400_000 + 46_800_000 });
  const PLANS = [
    plan('a1', 'claude', 'Studio', 62, { active: true, limits: window5h(34), ...inDays(3) }),
    plan('a2', 'claude', 'Home', 18, inDays(2)),
    plan('a3', 'codex', 'Workshop', 91, { active: true, ...inDays(5) }),
    plan('a4', 'codex', 'Spare', 40, { weeklyResetsAt: NOW - 60_000 }),
  ];

  const start = async (plans, width = 360) => {
    const context = await browser.newContext({ viewport: { width, height: 740 }, deviceScaleFactor: 2, hasTouch: true, userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' });
    const page = await context.newPage();
    await page.clock.setFixedTime(NOW); // the times to a reset stay the same however long the run takes
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate((given) => window.show(given), plans);
    await page.locator('.mobile-top').waitFor();
    const theme = (value) => page.evaluate((given) => { document.documentElement.dataset.theme = given; }, value);
    await theme('light');
    const shoot = async (name) => {
      if (!shots) return;
      for (const look of ['light', 'dark']) { await theme(look); await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) }); }
      await theme('light');
    };
    return { page, errors, shoot };
  };

  /** Every button of the top row lies inside the screen, and no two of them overlap. */
  const fits = async (page, width) => {
    const boxes = await page.locator('.mobile-top button:visible').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON()));
    assert.ok(boxes.every((box) => box.left >= 0 && box.right <= width + 0.5), `inside ${width}px: ${JSON.stringify(boxes)}`);
    const sorted = boxes.sort((a, b) => a.left - b.left);
    assert.ok(sorted.every((box, i) => i === 0 || box.left >= sorted[i - 1].right - 0.5), `no overlap at ${width}px: ${JSON.stringify(sorted)}`);
  };

  /** The bubble lies inside the top row, on the screen and beside the title. */
  const inRow = async (page, list, width) => {
    const box = await list.locator('.plan-bubble').boundingBox();
    const row = await page.locator('.mobile-top').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `on the screen: ${JSON.stringify(box)}`);
    assert.ok(box.y >= row.y && box.y + box.height <= row.y + row.height + 0.5, `inside the row: ${JSON.stringify([box, row])}`);
    const title = await page.locator('.mobile-top .frame-header-text').evaluate((one) => {
      const words = document.createRange();
      words.selectNodeContents(one);
      return words.getBoundingClientRect().right;
    });
    assert.ok(box.x >= title, `the title stays whole: ${JSON.stringify([box, title])}`);
  };
  const grown = (page) => page.waitForFunction(() => document.querySelector('.plan-bubble')?.getAnimations().every((one) => one.playState === 'finished'));

  /** A finger drags the plans to the left until the last one is whole, as often as it takes. */
  const swipeToEnd = async (page, list) => {
    const cdp = await page.context().newCDPSession(page);
    const plans = list.locator('ul');
    const box = await plans.boundingBox();
    const [y, from, step] = [box.y + box.height / 2, box.x + box.width - 14, (box.width - 28) / 6];
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const atEnd = () => plans.evaluate((one) => one.scrollLeft + one.clientWidth >= one.scrollWidth - 1);
    for (let drags = 0; drags < 12 && !(await atEnd()); drags++) {
      await touch('touchStart', from);
      for (let i = 1; i <= 6; i++) await touch('touchMove', from - i * step);
      await touch('touchEnd');
      await plans.evaluate(async (one) => { let at; do { at = one.scrollLeft; await new Promise((done) => setTimeout(done, 150)); } while (one.scrollLeft !== at); });
    }
    assert.ok(await atEnd(), 'swiped to the end');
  };

  await t.test(`the row fits 320px, the icon widens in the row and closes`, async () => {
    const { page, errors, shoot } = await start(PLANS, 320);
    const rings = page.getByRole('button', { name: /^Plans:/ });
    const list = page.getByRole('dialog', { name: 'Plans' });
    await rings.waitFor();
    await shoot(`header-320`);
    await fits(page, 320);
    assert.equal(await page.locator('.plan-rings circle').count(), 4, 'two providers in use: two rings, each with its track');
    assert.equal(await page.locator('.plan-rings .plan-ring-arc').count(), 2, 'and its line');
    const places = () => page.locator('.mobile-shell').evaluate((shell) => [...shell.querySelectorAll('*')].map((one) => { const box = one.getBoundingClientRect(); return [box.x, box.y, box.width, box.height]; }));
    const before = await places();
    const icon = await rings.boundingBox();
    await rings.tap();
    await list.waitFor();
    await grown(page);
    await inRow(page, list, 320);
    assert.deepEqual(await places(), before, 'nothing behind it moves');
    const rows = await list.locator('.plan-row').evaluateAll((all) => all.map((one) => [one.querySelector('.plan-row-name').textContent, one.querySelector('.plan-row-left').textContent.replace(' left, resets in ', ' ')]));
    assert.deepEqual(rows, [['Studio', '34% 2h'], ['Workshop', '91% 6d'], ['Home', '18% 3d'], ['Spare', '–']]);
    await shoot(`list-320`);
    await page.touchscreen.tap(icon.x + icon.width / 2, icon.y + icon.height / 2); // the second tap, where the icon was
    await list.waitFor({ state: 'detached' });
    const focused = () => rings.evaluate((one) => one === document.activeElement);
    await rings.tap();
    await list.waitFor();
    await page.evaluate(() => window.back());
    await list.waitFor({ state: 'detached' });
    assert.equal(await focused(), true, 'the icon has the focus again after Back');
    await rings.tap();
    await list.waitFor();
    await page.touchscreen.tap(320 / 2, 400); // beside it
    await list.waitFor({ state: 'detached' });
    await rings.tap();
    await list.waitFor();
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'detached' });
    assert.equal(await focused(), true, 'the icon has the focus again');
    await rings.tap();
    await list.getByRole('button', { name: 'Plan details in Settings' }).tap();
    await page.waitForFunction(() => window.route.value.view === 'settings' && window.route.value.section === 'models');
    await list.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  });

  const unread = { readAt: NOW, windows: [{ name: '5h', windowMinutes: 300 }] };
  const MANY = [
    ...PLANS,
    plan('a5', 'claude', 'Studio', 77, inDays(6)),
    plan('a6', 'claude', 'Travel', 5, inDays(1)),
    plan('a7', 'codex', 'Night', 55, inDays(4)),
    plan('a8', 'gemini-cli', 'Lab', 83, { active: true, ...inDays(7) }),
  ];
  const CASES = [['many', MANY, 3], ['unknown', [plan('u1', 'claude', 'Studio', undefined, { limits: unread })], 0]];
  for (const [kind, plans, arcs] of CASES) {
    await t.test(`${kind} at 320px: every plan is in the bubble`, async () => {
      const { page, errors, shoot } = await start(plans, 320);
      const rings = page.getByRole('button', { name: /^Plans:/ });
      await rings.waitFor();
      await fits(page, 320);
      assert.equal(await page.locator('.plan-rings .plan-ring-arc').count(), arcs, 'a line for each provider in use, none without a share');
      await shoot(`header-${kind}-320`);
      await rings.tap();
      const list = page.getByRole('dialog', { name: 'Plans' });
      await list.waitFor();
      await grown(page);
      assert.equal(await list.locator('.plan-row').count(), plans.length);
      if (kind === 'unknown') assert.equal(await list.locator('.plan-row-left').textContent(), '–');
      await inRow(page, list, 320);
      await shoot(`list-${kind}-320`);
      const last = list.locator('.plan-row').last();
      await swipeToEnd(page, list);
      const [end, more] = [await last.boundingBox(), await list.locator('.plan-more').boundingBox()];
      assert.ok(end.x >= 0 && end.x + end.width <= more.x + 1, `the last one is whole after a swipe: ${JSON.stringify([end, more])}`);
      if (kind === 'many') {
        await shoot(`list-${kind}-320-swiped`);
        for (const name of ['Studio 1', 'Studio 2']) assert.equal(await list.getByText(name, { exact: true }).count(), 1, name);
      }
      assert.deepEqual(errors, []);
    });
  }

  // The row as it is on a phone with phone use: the bubble's icon in front and six cells behind (28.12.2026: "Meeti…").
  // The font here is wider than a phone's: a title that does not fit in it needs the room it takes in Roboto, Android's font.
  const ROBOTO = { chats: 2.6, calls: 4.25 }; // in font sizes
  await t.test(`the bubble's icon in front: every title is whole at 360px and has one size in every tab`, async () => {
    const { page, errors, shoot } = await start(PLANS, 360);
    await page.evaluate(() => { window.hasPane = true; window.bubble(); });
    const title = page.locator('.mobile-top .frame-header-text');
    const sizes = [];
    for (const view of ['chats', 'calls']) {
      await page.evaluate((to) => window.go(to), view);
      await page.waitForFunction((want) => document.querySelector('.mobile-top .frame-header-title')?.textContent === want, NAMES[view]);
      await page.locator('.mobile-top [data-cell=bubble] button').waitFor();
      await page.getByRole('button', { name: /^Plans:/ }).waitFor();
      assert.equal(await page.locator('.mobile-top .frame-header-end > .frame-header-cell').count(), 6);
      await shoot(`bubble-${view}-360`);
      await fits(page, 360);
      const room = await title.evaluate((one) => {
        const words = document.createRange();
        words.selectNodeContents(one);
        return { words: words.getBoundingClientRect().width, box: one.getBoundingClientRect().width };
      });
      t.diagnostic(`${view} at 360px: ${JSON.stringify(room)}`);
      const size = await title.evaluate((one) => parseFloat(getComputedStyle(one).fontSize));
      assert.ok(room.words <= room.box + 1 || room.box >= size * ROBOTO[view], `${view}: the title has its room: ${JSON.stringify({ ...room, size })}`);
      sizes.push(size);
    }
    assert.equal(sizes[0], sizes[1], 'no title changes its size between tabs');
    assert.deepEqual(errors, []);
  });

  await t.test('the gear opens Settings', async () => {
    const { page, errors } = await start(PLANS);
    await page.getByRole('button', { name: 'Settings' }).tap();
    await page.waitForFunction(() => window.route.value.view === 'settings');
    assert.deepEqual(errors, []);
  });

  await t.test('no reading: no rings, the gear stays', async () => {
    const { page, errors, shoot } = await start([]);
    await page.getByRole('button', { name: 'Settings' }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^Plans:/ }).count(), 0);
    await shoot('header-no-plans');
    assert.deepEqual(errors, []);
  });
});
