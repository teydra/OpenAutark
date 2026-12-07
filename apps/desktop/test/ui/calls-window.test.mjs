// Calls rebuilt (DESIGN 07.12.2026 §2, §9.1): Electron window check of the call screens in an isolated test profile with
// the demo engine and the screens' demo call (localStorage 'autark.demoCall', src/ui/calls/call-live-store.ts – no audio,
// no runtime call; set, then reload):
//   * the accept address (#/chat/<id>?answer=<callId>&autoAudio=1) answers only when the Android app confirms it;
//   * the call sheet: a 1:1 says "Call Ava" and starts this chat's call without a scope; a group says "Call everyone
//     here" with Luna's line, a tapped row "Call Ben" (scope pick); Whole system "Call everyone" (scope system) with search;
//   * the in-call screen (PC: docked beside the chat; phone: full screen): who is in, the Digest line under each face,
//     "Listening: Cleo, Dan +8", one knocking agent, the engine badge and its details; Stop shows the banner, Continue ends
//     it; the stopped and quiet-voice states; ▾ makes it the pill, which stays on other screens and opens it again;
//   * an agent's ring with sound and display only; the Calls page with the running call and a missed one; the Calls tab
//     in the phone's tab bar (reorderable); Settings → Calls;
//   * screenshots light and dark, phone and PC width; no renderer errors.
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

test('calls: sheet, in-call screen, pill, incoming, Calls page and Settings → Calls', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-calls-'));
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
    await page.waitForTimeout(600);
  };
  const PC = [1280, 820];
  const PHONE = [420, 860];
  /** One screen, light and dark: <name>-light.png, <name>-dark.png. */
  const shot = async (name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(350);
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
  const direct = await rpc.call('chats.create', { title: 'Ava', agentIds: [ava.id] });
  const group = await rpc.call('chats.create', { title: 'Leadership', agentIds: [ava.id, ben.id] });

  const go = async (hash, selector) => {
    await page.evaluate((to) => { location.hash = to; }, hash);
    if (selector) await page.locator(selector).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
  };
  const openChat = (chat) => go(`#/chat/${chat.id}`, '.composer');
  /** Sets the demo call and reloads (the store reads it once at start). */
  const demo = async (value) => {
    await page.evaluate((raw) => { if (raw) localStorage.setItem('autark.demoCall', raw); else localStorage.removeItem('autark.demoCall'); }, value ? JSON.stringify(value) : '');
    await page.reload();
    await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 }); // the phone layout has no .shell
    await page.waitForTimeout(500);
  };
  const started = async () => JSON.parse(await page.evaluate(() => document.documentElement.dataset.demoCallStart ?? 'null'));
  const clearStarted = () => page.evaluate(() => { delete document.documentElement.dataset.demoCallStart; });
  const sheet = page.locator('.call-sheet');
  const main = sheet.locator('.call-main');
  const callCell = page.locator('.chat-header [data-cell="call"] button[aria-label="Call"]');
  const openSheet = async () => { await callCell.click(); await main.waitFor({ timeout: 10_000 }); };
  const mainText = async () => (await main.textContent()).trim();

  // ---------------------------------------------------------------- the sheet (a demo with no call: nothing starts)
  await size(...PC);
  await demo({ recent: true });

  // the accept address (#/chat/<id>?answer=<callId>&autoAudio=1) alone never answers: the chat and the incoming card (REVIEW U-1)
  await demo({ ring: 'sound', chat: group.id });
  const acceptAddress = () => page.evaluate((id) => { location.hash = `#/chat/${id}?answer=demo-ring&autoAudio=1`; }, group.id);
  const answered = () => page.evaluate(() => document.documentElement.dataset.demoAnswer ?? null);
  await acceptAddress();
  await page.locator('.incoming-call').waitFor({ timeout: 15_000 });
  assert.equal(await page.evaluate(() => location.hash), `#/chat/${group.id}`, 'the query is gone (Back or a reload never asks again)');
  await page.waitForTimeout(9_000); // past the wait for the app (calls/accepted-call.ts APP_WAIT_MS): a browser has none
  assert.equal(await answered(), null, 'no Android app confirmed the Accept: nothing is answered');
  // the Android app's port says its Accept was tapped for this ring: answered at once
  await page.evaluate(() => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => { if (JSON.parse(event.data).t === 'call.accepted') channel.port1.postMessage(JSON.stringify({ t: 'call.accepted', callId: 'demo-ring' })); };
    window.postMessage('autark-port', '*', [channel.port2]);
  });
  await acceptAddress();
  for (const end = Date.now() + 10_000; Date.now() < end && !(await answered()); ) await page.waitForTimeout(100);
  assert.deepEqual(JSON.parse(await answered() ?? 'null'), { conversationId: group.id, callId: 'demo-ring', autoAudio: true });
  await demo({ recent: true });
  await page.locator('.composer').waitFor({ timeout: 15_000 });

  await openChat(direct);
  await openSheet();
  assert.equal(await mainText(), 'Call Ava');
  assert.equal(await sheet.locator('.call-luna-line').count(), 0, 'no Luna line for one agent');
  await shot('pc-sheet-1to1');
  await main.click();
  assert.deepEqual(await started(), { conversationId: direct.id }, 'this chat\'s call carries no scope');
  await clearStarted();

  await openChat(group);
  await openSheet();
  assert.equal(await mainText(), 'Call everyone here');
  assert.match(await sheet.locator('.call-luna-line').textContent(), /Luna listens and brings in who's needed/);
  assert.deepEqual((await sheet.locator('.call-member-name').allTextContents()).map((name) => name.trim()).sort(), ['Ava', 'Ben']);
  await shot('pc-sheet-group');
  // the engine line's menu: the voices that can run now, the plan voice "unofficial", an API voice with its price
  await sheet.locator('.call-engine-line').click();
  const engineMenu = page.getByRole('menu');
  await engineMenu.waitFor({ timeout: 5_000 });
  assert.match(await engineMenu.textContent(), /ChatGPT Live · your plan · unofficial/);
  assert.match(await engineMenu.textContent(), /GPT-Live · API key · ~\$0\.05\/min/);
  await shot('pc-sheet-engine-menu');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  if (!(await main.isVisible())) await openSheet();
  await sheet.locator('.call-member', { hasText: 'Ben' }).click();
  assert.equal(await mainText(), 'Call Ben');
  assert.equal(await sheet.locator('.call-luna-line').count(), 0, 'a pick needs no Luna');
  await main.click();
  assert.deepEqual(await started(), { conversationId: group.id, scope: { kind: 'pick', members: [ben.id] } });
  await clearStarted();

  await openSheet();
  await sheet.locator('.call-scope-switch').click();
  assert.equal(await mainText(), 'Call everyone');
  const everyone = (await sheet.locator('.call-member-name').allTextContents()).map((name) => name.trim());
  assert.ok(everyone.includes('Ava') && everyone.includes('Ben') && everyone.length >= 3, `the whole company (${everyone})`);
  await shot('pc-sheet-system');
  await sheet.locator('.call-search').fill('media');
  assert.deepEqual((await sheet.locator('.call-member-name').allTextContents()).map((name) => name.trim()), ['Ben'], 'search over the role');
  await sheet.locator('.call-search').fill('');
  await main.click();
  assert.deepEqual(await started(), { conversationId: group.id, scope: { kind: 'system' } });
  await clearStarted();

  // the phone's sheet: a bottom sheet over the chat
  await size(...PHONE);
  await openChat(group);
  await openSheet();
  assert.equal(await page.locator('.call-sheet.phone').count(), 1);
  await shot('phone-sheet-group');
  await sheet.locator('.call-scope-switch').click();
  await shot('phone-sheet-system');
  await page.keyboard.press('Escape');
  await openChat(direct);
  await openSheet();
  await shot('phone-sheet-1to1');
  await page.keyboard.press('Escape');

  // the Calls tab: in the tab bar, and it moves with the saved order
  const tabs = async () => (await page.locator('.tab-bar .tab-label').allTextContents()).map((label) => label.trim());
  await go('#/tasks', '.tab-bar');
  assert.ok((await tabs()).includes('Calls'), `the Calls tab (${await tabs()})`);
  await rpc.call('settings.update', { preferences: { navOrder: ['calls', 'tasks', 'chats', 'team'] } });
  for (const end = Date.now() + 10_000; Date.now() < end && (await tabs())[0] !== 'Calls'; ) await page.waitForTimeout(200);
  assert.equal((await tabs())[0], 'Calls', 'reordered');
  await rpc.call('settings.update', { preferences: { navOrder: [] } });

  // the Calls page with recent calls: a missed one marked
  await go('#/calls', '.calls-page');
  assert.equal(await page.locator('.calls-row.missed').count(), 1, 'the missed call is marked');
  assert.match(await page.locator('.calls-row.missed').textContent(), /Missed/);
  await shot('phone-calls-page-recent');
  await size(...PC);
  await go('#/calls', '.calls-page');
  await shot('pc-calls-page-recent');
  await page.locator('.calls-big').click();
  await main.waitFor({ timeout: 10_000 });
  assert.equal(await mainText(), 'Call everyone', 'the big Call button opens the sheet on Whole system');
  await page.keyboard.press('Escape');
  await page.locator('.call-sheet .icon-button[aria-label="Close"]').click().catch(() => undefined);

  // ---------------------------------------------------------------- a running call (PC: docked beside the chat)
  await demo({ state: 'normal', chat: group.id, recent: true });
  await openChat(group);
  const panel = page.locator('.in-call.panel');
  await panel.waitFor({ timeout: 15_000 });
  const inFaces = panel.locator('.call-in');
  assert.equal(await inFaces.count(), 2, 'two agents in');
  assert.deepEqual((await panel.locator('.call-in-name').allTextContents()).map((name) => name.trim()), ['Ava · lead', 'Ben']);
  assert.equal((await inFaces.first().locator('.call-in-doing').textContent()).trim(), 'running tests · 2m', 'what each agent does, without a tap');
  assert.match(await panel.locator('.call-listening').textContent(), /Listening: Cleo, Dan \+8/);
  assert.equal(await panel.locator('.call-knock').count(), 1, 'one agent knocks');
  assert.match(await panel.locator('.call-knock').textContent(), /Noel/);
  assert.equal((await panel.locator('.call-engine-badge').textContent()).trim(), 'ChatGPT Live');
  assert.match(await panel.locator('.in-call-notice').textContent(), /AI voice/);
  assert.equal(await panel.locator('.call-stop-banner').count(), 0, 'not stopped');
  await shot('pc-incall-normal');
  await panel.locator('.call-engine-badge').click();
  const details = page.locator('.call-engine-details');
  await details.waitFor({ timeout: 5_000 });
  assert.match(await details.textContent(), /gpt-live-1\.1-codex/);
  assert.match(await details.textContent(), /unofficial/);
  // 1.4.7679: the voice switch – ChatGPT ticked (Auto's pick), every voice listed, one that can't run greyed with why
  await details.locator('.call-voice-option').first().waitFor({ timeout: 5_000 });
  assert.match(await details.locator('.call-voice-option[aria-checked="true"]').textContent(), /ChatGPT Live/);
  assert.ok(await details.locator('.call-voice-option').count() >= 2, 'more than one voice to pick');
  assert.equal(await panel.locator('.call-control').count(), 3, 'only Mute, Audio and End (calm, like Dot)');
  assert.equal((await panel.locator('.call-control.hang-up').textContent()).trim(), 'End');
  await shot('pc-engine-popover');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // + Add: a group call offers the whole system; a private 1:1 call stays between the two and says what to do instead
  const addSheet = page.locator('.call-sheet');
  const addButton = panel.getByRole('button', { name: 'Add to the call' });
  const wholeSwitch = addSheet.getByRole('switch', { name: 'Whole system' });
  await addButton.click();
  await wholeSwitch.click();
  assert.match(await addSheet.locator('.call-sheet-note').textContent(), /also joins this chat/);
  await shot('pc-add-group');
  await addSheet.getByRole('button', { name: 'Close' }).click();
  const oneToOne = await rpc.call('chats.direct', { memberId: ava.id });
  const oneToOneId = oneToOne.id ?? oneToOne.conversationId;
  await demo({ state: 'normal', chat: oneToOneId });
  await openChat({ id: oneToOneId });
  await panel.waitFor({ timeout: 15_000 });
  await addButton.click();
  assert.match(await addSheet.locator('.call-sheet-note').textContent(), /private 1:1 call/);
  assert.equal(await wholeSwitch.count(), 0, 'nobody else can come into a 1:1');
  await shot('pc-add-private');
  await addSheet.getByRole('button', { name: 'Close' }).click();
  await demo({ state: 'normal', chat: group.id, recent: true });
  await openChat(group);
  await panel.waitFor({ timeout: 15_000 });

  // the Calls page shows the running call
  await go('#/calls', '.calls-page');
  assert.match(await page.locator('.calls-running').first().textContent(), /In call · Ava, Ben · \d+:\d{2}/);
  await shot('pc-calls-page-running');

  // ---------------------------------------------------------------- the phone: full screen, the pill
  await size(...PHONE);
  await openChat(group);
  const layer = page.locator('.in-call-layer .in-call.phone');
  await layer.waitFor({ timeout: 10_000 });
  assert.equal(await layer.locator('.call-in').count(), 2);
  assert.match(await layer.locator('.call-listening').textContent(), /Listening: Cleo, Dan \+8/);
  assert.equal(await layer.locator('.call-knock').count(), 1);
  // light means light (REVIEW U-2): the call screen follows the theme
  const background = async (scheme) => { await page.emulateMedia({ colorScheme: scheme }); await page.waitForTimeout(350); return layer.evaluate((el) => getComputedStyle(el).backgroundColor); };
  const darkBackground = await background('dark');
  assert.notEqual(await background('light'), darkBackground, 'the in-call screen has its own background per theme');
  await shot('phone-incall-normal');
  await layer.locator('.call-engine-badge').click();
  await details.waitFor({ timeout: 5_000 });
  await shot('phone-engine-popover');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  // 1.4.7679: ChatGPT at its plan's limit – still the pick shown, greyed, with why; the free voice talks meanwhile
  await demo({ state: 'normal', chat: group.id, limit: 'limit until Thu 08:38' });
  await openChat(group);
  await layer.waitFor({ timeout: 10_000 });
  await layer.locator('.call-engine-badge').click();
  const limited = details.locator('.call-voice-option', { hasText: 'ChatGPT Live' });
  await limited.waitFor({ timeout: 5_000 });
  assert.ok(await limited.isDisabled(), 'ChatGPT can\'t run now');
  assert.equal(await limited.getAttribute('aria-checked'), 'true', 'still the default pick');
  assert.match(await limited.textContent(), /limit until Thu 08:38/);
  await shot('phone-voice-switch-limit');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  // a stop is said ("Stop"); the screen shows it as the runtime sends it
  await demo({ state: 'stopped', chat: group.id, recent: true });
  await openChat(group);
  await layer.waitFor({ timeout: 10_000 });
  await layer.locator('.call-stop-banner').waitFor({ timeout: 5_000 });
  assert.match(await layer.locator('.call-stop-banner').textContent(), /Ava's work is on hold/);
  await shot('phone-incall-stopped');
  await layer.getByRole('button', { name: 'Shrink the call' }).click();
  const pill = page.locator('.call-pill');
  await pill.waitFor({ timeout: 5_000 });
  assert.match(await pill.textContent(), /\d+:\d{2} Ava.*Stopped/);
  await go('#/tasks', '.tab-bar');
  assert.equal(await pill.count(), 1, 'the pill stays on other screens');
  await shot('phone-pill-tasks');
  await go('#/calls', '.calls-page');
  await shot('phone-calls-page-running');
  assert.equal(await pill.count(), 0, 'the Calls page shows the running call itself – no second pill');
  assert.doesNotMatch(await page.locator('.calls-running').first().textContent(), /…/, 'the running line is whole');
  await page.locator('.calls-running').first().click(); // Back to call
  await layer.waitFor({ timeout: 5_000 });
  await layer.locator('.call-continue').click();
  await layer.locator('.call-stop-banner').waitFor({ state: 'detached', timeout: 5_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal page scroll at phone width (${overflow}px)`);

  // ---------------------------------------------------------------- the stopped and the quiet-voice states as the runtime sends them
  for (const state of ['stopped', 'quiet']) {
    await demo({ state, chat: group.id });
    await size(...PC);
    await openChat(group);
    await panel.waitFor({ timeout: 15_000 });
    if (state === 'stopped') assert.match(await panel.locator('.call-stop-banner').textContent(), /Ava's work is on hold/);
    if (state === 'quiet') {
      assert.equal((await panel.locator('.call-engine-badge').textContent()).trim(), 'ChatGPT Live · quiet');
      assert.match(await panel.locator('.in-call-notice').textContent(), /listens quietly/);
      assert.match(await panel.locator('.call-gate-line').textContent(), /Luna is listening/);
    }
    await shot(`pc-incall-${state}`);
    await size(...PHONE);
    await openChat(group);
    await layer.waitFor({ timeout: 10_000 });
    await shot(`phone-incall-${state}`);
  }

  // ---------------------------------------------------------------- an agent's ring: with sound, display only
  for (const ring of ['sound', 'display']) {
    await demo({ ring, chat: group.id });
    for (const [width, height, kind] of [[...PC, 'pc'], [...PHONE, 'phone']]) {
      await size(width, height);
      await go('#/tasks');
      const card = page.locator(`.incoming-call.alert-${ring}`);
      await card.waitFor({ timeout: 10_000 });
      assert.match(await card.locator('.incoming-title').textContent(), /Ava calls/);
      assert.match(await card.locator('.incoming-why').textContent(), /The build is ready/);
      if (ring === 'display') assert.match(await card.textContent(), /Display only – no sound/);
      for (const name of ['Decline', 'Answer by text', 'Accept']) assert.equal(await card.getByRole('button', { name }).count(), 1, name);
      await shot(`${kind}-incoming-${ring}`);
    }
  }

  // ---------------------------------------------------------------- Settings → Calls
  await demo(null);
  for (const [width, height, kind] of [[...PC, 'pc'], [...PHONE, 'phone']]) {
    await size(width, height);
    await go('#/settings/calls', '.settings-content[data-section="calls"]');
    const section = page.locator('.settings-content[data-section="calls"]');
    for (const words of ['Voice for calls', 'Ringing', 'At night', 'Stop words', 'Audio Port']) assert.match(await section.textContent(), new RegExp(words));
    await shot(`${kind}-settings-calls`);
  }

  assert.deepEqual(errors, [], 'no renderer errors');
});
