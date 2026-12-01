// Real Tasks header and day strip in the phone shell, with a fixed date and synthetic company cards.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const before = process.env.AUTARK_PHONE_UI_BASELINE;
const evidence = process.env.AUTARK_PHONE_UI_EVIDENCE;

test('phone Tasks keeps the chosen date visible and names the active company', { timeout: 60_000 }, async (t) => {
  const { outputFiles } = await build({
    absWorkingDir: root, outdir: 'fixture-output',
    stdin: { contents: `
      import { h, render } from 'preact';
      import './src/ui/styles/index.css';
      import { MobileShell } from './src/ui/shell/MobileShell.tsx';
      import { watchLayout } from './src/ui/lib/platform.ts';
      import { route } from './src/ui/lib/router.ts';
      import { phoneCompanies } from './src/ui/pwa/phone-companies.ts';
      watchLayout();
      route.value = { view: 'tasks' };
      const rows = [
        { id: 'lab', name: 'Teydra Lab', current: true },
        { id: 'demo', name: 'Demo Workshop', current: false },
      ];
      phoneCompanies.value = rows;
      window.choose = (id) => { phoneCompanies.value = rows.map((row) => ({...row, current: row.id === id})); };
      render(h(MobileShell, {}), document.body);
    `, resolveDir: root },
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact',
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl' },
    define: { __APP_VERSION__: '"0.3.27"', __FEEDBACK_RECEIVER__: '""' },
    plugins: before ? [{
      name: 'baseline',
      setup(api) {
        api.onLoad({ filter: /[/\\](MobileShell\.tsx|tasks-page\.css)$/ }, ({ path: file }) => {
          const relative = path.relative(root, file).split(path.sep).join('/');
          return { contents: execFileSync('git', ['show', `${before}:apps/desktop/${relative}`], { cwd: root, encoding: 'utf8' }), loader: path.extname(file).slice(1), resolveDir: path.dirname(file) };
        });
      },
    }] : [],
  });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  for (const width of [270, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 640 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.27', timezoneId: 'Europe/Vienna' });
    await page.route('**/*', (route) => {
      const icon = new URL(route.request().url()).pathname.match(/^[/]icons[/]([a-z-]+[.]svg)$/);
      if (icon) return route.fulfill({ contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon[1]) });
      return route.request().isNavigationRequest()
        ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body></body>' })
        : route.abort();
    });
    await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: outputFiles.find(({ path }) => path.endsWith('.css')).text });
    await page.addScriptTag({ content: outputFiles.find(({ path }) => path.endsWith('.js')).text });
    const dates = page.getByRole('group', { name: 'Days', exact: true });
    const chosen = dates.getByRole('button', { name: /Tuesday, December 1/, pressed: true });
    await chosen.waitFor({ timeout: 5000 });
    // The resize measurement must settle before inspecting the clipped date slots.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (evidence) {
      // CSS-mask icon requests can finish after the first paint.
      await page.evaluate(async () => {
        await Promise.all([...document.querySelectorAll('[style*="--icon:"]')].map(async (node) => {
          const url = node.style.getPropertyValue('--icon').match(/url\("([^"]+)"\)/)?.[1];
          if (url) { const image = new Image(); image.src = url; await image.decode(); }
        }));
      });
      await fs.mkdir(evidence, { recursive: true });
      await page.screenshot({ path: path.join(evidence, `${before ? 'vorher' : 'nachher'}-${width}.png`) });
    }
    if (!before) {
      const strip = await dates.boundingBox();
      const date = await chosen.boundingBox();
      assert.ok(date.x >= strip.x && date.x + date.width <= strip.x + strip.width, `chosen date clipped at ${width}px`);
      const toolbar = await page.locator('.tasks-toolbar').boundingBox();
      const month = await page.locator('.day-line-month').boundingBox();
      assert.ok(date.y >= toolbar.y && month.y + month.height <= toolbar.y + toolbar.height, `toolbar clipped at ${width}px`);
      const title = page.locator('.mobile-top .frame-header-text');
      assert.equal(await title.textContent(), 'Tasks');
      assert.ok(await title.evaluate((el) => el.scrollWidth <= el.clientWidth), `Tasks title clipped at ${width}px`);
      const company = page.locator('.mobile-top .frame-header-sub > span');
      assert.equal(await company.textContent(), 'Teydra Lab');
      assert.ok(await company.evaluate((el) => el.scrollWidth <= el.clientWidth), `company clipped at ${width}px`);
      await page.evaluate(() => window.choose('demo'));
      await page.getByText('Demo Workshop', { exact: true }).waitFor({ timeout: 5000 });
    }
    await page.close();
  }
});

