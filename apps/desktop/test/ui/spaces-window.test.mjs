// Spaces on the phone: the rows on Settings › Team (ui/team/Spaces.tsx) and the Space row of an agent's page
// (Profile.tsx), in the real phone shell with its real styles in a real renderer; the runtime is a stand-in. What it
// holds: a person makes, renames and archives a space by taps, puts an agent into one, and every control fits a narrow
// phone. Made-up names. SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';

test('spaces on the phone: make one, rename it, put an agent into it, archive it', { timeout: 300_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
    external: ['mermaid', 'onnxruntime-web', 'pdfjs-dist'], // loaded only on use, never here: with them each case reads 18 MB first
  });
  const { outputFiles: [script] } = await bundle({
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { Shell } from './src/ui/shell/Shell.tsx';
      import { ContextMenuHost } from './src/ui/lib/context-menu.tsx';
      import { isMobile } from './src/ui/lib/platform.ts';
      import { navigate, startRouter } from './src/ui/lib/router.ts';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { session } from './src/ui/lib/session.ts';
      import { allAgents, settings } from './src/ui/lib/store.ts';

      const heard = new Map();
      const spaces = [];
      const emit = (space) => (heard.get('space.upserted') ?? []).forEach((hear) => hear({ ...space }));
      window.calls = [];
      rpc.on = (event, hear) => { heard.set(event, [...(heard.get(event) ?? []), hear]); return () => {}; };
      rpc.call = async (method, params) => {
        if (method === 'spaces.list') return spaces.filter((one) => params?.includeArchived || !one.archivedAt).map((one) => ({ ...one }));
        if (method === 'spaces.save') {
          window.calls.push([method, params]);
          let space = spaces.find((one) => one.id === params.id);
          if (space) space.name = params.name;
          else spaces.push(space = { id: 'space-' + (spaces.length + 1), name: params.name, kind: params.kind, sort: spaces.length, createdAt: Date.now() });
          emit(space);
          return { ...space };
        }
        if (method === 'spaces.archive') {
          window.calls.push([method, params]);
          const space = spaces.find((one) => one.id === params.id);
          space.archivedAt = Date.now();
          emit(space);
          return { ok: true };
        }
        if (method === 'agents.update') {
          window.calls.push([method, params]);
          allAgents.value = allAgents.value.map((one) => (one.id === params.id ? { ...one, spaceId: params.patch.spaceId ?? undefined } : one));
          return allAgents.value.find((one) => one.id === params.id);
        }
        if (method === 'agents.list') return allAgents.value;
        throw new Error('not in this test: ' + method);
      };

      const agent = (id, name, role, more) => ({ id, name, role, avatar: { kind: 'initials', value: name.slice(0, 1), color: id.length % 6 },
        mode: 'general', skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 1, updatedAt: 1, ...more });

      window.start = (allowed) => {
        session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: allowed };
        settings.value = { profile: { name: 'Test Person', company: 'Harbor Lab' } };
        allAgents.value = [agent('lead', 'Morgan', 'CEO'), agent('coach', 'Robin', 'Coach', { managerId: 'lead' }), agent('writer', 'Kim', 'Writer', { managerId: 'lead' })];
        isMobile.value = true;
        rpc.status.value = 'open';
        startRouter(); // or the page's Back changes the address and not the screen
        navigate({ view: 'settings', section: 'team' });
        render(h('div', { style: 'display:contents' }, h(Shell, {}), h(ContextMenuHost, {})), document.getElementById('root'));
      };
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  // settings.update: what lets a paired phone edit an agent's page at all (team/profile-model.ts mayEditCompany).
  const ALLOWED = ['spaces.list', 'spaces.save', 'spaces.archive', 'agents.list', 'agents.get', 'agents.update', 'settings.update'];
  const start = async (width, allowed = ALLOWED) => {
    const context = await browser.newContext({ viewport: { width, height: 780 }, deviceScaleFactor: 2, hasTouch: true, userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' });
    const page = await context.newPage();
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root" style="height:100vh"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => { if (!error.message.startsWith('not in this test')) errors.push(error.message); });
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate((given) => window.start(given), allowed);
    await page.locator('.team-nav').waitFor();
    const theme = (value) => page.evaluate((given) => { document.documentElement.dataset.theme = given; }, value);
    await theme('light');
    const shoot = async (name) => {
      if (!shots) return;
      for (const look of ['light', 'dark']) {
        await theme(look);
        await page.waitForTimeout(350); // sheets and menus slide in
        await page.screenshot({ path: path.join(shots, `${name}-${width}-${look}.png`) });
      }
      await theme('light');
    };
    return { page, errors, shoot };
  };

  /** What can be tapped lies inside the screen. */
  const inside = async (page, width, selector) => {
    const boxes = await page.locator(selector).evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON()));
    assert.ok(boxes.length && boxes.every((box) => box.left >= 0 && box.right <= width + 0.5), `${selector} inside ${width}px: ${JSON.stringify(boxes)}`);
  };

  for (const width of [360, 412]) {
    await t.test(`${width}px`, async () => {
      // A connection that may not change spaces sees the page as it was.
      const before = await start(width, ['spaces.list', 'agents.list', 'agents.get', 'agents.update']);
      assert.equal(await before.page.locator('.team-spaces').count(), 0);
      await before.shoot('0-before');

      const { page, errors, shoot } = await start(width);
      const chip = (name) => page.locator('button.team-space', { hasText: name });
      await chip('New space').waitFor();
      await shoot('1-team');

      await chip('New space').tap();
      const name = page.getByRole('textbox', { name: 'Name of the space', exact: true });
      await name.fill('Home');
      await inside(page, width, '.team-spaces button, .team-spaces input');
      await shoot('2-new');
      await page.getByRole('button', { name: 'Create', exact: true }).tap();
      await chip('Home').waitFor();

      await chip('New space').tap();
      await name.fill('Side project');
      await page.locator('.team-spaces .set-form').getByRole('switch', { name: 'Private' }).tap();
      await page.getByRole('button', { name: 'Create', exact: true }).tap();
      await chip('Side project').waitFor();
      await inside(page, width, '.team-spaces button');
      await shoot('3-spaces');

      await chip('Home').tap();
      await name.fill('Family');
      await page.getByRole('button', { name: 'Save', exact: true }).tap();
      await chip('Family').waitFor();
      assert.equal(await chip('Home').count(), 0);

      // Robin's page by a tap on the row, and the page's own Back to return.
      const robin = page.locator('button.team-row', { hasText: 'Robin' });
      const pick = page.getByRole('combobox', { name: 'Space', exact: true });
      const shows = (label) => pick.filter({ hasText: label }).waitFor();
      await robin.tap();
      await pick.scrollIntoViewIfNeeded();
      await pick.tap();
      await page.getByRole('option', { name: 'Family · Private', exact: true }).tap();
      await shows('Family · Private');
      await pick.scrollIntoViewIfNeeded();
      await shoot('4-agent');

      await page.getByRole('button', { name: 'Back', exact: true }).tap();
      await chip('Family').tap();
      await page.getByText('In it: Robin').waitFor();
      await inside(page, width, '.team-spaces button, .team-spaces input');
      await shoot('5-edit');
      await page.getByRole('button', { name: 'Archive', exact: true }).tap();
      const sheet = page.getByRole('dialog');
      await sheet.getByText('Its agents keep working and stay private.', { exact: false }).waitFor();
      await shoot('6-archive');
      await sheet.getByRole('button', { name: 'Archive', exact: true }).tap();
      await chip('Family').waitFor({ state: 'detached' });
      await shoot('7-after');

      // The archived private space is still named on the agent's page, and None takes the agent out of it.
      await robin.tap();
      await shows('Family · Private (archived)');
      assert.ok(await pick.locator('.select-value').evaluate((one) => one.scrollWidth <= one.clientWidth), 'the closed field shows the whole label');
      assert.ok(await pick.evaluate((one) => one.scrollHeight <= one.clientHeight), 'the closed field grows around it');
      await pick.scrollIntoViewIfNeeded();
      await pick.tap();
      const gone = page.getByRole('option', { name: 'Family · Private (archived)', exact: true });
      assert.equal(await gone.getAttribute('aria-disabled'), 'true');
      await inside(page, width, '[role="option"]');
      await shoot('8-archived');
      await page.getByRole('option', { name: 'None', exact: true }).tap();
      await shows('None');
      await pick.scrollIntoViewIfNeeded();
      await shoot('9-cleared');

      assert.deepEqual(await page.evaluate(() => window.calls), [
        ['spaces.save', { name: 'Home', kind: 'private' }],
        ['spaces.save', { name: 'Side project', kind: 'custom' }],
        ['spaces.save', { id: 'space-1', name: 'Family' }],
        ['agents.update', { id: 'coach', patch: { spaceId: 'space-1' } }],
        ['spaces.archive', { id: 'space-1' }],
        ['agents.update', { id: 'coach', patch: { spaceId: null } }],
      ]);
      assert.deepEqual(errors, []);
    });
  }
});
