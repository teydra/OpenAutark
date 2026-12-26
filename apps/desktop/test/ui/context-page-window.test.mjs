// Electron window check of an agent's context (team/ContextView.tsx) with a long made-up request (lib/made-up-request.mjs), as
// the chat's sheet on a phone and as the Activity page on a desktop, light and dark:
//   * a tool's row names its tool whole, what the program says of itself stands folded, the text has the width;
//   * the handover after a compaction is named, and the chat's stop lands just above it;
//   * the rail has a named stop for the skills and one for the models, which also opens the fold the newest one lies in;
//   * after a press on a named stop exactly that one is marked, also where the text ends before it reaches the top, and the
//     chat's again once the text goes on behind the skills or the models;
//   * a press on a tick lands on the part it stands for; the ticks tell a person's line, the agent's words and a tool call apart;
//   * each skill's name is bold, and the page holds about the height its text takes before that is drawn.
// Most checks collect what is wrong, so that one run names all of it.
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
  const sent = (turns) => {
    const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
    try {
      const row = { text: JSON.stringify(madeUpRequest(turns)), runId: 'run_madeup', model: 'claude:claude-opus-5-6', engine: 'claude', at: Date.now(), boundary: 'http' };
      db.prepare('INSERT OR REPLACE INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)').run('model_request', manager.id, JSON.stringify(row), Date.now());
    } finally { db.close(); }
  };
  sent(90);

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
  const activity = async () => {
    await page.evaluate((id) => { location.hash = `#/team/${id}/activity`; }, manager.id);
    await page.getByRole('tab', { name: 'Context' }).click();
    await context.waitFor({ timeout: 20_000 });
  };
  const wrong = [];
  let where = '';
  const check = (ok, text) => { if (!ok) wrong.push(`${where}: ${text}`); };
  /** The rail marks one named stop, this one. */
  const marks = async (name, after) => {
    const now = await context.locator('.ctx-stop[aria-current]').allTextContents();
    check(now.length === 1 && now[0].startsWith(name), `${after}: marked is ${JSON.stringify(now)}, not ${name}`);
  };
  const press = async (name) => {
    await stop(name).click();
    await page.waitForTimeout(600);
    await marks(name, `a press on ${name}`);
  };
  const jumped = async (name, section) => {
    await press(name);
    const at = await landed(`[data-section="${section}"]`);
    check(at >= 10 && at <= 14, `${name} lands on its heading, ${at} px under the edge`);
  };
  /** Scrolls until a point of a list (0 its start, 1 its end) stands `below` px under the edge. */
  const scrolled = async (section, point, below) => {
    const found = await page.evaluate(([section, point, below]) => {
      const nodes = [...document.querySelectorAll(`[data-in="${section}"]`)];
      if (!nodes.length) return false;
      let box = nodes[0].parentElement;
      while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      const named = document.querySelector('.ctx-stops'), covered = getComputedStyle(named).position === 'sticky' ? named.offsetHeight : 0;
      const top = nodes[0].getBoundingClientRect().top, bottom = nodes.at(-1).getBoundingClientRect().bottom;
      box.scrollTop += top + (bottom - top) * point - box.getBoundingClientRect().top - covered - below;
      return true;
    }, [section, point, below]);
    check(found, `the page does not say where the ${section} stand`);
    await page.waitForTimeout(300);
  };
  const IS = { person: ['A person', '.user'], input: ['To the agent', '.user, .system'], own: ['The agent', '.agent'], call: ['Tool call', '.call'], result: ['Tool result', '.result'] };
  /** Presses the tick of a kind that stands nearest to a height of the rail (0 to 1): the frame comes to it, and its part to the top. */
  const tick = async (kind, height) => {
    const strip = await context.locator('.ctx-strip').boundingBox();
    const middles = (selector) => context.locator(selector).evaluateAll((nodes) => nodes.map((node) => { const { top, bottom } = node.getBoundingClientRect(); return (top + bottom) / 2; }));
    const all = await middles('.ctx-strip > i'), step = strip.height / (all.length - 1), aim = strip.y + strip.height * height;
    const at = (await middles(`.ctx-strip > i[data-kind="${kind}"]`)).sort((a, b) => Math.abs(a - aim) - Math.abs(b - aim))[0];
    await page.mouse.click(strip.x + strip.width / 2, at);
    await page.waitForTimeout(600);
    const frame = (await middles('.ctx-strip > b'))[0] ?? strip.y, off = Math.abs(frame - at) / step;
    check(off <= 1.2, `a press on a tick (${kind}, at ${height}) lands ${off.toFixed(1)} ticks beside it`);
    const top = await page.evaluate((says) => {
      const row = document.querySelector('.ctx-stops'), grid = document.querySelector('.ctx-blocks');
      let box = grid.parentElement;
      while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      const edge = box.getBoundingClientRect().top + (getComputedStyle(row).position === 'sticky' ? row.offsetHeight : 0);
      const node = [...document.querySelectorAll('[data-stop]')].find((one) => one.getBoundingClientRect().top >= edge);
      return { at: Math.round(node.getBoundingClientRect().top - edge), is: node.matches(says), text: node.textContent.slice(0, 160) };
    }, IS[kind][1]);
    check(top.is && top.at >= 10 && top.at <= 14 && (kind !== 'person' || /\(CEO\)/.test(top.text)), `a press on a tick (${kind}, at ${height}) brings "${top.text.slice(0, 60)}" to ${top.at} px`);
    const title = await context.locator('.ctx-ticks').getAttribute('title');
    check(title?.startsWith(`${IS[kind][0]}:`), `the tick (${kind}, at ${height}) says "${title?.slice(0, 40)}"`);
  };

  for (const [device, screen] of [['phone', PHONE], ['desktop', DESKTOP]]) {
    await size(screen);
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme });
      const name = `${device}-${theme}`;
      if (device === 'phone') await sheet();
      else await activity();
      where = name;
      // Nothing is scrolled yet: the height the page holds for its text.
      const held = await context.locator('.ctx-blocks').evaluate((node) => node.offsetHeight);
      // As it first stands, above everything: on a phone only here does the legend show.
      await context.evaluate((node) => { let box = node.parentElement; while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement; box.scrollTop = 0; });
      await shot(`${name}-0-open`);
      await press('System'); // from the top again, whatever the theme before left
      await shot(`${name}-1-top`);

      await press('Tools');
      await shot(`${name}-2-tools`);
      await jumped('Skills', 'skills');
      await shot(`${name}-3-skills`);
      await scrolled('skills', 0.6, 0);
      await marks('Skills', 'in the middle of the skills');
      await scrolled('skills', 1, 10);
      await marks('Chat', 'behind the skills');
      await jumped('Models', 'models');
      await shot(`${name}-4-models`);
      await scrolled('models', 1, 10);
      await marks('Chat', 'behind the models');
      await press('Models');
      await context.locator('details[data-holds~="models"]').evaluate((node) => { node.open = false; });
      await page.waitForTimeout(300);
      await marks('Chat', 'the fold with the models closed again');
      await press('Chat');
      // The handover has no stop of its own (a sixth would wrap the phone's row): the chat's stop lands just above it.
      const mine = await landed('.ctx-mine');
      assert.ok(mine >= 0 && mine < screen.height / 2, `Chat lands just above the handover: ${mine} px under the edge`);
      await shot(`${name}-5-handover`);
      for (const [kind, height] of [['call', 0.2], ['own', 0.7], ['call', 0.9], ['person', 0.45]]) await tick(kind, height);
      await shot(`${name}-5-chat`);

      if (theme === 'dark') continue;
      // A jump holds its block while the text around it is laid out, and lets go once someone scrolls. Without a hand it goes back to its block.
      const moved = await context.evaluate(async (view) => {
        let box = view.parentElement;
        while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
        const rail = view.querySelector('.ctx-rail'), tools = [...rail.querySelectorAll('.ctx-stop')].find((node) => node.textContent.startsWith('Tools'));
        const frames = (left) => new Promise((done) => { const next = () => (left-- > 0 ? requestAnimationFrame(next) : done()); next(); });
        const hands = {
          nobody: () => {},
          'a letter': () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })),
          'the wheel over the rail': () => rail.dispatchEvent(new WheelEvent('wheel', { deltaY: 300, bubbles: true })),
          'the scrollbar': () => box.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
          'a swipe on a button': () => tools.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true })),
          PageDown: () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true })),
        };
        const out = {};
        for (const [hand, does] of Object.entries(hands)) {
          tools.click(); await frames(60);
          const at = box.scrollTop;
          tools.click(); does(); box.scrollTop = at + 300; await frames(60);
          out[hand] = Math.round(box.scrollTop - at);
        }
        tools.click();
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        box.scrollTop = box.scrollHeight;
        await frames(60);
        return out;
      });
      await marks('Chat', 'End during a jump to Tools');
      for (const hand of ['nobody', 'a letter']) check(Math.abs(moved[hand]) <= 2, `a jump holds its block (${hand}): ${moved[hand]} px beside it`);
      for (const hand of ['the wheel over the rail', 'the scrollbar', 'a swipe on a button', 'PageDown']) check(moved[hand] >= 200, `${hand} has the say in a jump: ${moved[hand]} px of 300`);
      assert.deepEqual((await context.locator('.ctx-stop').allTextContents()).sort(), ['Chat', 'Models 5', 'Skills 17', 'System prompt', 'Tools 25'], 'every part has its named stop');
      assert.deepEqual(await context.locator('.ctx-name').evaluateAll((nodes) => nodes.slice(0, 2).map((node) => node.textContent)), ['request settings', 'billing header'], 'the technical lines stand folded');
      const plain = await context.locator('.ctx-block.plain .ctx-name').allTextContents();
      check(plain.join() === 'request settings,betas,context_management,data_flow', `what only the provider reads stands folded: ${plain}`);
      const bold = await context.locator('.ctx-piece strong').evaluateAll((nodes) => nodes.map((node) => [node.textContent, node.parentElement.dataset.in]));
      check(bold.length === 17 && bold[0][0] === 'memory' && bold.every(([, inside]) => inside === 'skills'), `the skills' names are bold: ${JSON.stringify(bold)}`);
      const results = await context.locator('.ctx-strip i[data-kind="result"]').count(), told = await context.locator('.ctx-legend span', { hasText: 'Result' }).evaluate((node) => getComputedStyle(node).visibility);
      check(told === (results ? 'visible' : 'hidden'), `the legend's Result is ${told} with ${results} such ticks`);
      assert.deepEqual(await context.locator('.ctx-mine').allTextContents(), ['My handover'], 'the handover is named, once');
      const names = context.locator('.ctx-block.tool .ctx-name');
      assert.equal(await names.first().textContent(), 'agents.split');
      assert.equal(new Set(await names.allTextContents()).size, 25, 'no two tools read alike');
      assert.match(await context.locator('.ctx-block.tool .ctx-line').first().textContent(), /^Splits my work into parts/);
      await stop('Tools').click();
      assert.deepEqual(await names.evaluateAll((nodes) => nodes.filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth).map((node) => node.textContent)), [], 'no name is cut');
      assert.equal(await context.locator('.ctx-models li').count() >= 5, true, 'the models stand as cards');
      // The rail reads the pieces by their boxes: in a gap between two of them it would mark "Chat" for a moment.
      const gaps = await context.locator('.ctx-text:has(> .ctx-models)').evaluateAll((nodes) => nodes.flatMap((node) => [...node.children].slice(1).map((piece, i) => piece.getBoundingClientRect().top - node.children[i].getBoundingClientRect().bottom)));
      check(gaps.length > 0 && gaps.every((gap) => gap < 0.5), `the models touch the text around them: ${gaps}`);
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
      // Every fold is closed again: the height all of it takes once it is drawn.
      const drawn = await context.locator('.ctx-blocks').evaluate((node) => {
        const style = document.createElement('style');
        style.textContent = '.ctx-block, .ctx-piece { content-visibility: visible !important; }';
        document.head.append(style);
        const height = node.offsetHeight;
        style.remove();
        return height;
      });
      const part = Math.round(held / drawn * 100);
      t.diagnostic(`${name}: the page holds ${part} % of its text's height`);
      check(part >= 85 && part <= 115, `the page holds ${part} % of its text's height`);
    }
  }
  // A low phone: the rail still has room for its ticks.
  await size({ width: 360, height: 640, scale: 3 });
  await page.emulateMedia({ colorScheme: 'light' });
  await sheet();
  await stop('Chat').click();
  await shot('phone-low-chat');
  // A chat that has just begun: the text ends before the models reach the top.
  sent(0);
  for (const [device, screen] of [['phone', PHONE], ['desktop', DESKTOP]]) {
    where = `${device}, a short request`;
    await page.evaluate(() => { location.hash = '#/team'; }); // away and back reads the request again
    await context.waitFor({ state: 'detached', timeout: 20_000 });
    await size(screen);
    await (device === 'phone' ? sheet() : activity());
    check(await context.locator('.ctx-block.call').count() === 0, 'the short request is shown');
    for (const name of ['System', 'Tools', 'Skills', 'Models', 'Chat', 'Models', 'Tools']) await press(name);
    await press('Models');
    await shot(`${device}-short-models`);
  }
  assert.deepEqual(wrong, [], 'every press does what it says');
  assert.deepEqual(errors, [], 'no renderer errors');
});
