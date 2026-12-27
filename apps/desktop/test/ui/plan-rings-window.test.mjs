// The phone's top row with the plan rings and the Settings gear (shell/PlanRings.tsx): the real phone frame
// (MobileShell.tsx) and its real styles in a real renderer. What it holds: the row fits a narrow phone with nothing
// overlapping; each plan with a reading has its arc and an unknown share never one; a tap lists every plan with its
// limits, a tap on a plan opens its details, a second tap on the icon closes the list; the gear opens Settings; without
// a reading there are no rings and the gear stays. Made-up names and numbers. SCREENSHOTS=<folder> keeps the pictures.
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
      header: at.view === 'calls' ? () => ({ cells: [{ id: 'new-call', icon: 'phone-plus', label: 'New call', onClick() {} }] }) : undefined, body: h('p', {}, at.view) });`,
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

test('the phone top row: plan rings and the Settings gear', { timeout: 300_000 }, async (t) => {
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
      import { rpc } from './src/ui/lib/rpc.ts';
      import { session } from './src/ui/lib/session.ts';
      import { settings, usage } from './src/ui/lib/store.ts';
      rpc.call = async (method) => (method === 'usage.list' ? usage.value : { ok: true });
      rpc.on = () => () => {};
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
  const window5h = (left) => ({ readAt: NOW, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 100 - left, resetsAt: NOW + 3_600_000 }] });
  const plan = (accountId, provider, name, left, more = {}) => ({ accountId, provider, label: name, name, active: false, weeklyRemainingPercent: left, ...more });
  const PLANS = [
    plan('a1', 'claude', 'Studio', 62, { active: true, limits: window5h(34) }),
    plan('a2', 'claude', 'Home', 18),
    plan('a3', 'codex', 'Workshop', 91, { active: true }),
    plan('a4', 'codex', 'Spare', 40, { weeklyResetsAt: NOW - 60_000 }),
  ];

  const start = async (plans, width = 360) => {
    const context = await browser.newContext({ viewport: { width, height: 740 }, deviceScaleFactor: 2, hasTouch: true, userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' });
    const page = await context.newPage();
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

  for (const width of [360, 320]) {
    await t.test(`the row fits ${width}px, the list opens and closes`, async () => {
      const { page, errors, shoot } = await start(PLANS, width);
      const rings = page.getByRole('button', { name: /^Plans:/ });
      await rings.waitFor();
      await shoot(`header-${width}`);
      await fits(page, width);
      assert.equal(await page.locator('.plan-rings .plan-ring-arc').count(), 3, 'three plans with a share; the passed reset has none');
      await rings.tap();
      const list = page.getByRole('dialog', { name: 'Plans' });
      await list.waitFor();
      for (const name of ['Studio', 'Home', 'Workshop', 'Spare']) assert.ok(await list.getByText(name).first().isVisible(), name);
      await shoot(`list-${width}`);
      const box = await list.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, 'the list stays on the screen');
      await list.getByRole('button', { name: /Studio/ }).tap();
      await list.locator('.usage-card').waitFor();
      await shoot(`details-${width}`);
      await rings.tap();
      await list.waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
    });
  }

  const unread = { readAt: NOW, windows: [{ name: '5h', windowMinutes: 300 }] };
  const MANY = [
    ...PLANS,
    plan('a5', 'claude', 'Studio', 77),
    plan('a6', 'claude', 'Travel', 5),
    plan('a7', 'codex', 'Night', 55),
    plan('a8', 'gemini-cli', 'Lab', 83, { active: true }),
  ];
  const CASES = [['one', [PLANS[0]], 1], ['many', MANY, 7], ['unknown', [plan('u1', 'claude', 'Studio', undefined, { limits: unread })], 0]];
  for (const [kind, plans, arcs] of CASES) {
    await t.test(`${kind}: every plan is in the list`, async () => {
      const { page, errors, shoot } = await start(plans, 320);
      const rings = page.getByRole('button', { name: /^Plans:/ });
      await rings.waitFor();
      await fits(page, 320);
      assert.ok(await page.locator('.plan-rings .plan-ring-arc').count() <= arcs, 'no arc without a share');
      await shoot(`header-${kind}`);
      await rings.tap();
      const list = page.getByRole('dialog', { name: 'Plans' });
      await list.waitFor();
      assert.equal(await list.locator('.plan-row').count(), plans.length);
      await shoot(`list-${kind}`);
      const box = await list.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 740.5, 'the list stays on the screen');
      const last = list.locator('.plan-row > button').last();
      await last.scrollIntoViewIfNeeded();
      await last.tap();
      await list.locator('.usage-card').waitFor();
      if (kind === 'many') for (const name of ['Studio 1', 'Studio 2']) assert.ok(await list.getByText(name, { exact: true }).count() >= 1, name);
      assert.deepEqual(errors, []);
    });
  }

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

  // the phone without its PC's tabs: the Meetings row has its own New call cell and the plans, the longest title there is
  for (const width of [390, 360, 320]) {
    await t.test(`meetings without a PC: the title is whole at ${width}px`, async () => {
      const { page, errors, shoot } = await start(PLANS, width);
      await page.evaluate(() => window.go('calls'));
      await page.getByRole('button', { name: 'New call' }).waitFor();
      await shoot(`meetings-${width}`);
      await fits(page, width);
      assert.ok(await page.locator('.mobile-top .frame-header-text').evaluate((one) => one.scrollWidth <= one.clientWidth + 1), 'the title is not cut');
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
