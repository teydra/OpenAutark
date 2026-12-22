// 1.1.33 (a user, 22.12.2026: "ich möchte alte gespräche löschen können"): the person takes calls out of the Meetings page's
// list, in the built app with its real runtime (the demo call of calls-window.test.mjs keeps nothing):
//   * a computer: right click on an entry, and Edit with a delete button at every entry; the question names the chat that
//     stays; Cancel changes nothing; the chat still shows its calls; a new call comes back alone; gone after a restart;
//   * a phone's width: a long press by finger; the tab's red number goes with the missed call; Clear list empties the rest;
//   * a running call has no delete, and Clear list leaves it.
// Finished calls are seeded into the test profile's database as runtime/calls/call-log.ts leaves them: no audio, no call.
// Owns: this check. Never: which calls the runtime lists (unit: calls/calls-cleared.test.ts), a real call.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots, light and dark.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const MINUTE = 60_000;
const PC = [1280, 820];
const PHONE = [420, 860];

let made = 0;
/** One call's row in a chat, `ago` ms back: over after `length` ms, missed (an agent rang) or still running. */
function seedCall(profile, chatId, { ago, length = 21_000, missedFrom, running = false }) {
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  try {
    const seq = Number(db.prepare('SELECT last_seq FROM conversations WHERE id = ?').get(chatId).last_seq) + 1;
    const at = Date.now() - ago;
    const id = `msg_seeded_${++made}`;
    const call = { id: `call_seeded_${made}`, participant: 'device:pc', name: 'This PC', startedAt: at, lines: [],
      ...(running ? {} : { endedAt: at + length }), ...(missedFrom ? { ring: { by: missedFrom, why: 'the build is done', until: at + length } } : {}) };
    db.prepare(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments, mentions, priority, state,
      silent, meta, created_at) VALUES (?, ?, ?, 'system', 'system', 'status', 'Call from This PC', '[]', '[]', 'normal', 'final', 1, ?, ?)`)
      .run(id, chatId, seq, JSON.stringify({ status: { type: 'note', text: 'Call from This PC' }, call }), at);
    db.prepare('UPDATE conversations SET last_seq = ?, last_message_at = ? WHERE id = ?').run(seq, at, chatId);
    return id;
  } finally { db.close(); }
}

test('calls: one entry or the whole list leaves the Meetings page, the chats stay', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-calls-delete-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const errors = [];
  let app;
  let page;
  let rpc;
  const close = async () => { rpc?.close(); await app?.close().catch(() => undefined); };
  t.after(async () => {
    await close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const start = async () => {
    const since = Date.now(); // the second start reads its own runtime.json, not the first one's
    app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
    page = await app.firstWindow();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForSelector('.shell', { timeout: 60_000 });
    const info = await runtimeInfo(profile, 60_000, since);
    rpc = await connect(info.port, info.token, 'cli');
  };
  const size = async ([width, height]) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
    await page.waitForTimeout(600);
  };
  const go = async (hash, selector) => {
    await page.evaluate((to) => { location.hash = to; }, hash);
    await page.locator(selector).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
  };
  const shot = async (name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  const history = page_ => page_.locator('.calls-page .calls-section:not([aria-label="Meetings"]):not([aria-label="Start a call"]) .calls-entry');
  const listed = () => history(page).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-chat')));
  const entry = (chat) => page.locator(`.calls-page .calls-entry[data-chat="${chat.id}"]:not(.uncalled)`);
  const waitListed = async (chats, why) => {
    const wanted = chats.map((chat) => chat.id);
    for (const end = Date.now() + 10_000; Date.now() < end && JSON.stringify(await listed()) !== JSON.stringify(wanted); ) await page.waitForTimeout(100);
    assert.deepEqual(await listed(), wanted, why);
  };
  const menuItem = () => page.getByRole('menuitem', { name: /Delete from this list/ });
  const question = () => page.locator('.dialog-text').first();
  const answer = async (label) => {
    await page.locator('.dialog-actions').getByRole('button', { name: label, exact: true }).click();
    await question().waitFor({ state: 'detached', timeout: 5_000 });
  };
  const edit = (name) => page.locator('.calls-head').getByRole('button', { name, exact: true });

  // ---------------------------------------------------------------- a list like a real one
  await start();
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const person = async (name, role) => {
    const agent = await rpc.call('agents.create', { name, role, managerId: manager.id });
    const chat = await rpc.call('chats.direct', { memberId: agent.id });
    return { id: chat.id ?? chat.conversationId, agent: agent.id };
  };
  const clara = await person('Clara', 'Office');
  const ben = await person('Ben', 'Social Media');
  const mia = await person('Mia', 'Research');
  const team = await rpc.call('chats.create', { title: 'Book team', agentIds: [clara.agent, ben.agent] });
  const claraCalls = [seedCall(profile, clara.id, { ago: 9 * MINUTE }), seedCall(profile, clara.id, { ago: 6 * MINUTE }), seedCall(profile, clara.id, { ago: 3 * MINUTE })];
  seedCall(profile, ben.id, { ago: 12 * MINUTE, missedFrom: ben.agent });
  seedCall(profile, team.id, { ago: 15 * MINUTE, length: 262_000 });
  seedCall(profile, mia.id, { ago: 18 * MINUTE, length: 125_000 });
  await page.evaluate(() => localStorage.setItem('wf.callsSeenAt', '1')); // the missed call was not seen yet
  await page.reload(); // no event told the window about the seeded rows
  await page.waitForSelector('.shell', { timeout: 60_000 });

  // ---------------------------------------------------------------- a computer: right click, then Edit
  await size(PC);
  await go('#/calls', '.calls-page .calls-entry');
  await waitListed([clara, ben, team, mia]);
  await shot('pc-1-list');
  await entry(clara).click({ button: 'right' });
  await menuItem().waitFor({ timeout: 5_000 });
  await shot('pc-2-right-click');
  await menuItem().click();
  await question().waitFor({ timeout: 5_000 });
  assert.match(await question().textContent(), /The chat “Clara” and what was said in the calls stay\./, 'the question says what stays');
  await shot('pc-3-question');
  await answer('Cancel');
  await waitListed([clara, ben, team, mia], 'Cancel changes nothing');
  await entry(clara).click({ button: 'right' });
  await menuItem().click();
  await answer('Delete');
  await waitListed([ben, team, mia], 'the entry is gone at once');
  await page.locator(`.uncalled[data-chat="${clara.id}"]`).waitFor({ timeout: 5_000 }); // the chat stands among those to call
  await page.locator(`.uncalled[data-chat="${clara.id}"] .calls-open`).click();
  for (const id of claraCalls) await page.locator(`[data-message-id="${id}"]`).first().waitFor({ timeout: 10_000 });
  await go('#/calls', '.calls-page .calls-entry');

  assert.equal(await page.locator('.calls-delete').count(), 0, 'no delete button before Edit');
  await edit('Edit').click();
  assert.equal(await page.locator('.calls-delete').count(), 3, 'one at every entry');
  await shot('pc-4-edit');
  await entry(mia).getByRole('button', { name: 'Delete Mia from this list' }).click();
  assert.match(await question().textContent(), /^It leaves this list on all your devices\./);
  await answer('Delete');
  await waitListed([ben, team]);
  await edit('Done').click();
  assert.equal(await page.locator('.calls-delete').count(), 0);

  // ---------------------------------------------------------------- it stays gone after a restart; a new call comes back alone
  await close();
  await start();
  await go('#/calls', '.calls-page .calls-entry');
  await waitListed([ben, team], 'still gone after the app was closed and opened');
  seedCall(profile, clara.id, { ago: 0, length: 0 });
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await go('#/calls', '.calls-page .calls-entry');
  await waitListed([clara, ben, team], 'a new call brings the entry back');
  assert.equal(await entry(clara).locator('.calls-count').count(), 0, 'with the new call only, not four');

  // ---------------------------------------------------------------- a phone's width, by finger
  const running = await rpc.call('chats.create', { title: 'Launch', agentIds: [clara.agent, mia.agent] });
  seedCall(profile, running.id, { ago: MINUTE, running: true });
  await page.evaluate(() => { location.hash = '#/tasks'; }); // the list itself would mark the missed call as seen
  await page.waitForTimeout(300);
  await page.evaluate(() => localStorage.setItem('wf.callsSeenAt', '1'));
  await page.reload();
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  await size(PHONE);
  await go('#/tasks', '.tab-bar');
  const badge = page.locator('.tab-bar .tab', { hasText: 'Meetings' }).locator('.tab-badge');
  await badge.waitFor({ timeout: 10_000 });
  assert.equal((await badge.textContent()).trim(), '1', 'Ben\'s missed call is counted');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const press = async (row) => {
    const box = await row.boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 90, y: box.y + box.height / 2, id: 1 }] });
    await page.waitForTimeout(750);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(200);
  };
  await go('#/calls', '.calls-page .calls-entry');
  await waitListed([running, clara, ben, team]);
  await shot('phone-1-list');
  await press(entry(running));
  assert.equal(await menuItem().count(), 0, 'a running call has no delete');
  assert.equal(await page.evaluate(() => location.hash), '#/calls');
  await press(entry(ben));
  await menuItem().waitFor({ timeout: 5_000 });
  assert.equal(await page.evaluate(() => location.hash), '#/calls', 'the long press does not open the chat');
  await shot('phone-2-long-press');
  await page.evaluate(() => localStorage.setItem('wf.callsSeenAt', '1')); // so only the deletion can clear the number after the reload
  await menuItem().click();
  await question().waitFor({ timeout: 5_000 });
  await shot('phone-3-question');
  await answer('Delete');
  await waitListed([running, clara, team]);
  await page.evaluate(() => { localStorage.setItem('wf.callsSeenAt', '1'); location.hash = '#/tasks'; });
  await page.reload();
  await page.locator('.tab-bar').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1_500);
  assert.equal(await page.evaluate(() => localStorage.getItem('wf.callsSeenAt')), '1', 'nothing marked it as seen');
  assert.equal(await badge.count(), 0, 'a missed call that was taken out is not counted');

  await go('#/calls', '.calls-page .calls-entry');
  const button = await edit('Edit').boundingBox();
  await page.mouse.click(button.x + button.width / 2, button.y - 8); // a finger that lands a little too high still hits it
  assert.equal(await page.locator('.calls-delete').count(), 2, 'not at the running call');
  await shot('phone-4-edit');
  await edit('Clear list').click();
  await question().waitFor({ timeout: 5_000 });
  await shot('phone-5-clear-question');
  await answer('Clear list');
  await waitListed([running], 'the running call stays');
  assert.equal(await page.locator('.calls-edit').count(), 0, 'nothing left to delete: no Edit');
  await shot('phone-6-cleared');
  const chats = (await rpc.call('chats.list')).map((chat) => chat.id);
  for (const chat of [clara, ben, mia, team]) assert.ok(chats.includes(chat.id), 'every chat is still there');
  assert.deepEqual(errors, [], 'no renderer errors');
});
