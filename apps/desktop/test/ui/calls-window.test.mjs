// Calls rebuilt (DESIGN 07.12.2026 §2, §9.1): Electron window check of the call screens in an isolated test profile with
// the demo engine and the screens' demo call (localStorage 'autark.demoCall', src/ui/calls/call-live-store.ts – no audio,
// no runtime call; set, then reload):
//   * the accept address (#/chat/<id>?answer=<callId>&autoAudio=1) answers only when the Android app confirms it;
//   * the call address (#/chat/<id>?call=1) opens the chat and starts no call in a browser or PC window;
//   * the call sheet: a 1:1 says "Call Ava" and starts this chat's call without a scope; a group says "Call everyone
//     here" with Luna's line, a tapped row "Call Ben" (scope pick); Whole system "Call everyone" (scope system) with search;
//   * the in-call screen (PC: docked beside the chat; phone: full screen): who is in, the Digest line under each face,
//     "Listening: Cleo, Dan +8", one knocking agent, the engine badge and its details; Stop shows the banner, Continue ends
//     it; the stopped and quiet-voice states; ▾ makes it the pill, which stays on other screens and opens it again;
//   * an agent's ring with sound and display only; the Calls page with the running call and a missed one; the Calls tab
//     in the phone's tab bar (reorderable); Settings → Models;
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
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('calls: sheet, in-call screen, pill, incoming, Calls page and Settings → Models', { timeout: 300_000 }, async (t) => {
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
  const directResult = await rpc.call('chats.direct', { memberId: ava.id });
  const direct = { id: directResult.id ?? directResult.conversationId };
  const group = await rpc.call('chats.create', { title: 'Leadership', agentIds: [ava.id, ben.id] });
  const allChats = await rpc.call('chats.list', { includeHidden: true });
  assert.equal(allChats.some((chat) => chat.settings.room), false, 'no meeting comes by itself: only a company\'s setup makes one (company-room-window.test.mjs)');
  // nothing in the Meetings list yet: New call stands below the two empty groups and opens the call sheet
  await page.evaluate(() => { location.hash = '#/calls'; });
  const emptyActions = page.locator('.calls-page .meeting-actions');
  await emptyActions.waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.calls-page .meeting-card, .calls-page .calls-entry[data-state]').count(), 0, 'an empty list');
  await emptyActions.getByRole('button', { name: 'New call' }).click();
  await page.locator('.call-sheet .call-main').waitFor({ timeout: 10_000 });
  assert.equal((await page.locator('.call-sheet .call-main').textContent()).trim(), 'Call everyone');
  await page.keyboard.press('Escape');
  await page.locator('.call-sheet').waitFor({ state: 'detached', timeout: 10_000 });
  const lounge = await rpc.call('chats.create', { title: 'Lounge', agentIds: [], room: true });
  assert.ok(!(await rpc.call('chats.list')).some((chat) => chat.id === lounge.id), 'an empty meeting is not in the chat list');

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

  // the call address (#/chat/<id>?call=1) opens the chat; here no Android app opened it: no call, no sheet, and the query is gone
  await go('#/tasks');
  await page.evaluate((id) => { location.hash = `#/chat/${id}?call=1`; }, direct.id);
  await callCell.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(3_000);
  assert.equal(await page.evaluate(() => location.hash), `#/chat/${direct.id}`, 'the chat is open, without the query');
  assert.equal(await started(), null, 'the address started no call');
  assert.equal(await sheet.count(), 0);
  // inside the Android app: `opened` is the chat whose call its bubble opened ('' none), null no callOpened in its status
  const inApp = async (opened) => {
    await go('#/tasks');
    await page.evaluate((chat) => {
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 AutarkAndroid/0.0.0-test', configurable: true });
      const channel = new MessageChannel();
      let left = chat;
      channel.port1.onmessage = (event) => {
        if (JSON.parse(event.data).t !== 'call.opened' || left === null) return;
        channel.port1.postMessage(JSON.stringify({ t: 'call.opened', chat: left }));
        left = '';
      };
      channel.port1.postMessage(JSON.stringify({ t: 'status', connected: true, callPc: true, ...(chat === null ? {} : { callOpened: true }) }));
      window.postMessage('autark-port', '*', [channel.port2]);
    }, opened);
    await page.evaluate((id) => { location.hash = `#/chat/${id}?call=1`; }, direct.id);
    await callCell.waitFor({ timeout: 15_000 });
    for (const end = Date.now() + 3_000; Date.now() < end && !(await started()); ) await page.waitForTimeout(100);
    const call = await started();
    await clearStarted();
    return call;
  };
  assert.equal(await inApp(''), null, 'the app did not open this call itself');
  assert.equal(await inApp(group.id), null, 'it opened another chat\'s call');
  assert.deepEqual(await inApp(direct.id), { conversationId: direct.id }, 'its bubble opened this chat\'s call');
  assert.deepEqual(await inApp(null), { conversationId: direct.id }, 'without callOpened in its status the bubble\'s call starts');
  await demo({ recent: true });

  await openChat(direct);
  await openSheet();
  assert.equal(await mainText(), 'Call Ava');
  assert.equal(await sheet.locator('.call-luna-line').count(), 0, 'no Luna line for one agent');
  assert.equal((await sheet.locator('.call-sheet-head strong').textContent()).trim(), 'Call Ava');
  assert.equal(await sheet.getByRole('switch', { name: 'Whole system' }).count(), 0, 'a 1:1 has no Whole system switch');
  assert.equal(await sheet.locator('.call-members').count(), 0, 'a 1:1 has nobody to pick');
  await shot('pc-sheet-1to1');
  await main.click();
  assert.deepEqual(await started(), { conversationId: direct.id }, 'this chat\'s call carries no scope');
  await clearStarted();

  // Groups expose their standing room directly, not the 1:1 ringing sheet.
  await openChat(group);
  await page.locator('.chat-header [data-cell="call"] button[aria-label="Join"]').waitFor({ timeout: 10_000 });
  assert.equal(await sheet.count(), 0, 'group Join does not open a ringing sheet');
  await shot('pc-group-join');
  await size(...PHONE);
  await openChat(group);
  await page.locator('.chat-header [data-cell="call"] button[aria-label="Join"]').waitFor({ timeout: 10_000 });
  await shot('phone-group-join');
  await openChat(direct);
  await openSheet();
  await shot('phone-sheet-1to1');
  await page.keyboard.press('Escape');

  // the Calls tab: in the tab bar, and it moves with the saved order
  const tabs = async () => (await page.locator('.tab-bar .tab-label').allTextContents()).map((label) => label.trim());
  await go('#/tasks', '.tab-bar');
  assert.ok((await tabs()).includes('Meetings'), `the Meetings tab (${await tabs()})`);
  await rpc.call('settings.update', { preferences: { navOrder: ['calls', 'tasks', 'chats', 'team'] } });
  for (const end = Date.now() + 10_000; Date.now() < end && (await tabs())[0] !== 'Meetings'; ) await page.waitForTimeout(200);
  assert.equal((await tabs())[0], 'Meetings', 'reordered');
  await rpc.call('settings.update', { preferences: { navOrder: [] } });

  // ---------------------------------------------------------------- the Calls page (3.1.91, Felix's CALLS-PAGE.md)
  // one entry per chat: the group a bar (· 2 calls), the 1:1s rows; tap opens the chat at its newest call (lit); the
  // button beside it calls again without leaving the page; the 1:1s nobody called yet follow; the tab's red count of
  // missed calls clears once the page shows
  const callItem = await rpc.call('messages.send', { conversationId: group.id, body: 'the line that stands for the group\'s newest call' });
  const other = await rpc.call('chats.create', { title: 'Book team', agentIds: [ava.id, ben.id] });
  await page.evaluate(() => localStorage.setItem('wf.callsSeenAt', '1')); // nothing seen yet: the missed call counts
  await demo({ recent: true, chat: group.id, recentIn: { direct: direct.id, other: other.id, itemId: callItem.id } });
  await go('#/tasks', '.tab-bar');
  const callsTab = page.locator('.tab-bar .tab', { hasText: 'Meetings' });
  for (const end = Date.now() + 10_000; Date.now() < end && !(await callsTab.locator('.tab-badge').count()); ) await page.waitForTimeout(200);
  assert.equal((await callsTab.locator('.tab-badge').textContent()).trim(), '1', 'a missed call puts a red count on the Calls tab');
  await go('#/calls', '.calls-entry');
  const entry = (chat) => page.locator(`.calls-page .calls-section:not([aria-label="Meetings"]) .calls-entry[data-chat="${chat.id}"]`).first();
  const rooms = page.locator('.calls-section[aria-label="Meetings"]');
  assert.equal(await page.locator('.calls-section').first().getAttribute('aria-label'), 'Meetings', 'meetings appear first');
  assert.equal(await rooms.locator('.meeting-card').first().getAttribute('data-chat'), lounge.id, 'the one meeting');
  await rooms.locator(`.meeting-card[data-chat="${lounge.id}"] .calls-pill.join`).waitFor();
  if (new Date().getHours() >= 4) assert.deepEqual((await page.locator('.calls-section:not([aria-label="Meetings"]) .calls-day').allTextContents()).slice(0, 2), ['Today', 'Yesterday'], 'day sections, newest first'); // the demo's calls lie 25 min, 3 h and 26 h back
  assert.equal(await entry(group).getAttribute('class').then((name) => name.includes('bar')), true, 'a group is a bar');
  assert.match(await entry(group).locator('.calls-name').textContent(), /Leadership · 2/);
  assert.match(await entry(group).locator('.calls-line').textContent(), /^Call ended · .+ · 4:22$/, 'the call item\'s own words');
  assert.equal(await entry(direct).getAttribute('data-state'), 'missed');
  assert.match(await entry(direct).getAttribute('class'), /\brow\b.*\bunseen\b/, 'a 1:1 is a row; the unseen missed call is bold');
  assert.match(await entry(direct).locator('.calls-line').textContent(), /^Missed call · /);
  assert.equal(await entry(other).getAttribute('class').then((name) => name.includes('bar')), true);
  assert.equal(await callsTab.locator('.tab-badge').count(), 0, 'showing the page clears the count');
  await shot('phone-calls-page');
  // no plus in the header: New call stands in the page, below both groups of meetings
  const newCallButton = page.locator('.meeting-actions').getByRole('button', { name: 'New call' });
  const newCallBelowMeetings = async (where) => {
    assert.equal(await page.locator('[data-cell="new-call"]').count(), 0, `${where}: no plus in the header`);
    const groups = await page.locator('.meeting-group').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().bottom));
    const call = await newCallButton.evaluate((one) => one.getBoundingClientRect().top);
    // also in the PC's narrow column: a card's buttons share one row, and nothing is wider than the list
    const loose = await page.locator('.calls-scroll').evaluate((list) => {
      const rows = [...list.querySelectorAll('.meeting-card-actions')].filter((row) => { const middles = [...row.children].map((one) => one.getBoundingClientRect()).map((box) => box.top + box.height / 2); return Math.max(...middles) - Math.min(...middles) > 4; });
      const edge = list.getBoundingClientRect().right;
      const wide = [...list.querySelectorAll('.meetings button')].filter((one) => one.getBoundingClientRect().right > edge + 0.5);
      return [...rows, ...wide].map((one) => one.textContent).concat(list.scrollWidth > list.clientWidth ? ['sideways scroll'] : []);
    });
    assert.deepEqual(loose, [], `${where}: nothing stacks or sticks out`);
    assert.equal(groups.length, 2, `${where}: Company and Yours`);
    assert.ok(groups.every((bottom) => bottom <= call), `${where}: below both groups`);
  };
  await newCallBelowMeetings('phone');
  await newCallButton.click();
  await main.waitFor({ timeout: 10_000 });
  assert.equal(await mainText(), 'Call everyone', 'New call opens the sheet on the phone');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached', timeout: 10_000 });
  // call again: that chat's call starts; the page stays
  await entry(direct).locator('.calls-again').click();
  assert.deepEqual(await started(), { conversationId: direct.id }, 'call again starts a call in that chat');
  assert.equal(await page.evaluate(() => location.hash), '#/calls');
  await clearStarted();
  // the search filters by name; no match says so
  await page.locator('.mobile-top [data-cell="search"]').first().click();
  await page.locator('.mobile-top input').fill('lead');
  for (const end = Date.now() + 5_000; Date.now() < end && (await page.locator('.calls-page .calls-section:not([aria-label="Meetings"]) .calls-entry').count()) !== 1; ) await page.waitForTimeout(100);
  assert.equal(await page.locator('.calls-page .calls-section:not([aria-label="Meetings"]) .calls-entry').count(), 1, 'only Leadership history');
  await page.locator('.mobile-top input').fill('zzz');
  await page.getByText('No calls with “zzz”').waitFor({ timeout: 5_000 });
  await page.keyboard.press('Escape');
  await page.locator('.calls-page .calls-entry').nth(2).waitFor({ timeout: 5_000 });
  // tap: the chat opens at its newest call, the call's line lit; Back returns to Calls
  await entry(group).locator('.calls-open').click();
  await page.locator('.composer').waitFor({ timeout: 15_000 });
  assert.equal(await page.evaluate(() => location.hash), `#/calls/${group.id}`);
  await page.locator(`[data-message-id="${callItem.id}"].flash`).waitFor({ timeout: 10_000 });
  await shot('phone-calls-open-chat');
  await page.locator('.chat-header [data-cell="back"]').first().click();
  await page.locator('.calls-page .calls-entry').first().waitFor({ timeout: 10_000 });
  assert.equal(await page.evaluate(() => location.hash), '#/calls', 'Back returns to Calls');
  // the computer: the list in the side zone, the chosen chat in the main zone, the list stays
  await size(...PC);
  await go('#/calls', '.calls-page .calls-entry');
  await shot('pc-calls-page');
  await entry(group).locator('.calls-open').click();
  await page.locator('.composer').waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.calls-page .calls-entry').count() >= 3, true, 'the list stays beside the chat');
  assert.match(await entry(group).getAttribute('class'), /\bselected\b/);
  await page.locator(`[data-message-id="${callItem.id}"]`).waitFor({ timeout: 10_000 });
  await shot('pc-calls-open-chat');
  // New call: the call sheet for the whole company
  await newCallBelowMeetings('PC');
  await newCallButton.click();
  await main.waitFor({ timeout: 10_000 });
  assert.equal(await mainText(), 'Call everyone', 'New call opens the sheet on Whole system');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached', timeout: 10_000 });

  // ---------------------------------------------------------------- a running call (PC: docked beside the chat)
  await demo({ state: 'normal', chat: group.id, recent: true });
  await openChat(group);
  const panel = page.locator('.in-call.panel');
  await panel.waitFor({ timeout: 15_000 });
  const inFaces = panel.locator('.call-in');
  assert.equal(await inFaces.count(), 2, 'two agents in');
  assert.deepEqual((await panel.locator('.call-in-name').allTextContents()).map((name) => name.trim()), ['Ava · lead', 'Ben']);
  assert.equal((await inFaces.first().locator('.call-in-doing').textContent()).trim(), 'running tests · 2m', 'what each agent does, without a tap');
  assert.equal(await inFaces.nth(1).locator('.call-in-why').textContent(), "it's about Instagram", '3.4.61: why it came in, without a model name');
  assert.match(await panel.locator('.call-listening').textContent(), /Listening: Cleo, Dan \+8/);
  assert.equal(await panel.locator('.call-knock').count(), 1, 'one agent knocks');
  assert.match(await panel.locator('.call-knock').textContent(), /Noel/);
  assert.equal((await panel.locator('.call-engine-badge').textContent()).trim(), 'ChatGPT Live');
  assert.match(await panel.locator('.in-call-notice').textContent(), /AI voice/);
  await shot('pc-incall-normal');
  await panel.locator('.call-engine-badge').click();
  const details = page.locator('.call-engine-details');
  await details.waitFor({ timeout: 5_000 });
  assert.match(await details.textContent(), /gpt-live-1\.2-codex/);
  assert.match(await details.textContent(), /your plan/);
  assert.doesNotMatch(await details.textContent(), /unofficial/i);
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
  await page.locator('.global-call-bar .in-call.panel').waitFor({ timeout: 10_000 });
  assert.equal(await panel.isVisible(), true, 'the call panel persists when navigating away from chat');
  const runningEntry = entry(group);
  await runningEntry.waitFor({ timeout: 10_000 });
  assert.equal(await runningEntry.getAttribute('data-state'), 'running', 'the running call heads the list');
  assert.match(await runningEntry.locator('.calls-line').textContent(), /^On call · .+ · \d+:\d{2} · on PC$/, 'the item\'s words, the devices on a computer');
  assert.equal((await runningEntry.locator('.calls-pill').textContent()).trim(), 'Open', 'this device is in it: Open, not Join');
  await shot('pc-calls-page-running');

  // ---------------------------------------------------------------- the phone: full screen, the pill
  await size(...PHONE);
  await openChat(group);
  const layer = page.locator('.in-call-layer .in-call.phone');
  await layer.waitFor({ timeout: 10_000 });
  assert.equal(await layer.locator('.call-in').count(), 2);
  assert.match(await layer.locator('.call-listening').textContent(), /Listening: Cleo, Dan \+8/);
  assert.equal(await layer.locator('.call-knock').count(), 1);
  // + Add on the phone: the panel lies over the full-screen call, its switch takes the tap
  await layer.getByRole('button', { name: 'Add to the call' }).click();
  await wholeSwitch.click();
  await shot('phone-add-group');
  await addSheet.getByRole('button', { name: 'Close' }).click();
  await addSheet.waitFor({ state: 'detached', timeout: 5_000 });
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
  // the call made small: its pill goes along on every screen, and Open brings the call back
  await demo({ state: 'normal', chat: group.id, recent: true });
  await openChat(group);
  await layer.waitFor({ timeout: 10_000 });
  await layer.getByRole('button', { name: 'Shrink the call' }).click();
  const pill = page.locator('.call-pill');
  await pill.waitFor({ timeout: 5_000 });
  assert.match(await pill.textContent(), /\d+:\d{2} Ava/);
  await go('#/tasks', '.tab-bar');
  assert.equal(await pill.count(), 1, 'the pill stays on other screens');
  await shot('phone-pill-tasks');
  await go('#/calls', '.calls-page');
  await shot('phone-calls-page-running');
  assert.equal(await pill.count(), 1, 'the global call bar stays on the Calls page');
  await page.locator('.calls-page .calls-entry[data-state="running"] .calls-pill').first().click(); // Open: back to the call
  await layer.waitFor({ timeout: 5_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal page scroll at phone width (${overflow}px)`);

  // ---------------------------------------------------------------- the quiet-voice state as the runtime sends it
  await demo({ state: 'quiet', chat: group.id });
  await size(...PC);
  await openChat(group);
  await panel.waitFor({ timeout: 15_000 });
  assert.equal((await panel.locator('.call-engine-badge').textContent()).trim(), 'ChatGPT Live · quiet');
  assert.match(await panel.locator('.in-call-notice').textContent(), /listens quietly/);
  assert.match(await panel.locator('.call-gate-line').textContent(), /Checking who's needed/);
  await shot('pc-incall-quiet');
  await size(...PHONE);
  await openChat(group);
  await layer.waitFor({ timeout: 10_000 });
  await shot('phone-incall-quiet');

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

  // ---------------------------------------------------------------- a long Meetings list: New call is still reached by scrolling
  await demo({ recent: true });
  for (let n = 1; n <= 12; n += 1) await rpc.call('chats.create', { title: `Room ${n}`, agentIds: [], room: true });
  await size(...PHONE);
  await go('#/calls', '.calls-page .meeting-card');
  for (const end = Date.now() + 10_000; Date.now() < end && (await page.locator('.calls-page .meeting-card').count()) < 13; ) await page.waitForTimeout(200);
  await newCallBelowMeetings('phone, long list');
  await newCallButton.scrollIntoViewIfNeeded();
  await shot('phone-calls-long-list');
  await newCallButton.click();
  await main.waitFor({ timeout: 10_000 });
  assert.equal(await mainText(), 'Call everyone', 'New call opens the sheet under a long list');
  await shot('phone-calls-long-list-sheet');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached', timeout: 10_000 });

  // ---------------------------------------------------------------- Settings → Models
  await demo(null);
  for (const [width, height, kind] of [[...PC, 'pc'], [...PHONE, 'phone']]) {
    await size(width, height);
    await go('#/settings/models', '.settings-content[data-section="models"]');
    const section = page.locator('.settings-content[data-section="models"]');
    assert.equal(await section.locator('#settings-calling').count(), 1, 'the one engine selector: Calling');
    assert.doesNotMatch(await section.textContent(), /At night|Stop words|Ringing/);
    await shot(`${kind}-settings-calls`);
  }

  assert.deepEqual(errors, [], 'no renderer errors');
});
