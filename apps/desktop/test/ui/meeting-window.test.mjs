// 3.1.184 (owner 10.12.2026): Electron window check of the meeting screen and the Meetings page in an isolated test profile
// with the demo engine and the screens' demo call (localStorage 'autark.demoCall' – drawn camera and screen, no audio, no
// runtime call; set, then reload):
//   * the page: "Meetings" first, a card per room with who is in and Join/Open; "+ New meeting" opens the empty meeting;
//   * a meeting not joined (tiles read-only, one Join), joined (You, a person with camera, an agent speaking with its line,
//     one listening, one knocking, captions, the controls), a shared screen on the stage with the strip, the chat beside it,
//     Leave back to not joined;
//   * the room's chat while in the meeting ("In meeting · Open", no docked call panel), the pill elsewhere;
//   * the phone: the grid, a share, the chat as its own page with Back to the meeting, the page;
//   * screenshots light and dark; no renderer errors.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('meetings: the page, the meeting screen on a PC and a phone, the chat beside it', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-meeting-'));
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
  page.on('console', (message) => { if (message.type() === 'error' && !/Autofill|DevTools|Electron Security Warning/i.test(message.text())) errors.push(`${message.text()}${message.location()?.url ? ` (${message.location().url})` : ''}`); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
    await page.waitForTimeout(700);
  };
  const PC = [1280, 820];
  const PHONE = [420, 860];
  /** One screen, light and dark: <name>-light.png, <name>-dark.png. */
  const shot = async (name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const ava = await rpc.call('agents.create', { name: 'Ava', role: 'Head of Software', managerId: manager.id });
  const ben = await rpc.call('agents.create', { name: 'Ben', role: 'Social Media', managerId: manager.id });
  const design = await rpc.call('chats.create', { title: 'Design sync', agentIds: [ava.id, ben.id], room: true });
  const standup = await rpc.call('chats.create', { title: 'Standup', agentIds: [ben.id], room: true });
  await rpc.call('chats.create', { title: 'Leadership', agentIds: [ava.id, ben.id] });
  await rpc.call('messages.send', { conversationId: design.id, body: 'The mockups are in the chat.' });

  const go = async (hash, selector) => {
    await page.evaluate((to) => { location.hash = to; }, hash);
    if (selector) await page.locator(selector).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
  };
  /** Sets the demo call and reloads (the store reads it once at start). */
  const demo = async (state, chat = design.id) => {
    await page.evaluate((raw) => localStorage.setItem('autark.demoCall', raw), JSON.stringify({ ...(state ? { state } : {}), chat, recent: true }));
    await page.reload();
    await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
    await page.waitForTimeout(600);
  };
  const meetingHash = `#/meeting/${design.id}`;
  const view = page.locator('.meeting-view');
  const tiles = () => page.locator('.meeting-view [data-tile]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-tile')));
  const button = (name) => page.locator('.meeting-controls').getByRole('button', { name, exact: true });
  /** No tile may leave the stage or overlap another one. */
  const laidOut = async (label) => {
    const result = await page.evaluate(() => {
      const stage = document.querySelector('.meeting-stage').getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.meeting-grid > li, .meeting-strip > li, .meeting-screen > *')].map((node) => node.getBoundingClientRect());
      const outside = boxes.filter((box) => box.left < stage.left - 1 || box.right > stage.right + 1 || box.top < stage.top - 1 || box.bottom > stage.bottom + 1).length;
      let overlaps = 0;
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => { if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps += 1; }));
      const controls = document.querySelector('.meeting-controls').getBoundingClientRect();
      return { outside, overlaps, controlsShown: controls.bottom <= window.innerHeight + 1 && controls.height > 0, wide: document.documentElement.scrollWidth <= window.innerWidth };
    });
    assert.deepEqual(result, { outside: 0, overlaps: 0, controlsShown: true, wide: true }, label);
  };

  // ---------------------------------------------------------------- the page: meetings first, who is in, Join
  await size(...PC);
  await demo('meeting-away');
  await go('#/calls', '.meeting-card');
  const meetings = page.locator('.calls-section[aria-label="Meetings"]');
  assert.equal(await page.locator('.calls-section').first().getAttribute('aria-label'), 'Meetings', 'meetings come first');
  const card = meetings.locator(`.meeting-card[data-chat="${design.id}"]`);
  assert.match(await card.locator('.meeting-card-line').textContent(), /^Ava, Cleo, Dan · \d+ min$/);
  assert.equal((await meetings.locator(`.meeting-card[data-chat="${standup.id}"] .meeting-card-line`).textContent()).trim(), 'Nobody here');
  assert.equal(await meetings.locator('.meeting-card[data-chat]').count(), 3, 'the company room and the two rooms; a group is no meeting');
  assert.equal((await meetings.locator(`.meeting-card[data-chat="${standup.id}"] .calls-title`).textContent()).trim(), 'Standup');
  assert.equal(await page.locator(`.calls-section.compact .calls-entry[data-chat="${design.id}"]`).count(), 0, 'the running meeting is one card, not a call row too');
  await shot('pc-page');

  // ---------------------------------------------------------------- not joined: tiles to look at, one Join
  await card.locator('.meeting-card-open').click();
  await view.waitFor({ timeout: 15_000 });
  assert.equal(await page.evaluate(() => location.hash), meetingHash);
  assert.equal(await view.getAttribute('data-joined'), null);
  assert.deepEqual(await tiles(), ['person:leg:Cleo', 'person:leg:Dan', 'agent:agent-ava']);
  assert.equal(await page.locator('.shell .sidebar, .side-slot').count(), 0, 'no side list beside a meeting');
  assert.equal(await page.getByRole('button', { name: 'Leave', exact: true }).count(), 0);
  assert.equal(await page.locator('.meeting-tile.speaking.person').count(), 0, 'not joined: nobody is heard here');
  await page.locator('.meeting-join').waitFor();
  await laidOut('not joined, PC');
  await shot('pc-not-joined');
  await page.locator('.meeting-join').click();
  await button('Leave').waitFor({ timeout: 10_000 });
  assert.equal((await tiles())[0], 'person:human', 'one tap and you are in, first tile');

  // ---------------------------------------------------------------- joined
  await demo('meeting');
  await go(meetingHash, '.meeting-grid');
  assert.deepEqual(await tiles(), ['person:human', 'person:leg:Cleo', 'agent:agent-ava', 'agent:agent-ben']);
  assert.equal(await page.locator('[data-tile="person:leg:Cleo"] video').count(), 1, 'a camera fills its tile');
  assert.match(await page.locator('[data-tile="agent:agent-ava"]').getAttribute('class'), /speaking/);
  assert.match(await page.locator('[data-tile="agent:agent-ava"] .meeting-doing').textContent(), /reading the calendar/);
  assert.match(await page.locator('[data-tile="agent:agent-ben"]').getAttribute('class'), /listening/);
  assert.equal(await page.locator('.meeting-asks .call-knock').count(), 1, 'Noel knocks');
  assert.equal(await page.locator('.meeting-caption').count(), 2);
  assert.equal(await page.locator('.global-call-panel').count(), 0, 'no docked call panel beside the meeting');
  assert.equal(await page.locator('.global-call-bar').count(), 0);
  await laidOut('joined, PC');
  await shot('pc-joined');
  await button('Mute').click();
  await button('Unmute').waitFor();
  assert.equal(await page.locator('[data-tile="person:human"] .meeting-muted').count(), 1);
  await shot('pc-muted');
  await button('Unmute').click();

  // ---------------------------------------------------------------- the chat beside it
  await button('Chat').click();
  await page.locator('.meeting-chat .composer').waitFor({ timeout: 15_000 });
  await page.locator('.meeting-chat').getByText('The mockups are in the chat.').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(600);
  await laidOut('chat open, PC');
  await shot('pc-chat');
  await page.locator('.meeting-chat').getByRole('button', { name: 'Close chat' }).click();
  assert.equal(await page.locator('.meeting-chat').count(), 0);

  // the room's chat while in the meeting: a slim bar back to it, no docked call
  await go(`#/chat/${design.id}`, '.composer');
  await page.locator('.meeting-bar').waitFor({ timeout: 10_000 });
  assert.equal(await page.locator('.global-call-panel, .call-card').count(), 0);
  await shot('pc-room-chat');
  await page.locator('.meeting-bar').click();
  await view.waitFor();
  assert.equal(await page.evaluate(() => location.hash), meetingHash);
  // elsewhere: the pill leads back
  await go('#/tasks', '.global-call-bar .call-pill');
  assert.equal(await page.locator('.global-call-panel').count(), 0);
  await page.locator('.global-call-bar .call-pill').click();
  await view.waitFor();

  // Leave: this device is out, the meeting goes on
  await button('Leave').click();
  await page.locator('.meeting-join').waitFor({ timeout: 10_000 });
  assert.equal(await view.getAttribute('data-joined'), null);
  assert.deepEqual(await tiles(), ['person:leg:Cleo', 'agent:agent-ava', 'agent:agent-ben']);

  // ---------------------------------------------------------------- a shared screen takes the stage
  await demo('meeting-share');
  await go(meetingHash, '.meeting-shared');
  await page.locator('.meeting-screen video').waitFor();
  assert.equal(await page.locator('.meeting-screen [data-tile="screen:leg:Cleo"]').count(), 1);
  assert.equal(await page.locator('.meeting-strip > li').count(), 4);
  await laidOut('shared screen, PC');
  await shot('pc-share');

  // ---------------------------------------------------------------- nobody there; a new meeting
  await demo(undefined);
  await go(`#/meeting/${standup.id}`, '.meeting-empty');
  assert.match(await view.textContent(), /Nobody here/);
  await shot('pc-empty');
  await go('#/calls', '.meeting-new');
  await page.locator('.meeting-new').click();
  await page.getByLabel('Meeting name').fill('Planning');
  await page.keyboard.press('Enter');
  await page.locator('.meeting-empty h3', { hasText: 'Planning' }).waitFor({ timeout: 15_000 });
  assert.match(await page.evaluate(() => location.hash), /^#\/meeting\//);

  // ---------------------------------------------------------------- the phone
  await size(...PHONE);
  await demo('meeting');
  await go(meetingHash, '.meeting-grid');
  await page.waitForSelector('.mobile-shell');
  assert.equal(await page.locator('.tab-bar').count(), 0, 'a meeting is its own screen');
  assert.equal(await page.locator('.meeting-grid').getAttribute('data-columns'), '2');
  await laidOut('joined, phone');
  await shot('phone-joined');
  await button('Chat').click();
  await page.locator('.mobile-main .composer').waitFor({ timeout: 15_000 });
  assert.equal(await page.evaluate(() => location.hash), `${meetingHash}/chat`);
  await shot('phone-chat');
  await page.locator('.chat-header .frame-header-lead button').click();
  await view.waitFor();
  assert.equal(await page.evaluate(() => location.hash), meetingHash, 'Back returns to the meeting');
  await demo('meeting-share');
  await go(meetingHash, '.meeting-shared');
  await page.locator('.meeting-screen video').waitFor();
  await laidOut('shared screen, phone');
  await shot('phone-share');
  await demo('meeting-away');
  await go(meetingHash, '.meeting-join');
  await shot('phone-not-joined');
  await go('#/calls', '.meeting-card');
  await shot('phone-page');

  assert.deepEqual(errors, [], 'no renderer errors');
});
