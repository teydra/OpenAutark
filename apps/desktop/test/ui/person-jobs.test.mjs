// The whole shell on a phone and a PC. No turn is active and only the wire is fake: jobs must reach
// Who is working, their Stop and the right machine's saved results through the runtime calls.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS;
const start = Date.now() - 600_000;
const jobs = [
  { id: 'bg_a', kind: 'command', agentId: 'ada', startedAt: start, label: 'Checking the new booking page', state: 'running' },
  { id: 'j_b', kind: 'cloud', agentId: 'ben', startedAt: start + 300_000, label: 'Building the shop app', state: 'running', machineId: 'm2' },
];
const PAGE = `
  import { h, render } from 'preact';
  import { Shell } from './src/ui/shell/Shell.tsx';
  import { isMobile } from './src/ui/lib/platform.ts';
  import { navigate } from './src/ui/lib/router.ts';
  import { rpc } from './src/ui/lib/rpc.ts';
  import { session } from './src/ui/lib/session.ts';
  import { allAgents, loaded, settings } from './src/ui/lib/store.ts';

  window.calls = [];
  const listeners = new Map();
  rpc.on = (event, fn) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    const set = listeners.get(event);
    set.add(fn);
    return () => set.delete(fn);
  };
  window.start = (phone, jobs, allowed) => {
    const now = Date.now();
    const machines = ['West', 'East'].map((name, i) => ({ id: 'm' + (i + 1), name, jobs: [], state: 'ready', since: now }));
    machines[1].state = 'working';
    if (allowed) machines[1].jobs = [{ id: 'j_b', name: 'Building the shop app', agentId: 'ben', state: 'running' }];
    const ended = ['failed', 'done', 'stopped'].map((state, i) => ({
      state, kind: 'cloud', id: 'old_' + i, agentId: 'ben', startedAt: now - 9000000 - i * 3600000, endedAt: now - 8000000 - i * 3600000,
      label: ['Send the preview', 'Convert the pictures', 'Check the links'][i],
    }));
    rpc.call = async (method, params) => {
      window.calls.push([method, params]);
      if (method === 'jobs.list') return jobs;
      if (method === 'cloud.list') return machines;
      if (method === 'jobs.recent') return params.machineId === 'm2' ? ended : [];
      if (method === 'jobs.detail') {
        if (params.id === 'bg_a') return { output: window.calls.filter(([m]) => m === method).length === 1 ? '18 of 20 checks passed.' : '19 of 20 checks passed.' };
        if (params.id === 'j_b') return { machineName: 'East', note: 'Output is available only after the job ends.' };
        if (params.id === 'old_0') return { note: 'Failed: Not enough space. No output was saved.', ended: true };
        return { output: '24 pictures ready.', ended: true };
      }
      if (method === 'jobs.stop') {
        jobs = jobs.filter(j => j.id !== params.id);
        return { ok: true };
      }
      return new Promise(() => {});
    };
    window.endCloud = () => {
      jobs = [];
      for (const fn of listeners.get('cloud.changed')) fn({});
    };
    session.value = { kind: 'device', secure: true, device: 'p1', allowedMethods: ['tasks.list', 'devices.list', 'cloud.list',
      ...(allowed ? ['jobs.list', 'jobs.detail', 'jobs.stop', 'jobs.recent'] : [])] };
    settings.value = { profile: { name: 'Test Person', company: 'Harbor Lab' } };
    allAgents.value = ['Ada', 'Ben'].map((name, color) => ({
      id: name.toLowerCase(), name, role: 'Developer', status: 'idle', avatar: { kind: 'initials', value: name[0], color },
      skills: [], modelPolicy: {}, mode: 'default', createdBy: 'human', createdAt: 1, updatedAt: 1,
    }));
    isMobile.value = phone;
    loaded.value = true;
    rpc.status.value = 'open';
    navigate({ view: 'chats' });
    window.devicesPage = () => navigate({ view: 'settings', section: 'devices' });
    render(h(Shell, {}), document.getElementById('app'));
  };
`;

test('a command and a cloud job without a turn', { timeout: 180_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '""' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({ stdin: { resolveDir: root, contents: PAGE } });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });
  for (const width of [360, 412, 1180, 390]) {
    const phone = width < 700;
    const allowed = width !== 390;
    const page = await browser.newPage({
      viewport: { width, height: width === 360 ? 780 : 850 }, hasTouch: phone,
      ...(phone ? { userAgent: 'Mozilla/5.0 AutarkAndroid/0.0.0-test' } : {}),
    });
    const errors = [];
    page.setDefaultTimeout(7500);
    page.on('pageerror', (e) => { errors.push(e.message); console.error(e.stack); });
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="app"></div></body>' });
    });
    const shoot = async (scene) => {
      if (!shots) return;
      // Wait until the phone's tap highlight and the panel transition are over.
      await page.waitForTimeout(300);
      for (const theme of ['light', 'dark']) {
        await page.evaluate((look) => { document.documentElement.dataset.theme = look; }, theme);
        await page.screenshot({ path: path.join(shots, `${scene}-${width}-${theme}.png`) });
      }
    };
    const tap = (button) => phone ? button.tap() : button.click();
    const calls = (what) => page.evaluate((what) => window.calls.filter(([name]) => name.startsWith(what)), what);
    const inView = async (item) => {
      await item.waitFor();
      await page.waitForFunction((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return top > 0 && bottom < innerHeight && node.contains(document.elementFromPoint(node.getBoundingClientRect().left + 8, (top + bottom) / 2));
      }, await item.elementHandle());
    };
    const entry = page.locator('.who-entry');
    const panel = page.getByRole('dialog', { name: 'Who is working' });
    const button = (where, name) => where.getByRole('button', { name });
    await page.goto('http://127.0.0.1/');
    await page.addStyleTag({ content: style.text });
    await page.addScriptTag({ content: script.text });
    await page.evaluate((args) => window.start(...args), [phone, jobs, allowed]);
    await page.locator(phone ? '.mobile-shell' : '.shell').waitFor();
    if (!allowed) {
      assert.equal(await entry.count(), 0);
      await page.evaluate(() => window.devicesPage());
      await page.getByText('East', { exact: true }).first().waitFor();
      assert.equal(await entry.count(), 0);
      assert.equal(await page.locator('.machine-jobs, .stop-run').count(), 0);
      assert.deepEqual(await calls('jobs.'), []);
      assert.doesNotMatch(await page.locator('body').innerText(), /Building the shop app|Send the preview|Recent jobs/);
    } else {
      await entry.waitFor();
      await shoot('entry');
      await tap(entry);
      await panel.waitFor();
      assert.deepEqual(await calls('jobs.detail'), []);
      await tap(button(panel, /Checking the new booking page/).first());
      await panel.getByText('18 of 20 checks passed.').waitFor();
      await shoot('command');
      await tap(button(panel, 'Refresh output'));
      await panel.getByText('19 of 20 checks passed.').waitFor();
      assert.equal((await calls('jobs.detail')).length, 2);
      await tap(button(panel, 'Stop this job'));
      await panel.getByText('Checking the new booking page').waitFor({ state: 'hidden' });
      assert.deepEqual(await calls('jobs.stop'), [['jobs.stop', { kind: 'command', id: 'bg_a', agentId: 'ada', startedAt: start }]]);
      await tap(button(panel, /Building the shop app/).first());
      const link = button(panel, 'Recent jobs on East');
      await link.waitFor();
      assert.deepEqual(await calls('jobs.recent'), []);
      await shoot('cloud');
      await tap(link);
      const machine = page.locator('.machine-jobs').last();
      const failed = button(machine, /Send the preview/);
      await failed.waitFor().catch(async (err) => {
        console.error(await page.locator('body').innerText(), await calls('jobs.'), await calls('cloud.'));
        throw err;
      });
      if (phone) await panel.waitFor({ state: 'hidden' });
      assert.equal(await panel.isVisible(), !phone);
      assert.deepEqual(await calls('jobs.recent'), [['jobs.recent', { machineId: 'm2' }]]);
      assert.match(await machine.innerText(), /Failed · Ben[\s\S]*Done · Ben[\s\S]*Stopped · Ben/);
      await inView(failed);
      await tap(failed);
      await inView(machine.getByText(/Failed: Not enough space/));
      await shoot('recent');
      await tap(button(machine, /Convert the pictures/));
      await inView(machine.getByText('24 pictures ready.'));
      await tap(button(machine, 'Recent jobs'));
      await failed.waitFor({ state: 'hidden' });
      await tap(button(machine, 'Recent jobs'));
      await inView(failed);
      if (phone) {
        await tap(button(machine, '1 active job'));
        await panel.waitFor();
        await button(panel, /Building the shop app/).first().waitFor();
      }
      assert.deepEqual(await calls('cloud.start'), []);
      assert.deepEqual(await calls('cloud.check'), []);
      await page.evaluate(() => window.endCloud());
      await entry.waitFor({ state: 'hidden' });
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});
