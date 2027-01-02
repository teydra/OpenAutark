// 3.1.184 (owner 10.12.2026): Electron window check of the meeting screen and the Meetings page in an isolated test profile
// with the demo engine and the screens' demo call (localStorage 'autark.demoCall' – drawn camera and screen, no audio, no
// runtime call; set, then reload):
//   * the page: "Meetings" first, a card per room with who is in and Join/Open; "New" at a group opens the form, then the empty meeting;
//   * a meeting not joined (tiles read-only, one Join), joined (You, a person with camera, an agent speaking with its line,
//     one listening, one knocking, captions, the controls), a shared screen on the stage with the strip, the chat beside it,
//     Leave back to not joined;
//   * the room's chat while in the meeting ("In meeting · Open", no docked call panel), the pill elsewhere;
//   * a meeting's own outside link (19.12.2026, C35): in Create meeting, before Join, on its card, in its settings, and in the
//     calendar's form; what is no link is refused, in the calendar also a link of no known service;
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
import { LINK_PROBLEM, OUTSIDE_LINK_HELP } from '../../src/shared/model/meeting-addresses.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('meetings: the page, the meeting screen on a PC and a phone, the chat beside it', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-meeting-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_NO_BROWSER: '1' }),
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
  const PC = [1568, 1005];
  const PHONE = [390, 844];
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
  const leadership = await rpc.call('chats.create', { title: 'Leadership', agentIds: [ava.id, ben.id] });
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
  /** The grid measures its box before it draws the tiles (stage.ts TileGrid), so the screen stands a moment before them. */
  const tiles = async () => {
    const all = page.locator('.meeting-view [data-tile]');
    await all.first().waitFor({ timeout: 15_000 });
    return all.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-tile')));
  };
  const button = (name) => page.locator('.meeting-controls').getByRole('button', { name, exact: true });
  const words = async () => (await page.locator('.meeting-control > small').allTextContents()).map((word) => word.trim());
  const speakingLook = () => page.evaluate(() => {
    const tile = document.querySelector('[data-tile="agent:agent-ava"]');
    return { ring: getComputedStyle(tile.querySelector('.meeting-face')).boxShadow, border: getComputedStyle(tile, '::after').borderTopWidth };
  });
  /** No tile may leave the stage or overlap another one. */
  const laidOut = async (label) => {
    const result = await page.evaluate(() => {
      const stage = document.querySelector('.meeting-stage').getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.meeting-grid > li:not([data-self]), .meeting-strip > li:not([data-self]), [data-self=grid], .meeting-screen > *')].map((node) => node.getBoundingClientRect());
      const outside = boxes.filter((box) => box.left < stage.left - 1 || box.right > stage.right + 1 || box.top < stage.top - 1 || box.bottom > stage.bottom + 1).length;
      let overlaps = 0;
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => { if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps += 1; }));
      const controls = document.querySelector('.meeting-controls, .meeting-join-row').getBoundingClientRect(); // not joined: Join
      return { outside, overlaps, controlsShown: controls.bottom <= window.innerHeight + 1 && controls.height > 0, wide: document.documentElement.scrollWidth <= window.innerWidth };
    });
    assert.deepEqual(result, { outside: 0, overlaps: 0, controlsShown: true, wide: true }, label);
  };

  /** Owner 18.12.2026: the settings sit at each meeting, opened from its card and inside it; Back, Escape and × show the place under them again. */
  const ownSettings = async (kind) => {
    const at = (wanted) => page.waitForFunction((value) => location.hash === value, wanted, { timeout: 10_000 });
    const panel = page.locator('.panel-view.meeting-settings');
    assert.equal(await page.locator('.frame-header button[aria-label="Meeting settings"], .mobile-top button[aria-label="Meeting settings"]').count(), 0, 'no gear in the top bar');
    const gear = page.locator(`.meeting-card[data-chat="${design.id}"] .meeting-card-settings`);
    const inside = page.locator('.meeting-header button[aria-label^="Settings for"]');
    for (const [from, opener] of [['#/calls', gear], [meetingHash, inside]]) {
      await go(from, from === '#/calls' ? '.meeting-card' : '.meeting-view');
      await opener.focus();
      await page.keyboard.press('Enter');
      await panel.waitFor({ timeout: 10_000 });
      assert.equal(await panel.locator('.details-member').count() > 0, true, 'who is in the meeting');
      for (const label of ['Name', 'Notifications', 'Outside meeting', 'Delete meeting']) assert.equal(await panel.locator('.set-row-label', { hasText: label }).count(), 1, label);
      assert.equal(await panel.evaluate((node) => node.contains(document.activeElement)), true, 'the keyboard is in the settings');
      assert.equal(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true, 'nothing is wider than the panel');
      await shot(`${kind}-settings-${from === '#/calls' ? 'list' : 'meeting'}`);
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      await at(from);
      await page.waitForTimeout(50);
      assert.equal(await opener.evaluate((node) => node === document.activeElement), true, 'the focus is back on the gear');
      // this meeting's own link outside: a Meet code becomes its link, an emptied field takes it out
      await page.evaluate(() => new MutationObserver((_, seen) => {
        const input = document.querySelector('input[aria-label="Meeting link"]');
        if (!input) return;
        seen.disconnect();
        input.value = 'typed at once';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }).observe(document.body, { childList: true, subtree: true }));
      await opener.click();
      await panel.waitFor();
      const link = panel.getByLabel('Meeting link', { exact: true });
      await page.waitForTimeout(200);
      assert.equal(await link.inputValue(), 'typed at once', 'what is typed as the field appears stays');
      for (const [typed, kept] of [['81234567890', 'https://zoom.us/j/81234567890'], ['abc-defg-hij', 'https://meet.google.com/abc-defg-hij'], ['', '']]) {
        await link.fill(typed);
        await link.press('Enter');
        await page.waitForFunction(([input, value]) => input.value === value, [await link.elementHandle(), kept], { timeout: 10_000 });
        if (typed === '81234567890') {
          await panel.getByText('Calls here join this Zoom meeting. Press “Finish joining” in the call.').waitFor({ timeout: 10_000 });
          assert.equal(await panel.getByText('May join the meeting link').count(), 0);
        } else if (kept) await shot(`${kind}-link-${from === '#/calls' ? 'list' : 'meeting'}`);
      }
      assert.equal((await rpc.call('chats.get', { id: design.id })).settings.outsideLink, undefined, 'the link is out again');
      await panel.locator('.dialog-header button[aria-label="Close"]').click();
      await panel.waitFor({ state: 'detached' });
      await at(from);
    }
    await go('#/calls', '.meeting-card');
  };

  // ---------------------------------------------------------------- the page: meetings first, who is in, Join
  await size(...PC);
  await demo('meeting-away');
  await go('#/calls', '.meeting-card');
  const meetings = page.locator('.calls-section[aria-label="Meetings"]');
  assert.equal(await page.locator('.calls-section').first().getAttribute('aria-label'), 'Meetings', 'meetings come first');
  const card = meetings.locator(`.meeting-card[data-chat="${design.id}"]`);
  assert.equal((await card.locator('.meeting-card-line').textContent()).trim(), '3 here');
  assert.equal(await card.locator('.meeting-faces').getAttribute('aria-label'), 'Ava, Cleo, Dan');
  assert.equal((await meetings.locator(`.meeting-card[data-chat="${standup.id}"] .meeting-card-line`).textContent()).trim(), 'Nobody here');
  assert.equal(await meetings.locator('.meeting-card[data-chat]').count(), 2, 'the two rooms; a group is no meeting');
  assert.equal((await meetings.locator(`.meeting-card[data-chat="${standup.id}"] .calls-title`).textContent()).trim(), 'Standup');
  assert.equal(await page.locator(`.calls-section.compact .calls-entry[data-chat="${design.id}"]`).count(), 0, 'the running meeting is one card, not a call row too');
  assert.equal(await page.locator('.calls-section.compact').last().getAttribute('aria-label'), 'Start a call');
  assert.match(await page.locator('.meetings-empty').textContent(), /Join a meeting or start a new one/);
  assert.equal(await page.getByRole('button', { name: 'New company meeting' }).count(), 1, 'one way to a new company meeting across both panes');
  assert.equal(await page.getByRole('button', { name: 'New private meeting' }).count(), 1, 'and one to one of your own');
  await shot('pc-page');

  // ---------------------------------------------------------------- a meeting's own settings, on pc
  await ownSettings('pc');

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
  assert.equal(await page.locator('.meeting-not-in').textContent(), 'You hear nobody here until you join');
  await laidOut('not joined, PC');
  const offCentre = () => page.evaluate(() => {
    const grid = document.querySelector('.meeting-grid').getBoundingClientRect();
    const last = [...document.querySelectorAll('.meeting-grid > li')].at(-1).getBoundingClientRect();
    return Math.round(Math.abs((grid.left + grid.right) / 2 - (last.left + last.right) / 2));
  });
  assert.ok(await offCentre() <= 1, 'a last row that is not full is centred');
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
  assert.deepEqual(await words(), ['Mute', 'Camera', 'Share', 'Chat', 'More'], 'a word under every round button');
  assert.deepEqual(await speakingLook(), { ring: 'none', border: '3px' }, 'one speaking signal: the tile border, no ring');
  await shot('pc-joined');
  const self = page.locator('[data-self]');
  await self.click();
  assert.equal(await self.getAttribute('data-self'), 'grid');
  await self.dragTo(page.locator('.meeting-frame'), { targetPosition: { x: 8, y: 8 } });
  assert.equal(await self.getAttribute('data-self'), 'top-left');
  await self.press('ArrowRight');
  assert.equal(await self.getAttribute('data-self'), 'top-right');
  await self.dblclick();
  assert.equal(await self.getAttribute('data-self'), 'grid');
  // the keyboard's place is visible on the dark stage
  await button('Mute').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await button('Mute').evaluate((node) => getComputedStyle(node).outlineStyle), 'solid', 'a focus ring on the stage');
  await shot('pc-focus');
  await button('Mute').evaluate((node) => node.blur());
  await button('Mute').click();
  await button('Unmute').waitFor();
  assert.equal(await page.locator('[data-tile="person:human"] .meeting-muted').count(), 1);
  await shot('pc-muted');
  await button('Unmute').click();

  // ---------------------------------------------------------------- the chat beside it
  await button('Chat').click();
  await page.locator('.meeting-chat .composer').waitFor({ timeout: 15_000 });
  await page.locator('.meeting-chat').getByText('The mockups are in the chat.', { exact: true }).waitFor({ timeout: 15_000 });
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
  await go('#/calls', '.meeting-add');
  await page.getByRole('button', { name: 'New company meeting' }).click();
  await page.getByLabel('Meeting name').fill('Planning');
  const typedLink = page.locator('#new-meeting-link');
  await typedLink.fill('Room 3');
  await page.keyboard.press('Enter');
  await page.getByText(OUTSIDE_LINK_HELP).waitFor({ timeout: 10_000 });
  await shot('pc-new-meeting');
  await typedLink.fill('meet.google.com/abc-defg-hij');
  await page.keyboard.press('Enter');
  await page.locator('.meeting-empty h3', { hasText: 'Planning' }).waitFor({ timeout: 15_000 });
  const planningHash = await page.evaluate(() => location.hash);
  assert.match(planningHash, /^#\/meeting\//);

  // its outside link: before Join, on its card, in its settings; a click opens exactly that address
  const meetLink = 'https://meet.google.com/abc-defg-hij';
  await app.evaluate(({ shell }) => { globalThis.openedLinks = []; shell.openExternal = async (url) => { globalThis.openedLinks.push(url); }; });
  const beforeJoin = page.locator('.meeting-join-row .meeting-outside');
  assert.equal((await beforeJoin.textContent()).trim(), 'Open in Google Meet');
  await shot('pc-link');
  await beforeJoin.click();
  await page.waitForTimeout(300);
  assert.deepEqual(await app.evaluate(() => globalThis.openedLinks), [meetLink]);
  await go('#/calls', '.meeting-card');
  const planning = page.locator(`.meeting-card[data-chat="${planningHash.split('/').at(-1)}"]`);
  assert.equal((await planning.locator('.meeting-outside').textContent()).trim(), 'Google Meet');
  assert.equal(await page.locator('.meeting-card .meeting-outside').count(), 1, 'only a meeting with a link has the button');
  assert.equal(await planning.evaluate((card) => card.querySelector('.meeting-outside').getBoundingClientRect().left >= card.getBoundingClientRect().left), true, 'the button stays inside its card');
  await shot('pc-page-link');
  // the link's own row, under Invite and Join; one press copies it
  const linkRow = planning.locator('.meeting-link');
  assert.equal(await linkRow.locator('.meeting-link-url').textContent(), meetLink);
  assert.equal(await planning.evaluate((card) => card.querySelector('.meeting-link').getBoundingClientRect().top >= card.querySelector('.meeting-card-actions').getBoundingClientRect().bottom - 1), true, 'the link stands below the buttons');
  // a stand-in, so that the test never writes over what a person had copied
  await page.evaluate(() => { window.copied = []; Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async (text) => { window.copied.push(text); } }); });
  await linkRow.getByRole('button', { name: 'Copy the link to Planning' }).click();
  await page.getByText('Link copied').waitFor({ timeout: 10_000 });
  assert.deepEqual(await page.evaluate(() => window.copied), [meetLink]);
  await planning.locator('.meeting-card-settings').click();
  assert.equal(await page.locator('.panel-view.meeting-settings').getByRole('textbox', { name: 'Meeting link' }).inputValue(), meetLink);
  await shot('pc-settings-link');
  await page.keyboard.press('Escape');
  await rpc.call('chats.update', { id: planningHash.split('/').at(-1), settings: { outsideLink: 'https://conference-rooms-berlin-1.zoom.us/wc/12345678901/join' } });
  await planning.locator('.meeting-outside', { hasText: 'conference-rooms-berlin-1.zoom.us' }).waitFor({ timeout: 10_000 });
  assert.equal(await planning.evaluate((card) => card.querySelector('.meeting-outside').getBoundingClientRect().left >= card.getBoundingClientRect().left), true, 'a long host name stays inside its card');
  assert.equal(await planning.evaluate((card) => new Set([...card.querySelectorAll('.meeting-card-actions > button')].map((one) => Math.round(one.getBoundingClientRect().top))).size), 1, 'a long host name leaves Join beside it');
  await shot('pc-page-host');

  // the calendar's form takes one too, and shows it again
  const teamsLink = 'https://teams.live.com/meet/9312345678901?p=abcDEF';
  await go('#/tasks', 'button[aria-label="New entry"]');
  await page.locator('button[aria-label="New entry"]').click();
  const entry = page.locator('.event-pane');
  await entry.getByLabel('Title').fill('Weekly');
  await entry.getByLabel('Meeting link', { exact: true }).fill('https://example.com/room');
  await entry.getByRole('button', { name: 'Save' }).click();
  await entry.locator('.event-problem', { hasText: LINK_PROBLEM }).waitFor({ timeout: 10_000 });
  await shot('pc-entry-refused');
  await entry.getByLabel('Meeting link', { exact: true }).fill(teamsLink);
  await entry.getByRole('button', { name: 'Save' }).click();
  await entry.waitFor({ state: 'detached', timeout: 10_000 });
  await page.locator('.cal-entry', { hasText: 'Weekly' }).first().click();
  await entry.waitFor({ timeout: 10_000 });
  assert.equal(await entry.getByLabel('Meeting link', { exact: true }).inputValue(), teamsLink);
  assert.equal(await entry.getByLabel('Notes').inputValue(), '', 'the link is no note of the person');
  await shot('pc-entry-link');
  await entry.getByRole('button', { name: 'Close' }).click();

  // only a room is a meeting: a group at the meeting's address opens as its chat
  await go(`#/meeting/${leadership.id}`, '.composer');
  assert.equal(await page.evaluate(() => location.hash), `#/chat/${leadership.id}`);
  assert.equal(await view.count(), 0);

  // ---------------------------------------------------------------- the phone
  await size(...PHONE);
  await demo('meeting');
  await go(meetingHash, '.meeting-grid');
  await page.waitForSelector('.mobile-shell');
  assert.equal(await page.locator('.tab-bar').count(), 0, 'a meeting is its own screen');
  assert.equal(await page.locator('.meeting-grid').getAttribute('data-columns'), '2');
  await laidOut('joined, phone');
  assert.deepEqual(await words(), ['Mute', 'Camera', 'Chat', 'More'], 'phone shares from More');
  await shot('phone-joined');
  await button('More').click();
  await page.locator('.meeting-action').filter({ hasText: /Share screen|Screen sharing waiting/ }).waitFor();
  await page.keyboard.press('Escape');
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
  assert.deepEqual(await page.locator('.meeting-strip').evaluate((node) => ({ scrolls: node.scrollWidth > node.clientWidth, names: [...node.querySelectorAll('.meeting-name-text')].filter((name) => name.scrollWidth > name.clientWidth || !name.clientWidth).length })),
    { scrolls: false, names: 0 }, 'four tiles fit the phone strip with their names whole');
  await shot('phone-share');
  await demo('meeting-away');
  await go(meetingHash, '.meeting-join');
  assert.equal(await page.locator('.meeting-not-in').textContent(), 'You hear nobody here until you join');
  await shot('phone-not-joined');
  await go(planningHash, '.meeting-join-row .meeting-outside');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.meeting-join-row > *')].every((part) => { const box = part.getBoundingClientRect(); return box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight; })), true, 'Join, Chat and the link fit a phone');
  await shot('phone-link');
  await go('#/calls', '.meeting-card');
  assert.deepEqual(await page.locator('.meeting-card').evaluateAll((cards) => cards.filter((node) => {
    const [invite, join] = ['.meeting-invite', '.calls-pill'].map((part) => node.querySelector(part).getBoundingClientRect());
    return Math.abs(invite.top + invite.height / 2 - join.top - join.height / 2) > 1 || node.scrollWidth > node.clientWidth;
  }).length), 0, 'Invite and Join stand in one row on every card');
  assert.deepEqual(await page.locator('.meeting-link').evaluateAll((rows) => [rows.length > 0, rows.every((row) => { const card = row.closest('.meeting-card').getBoundingClientRect(); const box = row.querySelector('button').getBoundingClientRect(); return box.left >= card.left && box.right <= card.right && box.right <= window.innerWidth; })]), [true, true], 'Copy link stays on a phone card');
  await shot('phone-page');

  // ---------------------------------------------------------------- a meeting's own settings, on phone
  await ownSettings('phone');

  assert.deepEqual(errors, [], 'no renderer errors');
});
