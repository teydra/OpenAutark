// Electron window check of an agent's context (team/ContextView.tsx) with a long made-up request (lib/made-up-request.mjs), as
// the chat's sheet on a phone and as the Activity page on a desktop, light and dark:
//   * a tool's row names its tool whole, the technical lines at the top stand folded, the text has the width;
//   * the handover after a compaction is named, and the chat's stop lands just above it;
//   * the rail has a named stop for the skills and one for the models, which also opens the fold the newest one lies in;
//   * the rail's ticks tell a person's line, the agent's words and a tool call apart.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { madeUpRequest } from './lib/made-up-request.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const PHONE = { width: 360, height: 772, scale: 3 }; // a 1080x2316 phone
const DESKTOP = { width: 1280, height: 800, scale: 1 };

test('Context page: tool rows, stops for skills and models, a rail that tells the kinds apart', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-context-page-'));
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
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Release', agentIds: [manager.id] });
  // The agent's last request as the runtime keeps it (context/model-request.ts): no turn and no provider needed.
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  try {
    const row = { text: JSON.stringify(madeUpRequest(90)), runId: 'run_madeup', model: 'claude:claude-opus-5-6', engine: 'claude', at: Date.now(), boundary: 'http' };
    db.prepare('INSERT OR REPLACE INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)').run('model_request', manager.id, JSON.stringify(row), Date.now());
  } finally { db.close(); }

  const cdp = await page.context().newCDPSession(page);
  const size = async ({ width, height, scale }) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 320); win.setContentSize(w, h); }, [width, height]);
    if (scale > 1) await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: true });
    else await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.send('Emulation.setTouchEmulationEnabled', scale > 1 ? { enabled: true, maxTouchPoints: 1 } : { enabled: false });
  };
  const shot = async (name) => {
    await page.waitForTimeout(500);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const context = page.locator('.activity-context');
  const stop = (name) => context.locator('.ctx-stop', { hasText: name });
  /** How far below the top edge of what scrolls around it, under the rail's row, a part begins. */
  const landed = (selector) => page.evaluate((selector) => {
    const node = document.querySelector(selector);
    let box = node.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const named = document.querySelector('.ctx-stops');
    const covered = getComputedStyle(named).position === 'sticky' ? named.offsetHeight : 0;
    return Math.round(node.getBoundingClientRect().top - box.getBoundingClientRect().top - covered);
  }, selector);
  /** The way he reads it: the chat, its details, Context – a sheet over the chat, which the chat remembers. */
  const sheet = async () => {
    await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
    await page.waitForTimeout(1000);
    if (!await context.count()) {
      await page.locator('.chat-title-button').click();
      await page.locator('.chat-panel .profile-row', { hasText: 'Context' }).click();
    }
    await context.waitFor({ timeout: 20_000 });
  };
  const jumped = async (name, section) => {
    await stop(name).click();
    await page.waitForTimeout(600);
    const at = await landed(`[data-section="${section}"]`);
    assert.ok(at >= 0 && at < 40, `${name} lands on its heading, ${at} px under the edge`);
  };

  for (const [device, screen] of [['phone', PHONE], ['desktop', DESKTOP]]) {
    await size(screen);
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme });
      const name = `${device}-${theme}`;
      if (device === 'phone') await sheet();
      else {
        await page.evaluate((id) => { location.hash = `#/team/${id}/activity`; }, manager.id);
        await page.getByRole('tab', { name: 'Context' }).click();
        await context.waitFor({ timeout: 20_000 });
      }
      // As it first stands, above everything: on a phone only here does the legend show.
      await context.evaluate((node) => { let box = node.parentElement; while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement; box.scrollTop = 0; });
      await shot(`${name}-0-open`);
      await stop('System').click(); // from the top again, whatever the theme before left
      await shot(`${name}-1-top`);

      await stop('Tools').click();
      await shot(`${name}-2-tools`);
      await jumped('Skills', 'skills');
      await shot(`${name}-3-skills`);
      await jumped('Models', 'models');
      await shot(`${name}-4-models`);
      await stop('Chat').click();
      await page.waitForTimeout(600);
      // The handover has no stop of its own (a sixth would wrap the phone's row): the chat's stop lands just above it.
      const mine = await landed('.ctx-mine');
      assert.ok(mine >= 0 && mine < screen.height / 2, `Chat lands just above the handover: ${mine} px under the edge`);
      await shot(`${name}-5-handover`);
      const strip = await context.locator('.ctx-strip').boundingBox();
      await page.mouse.click(strip.x + strip.width / 2, strip.y + strip.height * 0.45);
      await shot(`${name}-5-chat`);

      if (theme === 'dark') continue;
      assert.deepEqual((await context.locator('.ctx-stop').allTextContents()).sort(), ['Chat', 'Models 5', 'Skills 17', 'System prompt', 'Tools 25'], 'every part has its named stop');
      assert.deepEqual(await context.locator('.ctx-name').evaluateAll((nodes) => nodes.slice(0, 2).map((node) => node.textContent)), ['request settings', 'billing header'], 'the technical lines stand folded');
      assert.deepEqual(await context.locator('.ctx-mine').allTextContents(), ['My handover'], 'the handover is named, once');
      const names = context.locator('.ctx-block.tool .ctx-name');
      assert.equal(await names.first().textContent(), 'agents.split');
      assert.equal(new Set(await names.allTextContents()).size, 25, 'no two tools read alike');
      assert.match(await context.locator('.ctx-block.tool .ctx-line').first().textContent(), /^Splits my work into parts/);
      await stop('Tools').click();
      assert.deepEqual(await names.evaluateAll((nodes) => nodes.filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth).map((node) => node.textContent)), [], 'no name is cut');
      assert.equal(await context.locator('.ctx-models li').count() >= 5, true, 'the models stand as cards');
      // Marks stay marks (a class of the app's own once blew one up into a box), and no name in the rail is cut.
      const tallest = await context.locator('.ctx-strip > i, .ctx-legend i').evaluateAll((nodes) => Math.max(...nodes.map((node) => node.getBoundingClientRect().height)));
      assert.ok(tallest <= 6, `every mark is small: ${tallest} px`);
      assert.deepEqual(await context.locator('.ctx-legend span, .ctx-stop').evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth).map((node) => node.textContent)), [], 'no name in the rail is cut');
      for (const kind of ['person', 'own', 'call']) assert.ok(await context.locator(`.ctx-strip i[data-kind="${kind}"]`).count() > 0, `the rail marks ${kind}`);
      const width = await context.locator('.ctx-blocks').evaluate((node) => node.clientWidth);
      if (device === 'phone') assert.ok(width >= 270, `the text has the width of the phone: ${width} px`);
      // A tap opens a tool and a call whole.
      await context.locator('.ctx-block.tool > summary').first().click();
      await shot(`${name}-6-tool-open`);
      await context.locator('.ctx-block.tool > summary').first().click();
    }
  }
  // A low phone: the rail still has room for its ticks.
  await size({ width: 360, height: 640, scale: 3 });
  await page.emulateMedia({ colorScheme: 'light' });
  await sheet();
  await stop('Chat').click();
  await shot('phone-low-chat');
  assert.deepEqual(errors, [], 'no renderer errors');
});
