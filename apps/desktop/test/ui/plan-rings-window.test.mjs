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
      header: at.view === 'calls' && !window.realCells ? () => ({ cells: [{ id: 'own', icon: 'phone', label: 'Own action', onClick() {} }] }) : undefined, body: h('p', {}, at.view) });`,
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

  // Invisible hit areas do not appear in bounding boxes. Probe both sides of each seam with rings and with Back.
  for (const width of [320, 360, 411]) {
    await t.test(`the phone's Profile tap area and its neighbours at ${width}px`, async () => {
      const { page, errors } = await start(PLANS, width);
      await page.getByRole('button', { name: /^Plans:/ }).waitFor();
      for (const view of ['chats', 'settings']) {
        if (view === 'settings') {
          await page.getByRole('button', { name: 'Settings' }).tap();
          await page.locator('.mobile-top .frame-header-lead button').waitFor();
        }
        await fits(page, width);
        const misses = await page.locator('.mobile-top').evaluate((row) => {
          const wrong = [];
          for (const button of row.querySelectorAll('.frame-header-cell > button')) {
            const cell = button.parentElement;
            const { left, right, top, height } = cell.getBoundingClientRect();
            const y = top + height / 2;
            const profile = button.matches('.profile-button');
            if (profile) {
              const pic = button.firstElementChild.getBoundingClientRect();
              if (pic.width !== 30 || pic.height !== 30 || Math.abs(pic.left + 15 - (left + right) / 2) > 0.5 || Math.abs(pic.top + 15 - y) > 0.5) wrong.push('picture');
            }
            for (const x of [left + 1, (profile ? left + 44 : right) - 1]) {
              for (const at of [y - 21, y, y + 21]) {
                if (!button.contains(document.elementFromPoint(x, at))) wrong.push([cell.dataset.cell, x, at]);
              }
            }
          }
          return wrong;
        });
        assert.deepEqual(misses, [], view);
      }
      const profile = page.getByRole('button', { name: 'Profile menu' });
      const box = await profile.boundingBox();
      await page.touchscreen.tap(box.x + 42, box.y + box.height / 2); // outside the visible button, inside the last cell's extra room
      await page.locator('.mobile-top .profile-button[aria-expanded=true]').waitFor({ timeout: 5000 });
      assert.deepEqual(errors, []);
    });
  }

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

  for (const width of [412, 360, 320]) {
    await t.test(`the row fits ${width}px, the icon widens in the row and closes`, async () => {
      const { page, errors, shoot } = await start(PLANS, width);
      const rings = page.getByRole('button', { name: /^Plans:/ });
      const list = page.getByRole('dialog', { name: 'Plans' });
      await rings.waitFor();
      await shoot(`header-${width}`);
      await fits(page, width);
      assert.equal(await page.locator('.plan-rings circle').count(), 4, 'two providers in use: two rings, each with its track');
      assert.equal(await page.locator('.plan-rings .plan-ring-arc').count(), 2, 'and its line');
      const places = () => page.locator('.mobile-shell').evaluate((shell) => [...shell.querySelectorAll('*')].map((one) => { const box = one.getBoundingClientRect(); return [box.x, box.y, box.width, box.height]; }));
      const before = await places();
      const icon = await rings.boundingBox();
      await rings.tap();
      await list.waitFor();
      await grown(page);
      await inRow(page, list, width);
      assert.deepEqual(await places(), before, 'nothing behind it moves');
      const rows = await list.locator('.plan-row').evaluateAll((all) => all.map((one) => [one.querySelector('.plan-row-name').textContent, one.querySelector('.plan-row-left').textContent.replace(' left, resets in ', ' ')]));
      assert.deepEqual(rows, [['Studio', '34% 2h'], ['Workshop', '91% 6d'], ['Home', '18% 3d'], ['Spare', '–']]);
      await shoot(`list-${width}`);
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
      await page.touchscreen.tap(width / 2, 400); // beside it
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
  }

  const unread = { readAt: NOW, windows: [{ name: '5h', windowMinutes: 300 }] };
  const MANY = [
    ...PLANS,
    plan('a5', 'claude', 'Studio', 77, inDays(6)),
    plan('a6', 'claude', 'Travel', 5, inDays(1)),
    plan('a7', 'codex', 'Night', 55, inDays(4)),
    plan('a8', 'gemini-cli', 'Lab', 83, { active: true, ...inDays(7) }),
  ];
  const CASES = [['one', [PLANS[0]], 1], ['many', MANY, 3], ['unknown', [plan('u1', 'claude', 'Studio', undefined, { limits: unread })], 0]];
  for (const [kind, plans, arcs] of CASES) {
    for (const width of [412, 360, 320]) {
      await t.test(`${kind} at ${width}px: every plan is in the bubble`, async () => {
        const { page, errors, shoot } = await start(plans, width);
        const rings = page.getByRole('button', { name: /^Plans:/ });
        await rings.waitFor();
        await fits(page, width);
        assert.equal(await page.locator('.plan-rings .plan-ring-arc').count(), arcs, 'a line for each provider in use, none without a share');
        await shoot(`header-${kind}-${width}`);
        await rings.tap();
        const list = page.getByRole('dialog', { name: 'Plans' });
        await list.waitFor();
        await grown(page);
        assert.equal(await list.locator('.plan-row').count(), plans.length);
        if (kind === 'unknown') assert.equal(await list.locator('.plan-row-left').textContent(), '–');
        await inRow(page, list, width);
        await shoot(`list-${kind}-${width}`);
        const last = list.locator('.plan-row').last();
        await swipeToEnd(page, list);
        const [end, more] = [await last.boundingBox(), await list.locator('.plan-more').boundingBox()];
        assert.ok(end.x >= 0 && end.x + end.width <= more.x + 1, `the last one is whole after a swipe: ${JSON.stringify([end, more])}`);
        if (kind === 'many') {
          await shoot(`list-${kind}-${width}-swiped`);
          for (const name of ['Studio 1', 'Studio 2']) assert.equal(await list.getByText(name, { exact: true }).count(), 1, name);
        }
        assert.deepEqual(errors, []);
      });
    }
  }

  await t.test('the bubble leaves the longest title whole at 360px', async () => {
    const { page, errors, shoot } = await start(MANY, 360);
    await page.evaluate(() => window.go('calls'));
    await page.waitForFunction((want) => document.querySelector('.mobile-top .frame-header-title')?.textContent === want, NAMES.calls);
    await page.getByRole('button', { name: /^Plans:/ }).tap();
    const list = page.getByRole('dialog', { name: 'Plans' });
    await list.waitFor();
    await grown(page);
    await inRow(page, list, 360);
    await shoot('list-meetings-360');
    assert.deepEqual(errors, []);
  });

  await t.test('with the largest text the bubble still fits the row and does not cover the title', async () => {
    const { page, errors, shoot } = await start(MANY, 360);
    await page.evaluate(() => { document.documentElement.style.setProperty('--ui-text', String(17 / 13)); window.go('calls'); });
    await page.waitForFunction((want) => document.querySelector('.mobile-top .frame-header-title')?.textContent === want, NAMES.calls);
    await page.getByRole('button', { name: /^Plans:/ }).tap();
    const list = page.getByRole('dialog', { name: 'Plans' });
    await list.waitFor();
    await grown(page);
    await shoot('list-large-text-360');
    await inRow(page, list, 360);
    const [plans, words] = await list.locator('ul').evaluate((one) => [one, one.querySelector('.plan-row-text')].map((el) => el.getBoundingClientRect().toJSON()));
    assert.ok(words.top >= plans.top && words.bottom <= plans.bottom && words.right <= plans.right, `the first plan is read whole: ${JSON.stringify([plans, words])}`);
    assert.deepEqual(errors, []);
  });

  await t.test('a phone on its side: the bubble stays clear of the camera cutout', async () => {
    const { page, errors, shoot } = await start(MANY, 740);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 40, right: 40 } });
    await page.getByRole('button', { name: /^Plans:/ }).tap();
    const list = page.getByRole('dialog', { name: 'Plans' });
    await list.waitFor();
    await grown(page);
    await shoot('list-cutout-740');
    await inRow(page, list, 740 - 40);
    assert.deepEqual(errors, []);
  });

  await t.test('a 600px desktop window: the bubble stays clear of the window buttons', async () => {
    const { page, errors, shoot } = await start(MANY, 600);
    await page.evaluate(() => {
      document.documentElement.dataset.platform = 'desktop';
      document.documentElement.style.setProperty('--caption-reserve', '138px');
    });
    await page.getByRole('button', { name: /^Plans:/ }).click();
    const list = page.getByRole('dialog', { name: 'Plans' });
    await list.waitFor();
    await grown(page);
    await inRow(page, list, 600 - 138);
    await shoot('list-desktop-600');
    assert.deepEqual(errors, []);
  });

  // the title is read whole with the Browser cell there too (the phone that shows its PC's tabs)
  for (const [view, rings, gear] of [['chats', 1, 1], ['calls', 0, 1], ['settings', 0, 0]]) {
    await t.test(`${view}: the title keeps its room beside the Browser cell`, async () => {
      const { page, errors, shoot } = await start(PLANS, 360);
      await page.evaluate((to) => { window.hasPane = true; window.go(to); }, view);
      // the words themselves are what an ellipsis cuts, not the box around them
      const title = page.locator('.mobile-top .frame-header-text');
      await page.waitForFunction((want) => document.querySelector('.mobile-top .frame-header-title')?.textContent === want, NAMES[view]);
      if (view !== 'settings') await page.getByRole('button', { name: 'Browser' }).waitFor();
      await shoot(`title-${view}`);
      await fits(page, 360);
      assert.ok(await title.evaluate((one) => one.scrollWidth <= one.clientWidth + 1), `${view}: the title is not cut`);
      assert.equal(await page.getByRole('button', { name: /^Plans:/ }).count(), rings);
      assert.equal(await page.locator('.mobile-top [data-cell=settings]').count(), gear);
      assert.deepEqual(errors, []);
    });
  }

  // the phone without its PC's tabs: the longest title there is, with a screen's own cell and the plans
  for (const width of [390, 360, 320]) {
    await t.test(`meetings without a PC: the title is whole at ${width}px`, async () => {
      const { page, errors, shoot } = await start(PLANS, width);
      await page.evaluate(() => window.go('calls'));
      await page.getByRole('button', { name: 'Own action' }).waitFor();
      await shoot(`meetings-${width}`);
      await fits(page, width);
      assert.ok(await page.locator('.mobile-top .frame-header-text').evaluate((one) => one.scrollWidth <= one.clientWidth + 1), 'the title is not cut');
      assert.deepEqual(errors, []);
    });
  }

  // The row as it is on a phone with phone use: the bubble's icon in front and six cells behind (28.12.2026: "Meeti…").
  // The font here is wider than a phone's: a title that does not fit in it needs the room it takes in Roboto, Android's font.
  const ROBOTO = { chats: 2.6, calls: 4.25 }; // in font sizes
  for (const width of [412, 384, 360]) {
    await t.test(`the bubble's icon in front: every title is whole at ${width}px and has one size in every tab`, async () => {
      const { page, errors, shoot } = await start(PLANS, width);
      await page.evaluate(() => { window.realCells = true; window.hasPane = true; window.bubble(); });
      const title = page.locator('.mobile-top .frame-header-text');
      const sizes = [];
      for (const view of ['chats', 'calls']) {
        await page.evaluate((to) => window.go(to), view);
        await page.waitForFunction((want) => document.querySelector('.mobile-top .frame-header-title')?.textContent === want, NAMES[view]);
        await page.locator('.mobile-top [data-cell=bubble] button').waitFor();
        await page.getByRole('button', { name: /^Plans:/ }).waitFor();
        assert.equal(await page.locator('.mobile-top .frame-header-end > .frame-header-cell').count(), 6);
        await shoot(`bubble-${view}-${width}`);
        await fits(page, width);
        const room = await title.evaluate((one) => {
          const words = document.createRange();
          words.selectNodeContents(one);
          return { words: words.getBoundingClientRect().width, box: one.getBoundingClientRect().width };
        });
        t.diagnostic(`${view} at ${width}px: ${JSON.stringify(room)}`);
        const size = await title.evaluate((one) => parseFloat(getComputedStyle(one).fontSize));
        assert.ok(room.words <= room.box + 1 || room.box >= size * ROBOTO[view], `${view}: the title has its room: ${JSON.stringify({ ...room, size })}`);
        sizes.push(size);
      }
      assert.equal(sizes[0], sizes[1], 'no title changes its size between tabs');
      assert.deepEqual(errors, []);
    });
  }

  // the narrowest desktop window: its own buttons take 138 px, the cells are 32 px
  for (const view of ['chats', 'calls']) {
    await t.test(`${view}: a 400px desktop window keeps the title whole, without the rings`, async () => {
      const { page, errors, shoot } = await start(PLANS, 400);
      await page.evaluate((to) => {
        document.documentElement.dataset.platform = 'desktop';
        document.documentElement.style.setProperty('--caption-reserve', '138px');
        window.hasPane = true;
        window.go(to);
      }, view);
      await page.getByRole('button', { name: 'Browser' }).waitFor();
      await page.waitForFunction((want) => document.querySelector('.mobile-top .frame-header-title')?.textContent === want, NAMES[view]);
      await shoot(`desktop-400-${view}`);
      await fits(page, 400 - 138);
      assert.ok(await page.locator('.mobile-top .frame-header-text').evaluate((one) => one.scrollWidth <= one.clientWidth + 1), `${view}: the title is not cut`);
      assert.equal(await page.getByRole('button', { name: /^Plans:/ }).count(), 0);
      // the 32 px button holds its 30 px picture in its middle (27.12.2026: it sat 4 px low and right)
      const off = await page.locator('.mobile-top .profile-button').evaluate((button) => {
        const [a, b] = [button, button.firstElementChild].map((one) => one.getBoundingClientRect());
        return [b.left + b.width / 2 - a.left - a.width / 2, b.top + b.height / 2 - a.top - a.height / 2];
      });
      assert.ok(off.every((by) => Math.abs(by) <= 0.5), `the picture is off by ${off} px`);
      assert.equal(await page.getByRole('button', { name: 'Settings', exact: true }).count(), 0); // in the account menu there
      assert.deepEqual(errors, []);
    });
  }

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
