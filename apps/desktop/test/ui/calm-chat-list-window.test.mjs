// Electron window check of a chat list that stays calm (runtime/devices/sync/chat-hold.ts, chats-run.ts): the app on a PC that is
// new, and on one that was away for long, beside a second runtime on this machine that has everything (another PC of the same person).
//   * the list keeps its order while the missed lines come in, then changes once – every order drawn is recorded, so a short jump is seen;
//   * its dots are what the person has not read on any device, from the first time the chats are drawn;
//   * "Loading chats" stands in the list's header meanwhile and goes; a chat can be opened and written in while it does,
//     and the line lands in that chat on both PCs, though the join gives this PC's own chats other ids (ui/lib/moved-ids.ts);
//   * no renderer errors.
// The two are linked over this machine's LAN address (skipped without any); discovery stays on loopback.
// Run: npm run build && node --test --import ./test/ui/lib/env.mjs test/ui/calm-chat-list-window.test.mjs   SCREENSHOTS=<dir> keeps the
// pictures. Owns: this check. Never: how fast it loads, or what goes first (test/unit/devices/sync-chats-first.test.ts).

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, connectYes, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';
const CHATS = 200, ROUNDS = 25, MISSED_ROUNDS = 12; // far more lines than one answer of a sync holds (500)

async function until(read, ok, what, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)?.slice(0, 800)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** In the page: each different state the other PC's chats ("Chat 001" …) are drawn in, with their dots, and when the loading sign came and went. A row names the agent first: "Manager · Chat 001". */
const record = () => {
  const begun = performance.now();
  window.__lists = [];
  window.__signs = [];
  const look = () => {
    const rows = [...document.querySelectorAll('.chat-row')].map((row) => [(row.querySelector('.row-title')?.textContent ?? '').split(' · ').at(-1), row.querySelector('.unread-badge')?.textContent ?? ''])
      .filter(([title]) => /^Chat \d+$/.test(title)).map(([title, unread]) => (unread ? `${title} (${unread})` : title));
    if (rows.length && rows.join() !== window.__lists.at(-1)?.join()) window.__lists.push(rows);
    const sign = Boolean(document.querySelector('[title="Loading chats"]'));
    if (sign !== (window.__signs.at(-1)?.sign ?? false)) window.__signs.push({ sign, at: Math.round(performance.now() - begun) });
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
  look();
};

/** The list as a PC's runtime has it, written like `record` does. */
const listOf = async (client) => (await client.call('chats.list')).filter((chat) => /^Chat \d+$/.test(chat.title ?? ''))
  .sort((x, y) => (y.lastMessageAt ?? y.createdAt) - (x.lastMessageAt ?? x.createdAt)).map((chat) => (chat.unread ? `${chat.title} (${chat.unread})` : chat.title));

test('a PC that is new or was away: its chat list changes once, with the right dots, and says that it loads', { timeout: 600_000 }, async (t) => {
  const profile = await realpath(await mkdtemp(path.join(os.tmpdir(), 'workforce-calm-list-')));
  const other = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.8,127.0.0.7' } });
  let app, rpc;
  t.after(async () => {
    rpc?.close?.();
    await other.stop();
    await app?.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const errors = [];
  /** The app started on the profile, its list recorded from the first drawn window on. */
  const start = async () => {
    const since = Date.now();
    app = await electron.launch({
      executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
      env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }, { discovery: '127.0.0.7,127.0.0.8' }),
    });
    const page = await app.firstWindow();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.waitForSelector('.shell', { timeout: 60_000 });
    await page.evaluate(record);
    const info = await runtimeInfo(profile, 60_000, since);
    rpc = await connect(info.port, info.token, 'cli');
    return page;
  };
  const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const sign = (page) => page.locator('[title="Loading chats"]');

  // The other PC: many chats, lines written across all of them, answers in some, a few of these read there. A chat that gets an
  // answer has an agent of its own, and every agent is paused but while it answers: an idle one picks quiet lines up after two minutes
  // and answers in all its chats (runtime/chat/quiet-pickup.ts).
  const a = other.client;
  const manager = (await a.call('agents.list')).find((agent) => agent.template === 'manager');
  const chats = [];
  const asked = [4, 50, 90, 120, 170], askedLater = [10, 60];
  const helpers = new Map();
  const pause = (id, paused) => a.call('agents.update', { id, patch: { status: paused ? 'paused' : 'idle' } });
  await pause(manager.id, true);
  for (let i = 0; i < CHATS; i++) {
    const by = [...asked, ...askedLater].includes(i) ? await a.call('agents.create', { name: `Helper ${i + 1}` }) : manager;
    if (by !== manager) { helpers.set(i, by.id); await pause(by.id, true); }
    chats.push((await a.call('chats.create', { title: `Chat ${String(i + 1).padStart(3, '0')}`, agentIds: [by.id] })).id);
  }
  const write = async (rounds, word, to = chats) => {
    for (let round = 1; round <= rounds; round++) {
      const from = (round * 37) % to.length; // each round begins with another chat
      // A quiet line leaves its chat where it is. The last round's lines are not quiet and put every chat in a new place, one by one:
      // chats with the same time have no order between them. Not where an agent answers later – it would answer this line too.
      const last = round === rounds, together = last ? 1 : 20;
      for (let i = 0; i < to.length; i += together) {
        await Promise.all(to.slice(i, i + together).map((_, k) => {
          const id = to[(from + i + k) % to.length];
          return a.call('messages.send', { conversationId: id, body: `${word} ${round}`, silent: !last || helpers.has(chats.indexOf(id)) });
        }));
        if (last) await new Promise((resolve) => setTimeout(resolve, 2));
      }
    }
  };
  const answered = async (indexes) => {
    for (const i of indexes) {
      await pause(helpers.get(i), false);
      const before = (await a.call('messages.list', { conversationId: chats[i] })).filter((message) => message.authorKind === 'agent' && message.state === 'final').length;
      await a.call('messages.send', { conversationId: chats[i], body: 'How far are you?' });
      await until(() => a.call('messages.list', { conversationId: chats[i] }), (list) => list.filter((message) => message.authorKind === 'agent' && message.state === 'final').length > before, `the answer in chat ${i + 1}`);
      await pause(helpers.get(i), true);
    }
  };
  const readThere = async (i) => a.call('chats.markRead', { id: chats[i], seq: Math.max(...(await a.call('messages.list', { conversationId: chats[i] })).map((message) => message.seq)) });
  const filling = Date.now();
  await write(ROUNDS, 'Note');
  await answered(asked);
  for (const i of [50, 120]) await readThere(i);
  t.diagnostic(`the other PC has ${CHATS} chats after ${Date.now() - filling} ms`);
  const dots = (list) => list.filter((row) => row.includes('(')).map((row) => row.slice(0, 8)).sort();
  const first = await listOf(a);
  assert.deepEqual(dots(first), ['Chat 005', 'Chat 091', 'Chat 171'], 'there: a dot where an answer was not read');

  // This PC is new. It has one chat of its own, to write in while the others come.
  let page = await start();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900));
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const own = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const mine = await rpc.call('chats.create', { title: 'My own notes', agentIds: [own.id] });
  await rpc.call('messages.send', { conversationId: mine.id, body: 'Written before', silent: true });
  await page.locator('.chat-row', { hasText: 'My own notes' }).waitFor({ timeout: 30_000 });
  const peer = await until(() => a.call('remote.state').then(() => a.call('system.info')).then((info) => info.peer), (state) => state?.status === 'open', 'the other PC to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no LAN or tailnet address for the peer listener'); return; }
  await connectYes(rpc, (await a.call('remote.state')).self.myId);
  const [request] = await until(() => a.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the request');
  const linked = Date.now();
  await a.call('remote.decide', { id: request.id, accept: true });

  await sign(page).waitFor({ timeout: 60_000 });
  t.diagnostic(`new PC: the sign after ${Date.now() - linked} ms`);
  await shot(page, '1-new-pc-loading');
  await page.locator('.chat-row', { hasText: 'My own notes' }).locator('.chat-row-open').click();
  await page.locator('.composer-input').last().fill('Written while it loads');
  await page.locator('.composer-input').last().press('Enter');
  await page.locator('article.message.human', { hasText: 'Written while it loads' }).waitFor({ timeout: 15_000 });
  const during = await sign(page).count();
  await shot(page, '2-new-pc-written-meanwhile');
  t.diagnostic(`written ${during ? 'while the sign was there' : 'after the sign had gone'}`);

  /** Waits until the list is the other PC's, and returns every state it was drawn in. */
  const settled = async (want, what) => {
    await until(async () => {
      const list = await listOf(rpc), at = want.findIndex((row, i) => row !== list[i]);
      return { chats: list.length, at, here: list.slice(at, at + 5), there: want.slice(at, at + 5) };
    }, ({ chats: count, at }) => count === want.length && at < 0, `${what}: the runtime to have the same list`, 120_000).catch(async (error) => {
      const now = await listOf(a); // which of the two PCs is the one that is wrong
      throw new Error(`${error.message}; the other PC by now: ${JSON.stringify(want.flatMap((row, i) => (row === now[i] ? [] : [`${i}: ${row} -> ${now[i]}`])).slice(0, 5))}`);
    });
    await sign(page).waitFor({ state: 'detached', timeout: 60_000 });
    await page.waitForTimeout(3_000); // a late change would show by now
    const { lists, signs } = await page.evaluate(() => ({ lists: window.__lists, signs: window.__signs }));
    assert.ok(lists.length, `${what}: the window drew the other PC's chats`);
    t.diagnostic(`${what}: ${lists.length} state(s) of ${lists.map((list) => list.length).join(', ')} chats; the sign ${JSON.stringify(signs)}`);
    assert.deepEqual(lists.at(-1), want, `${what}: the order and the dots are the other PC's`);
    return lists;
  };
  assert.equal((await settled(first, 'new PC')).length, 1, 'new PC: the chats are drawn once, all in their place');
  /** Which of the two chats that had the same id before the join hold the line. */
  const holding = async (client) => {
    const found = [];
    for (const chat of await client.call('chats.list')) {
      if (['My own notes', 'Chat 001'].includes(chat.title) && (await client.call('messages.list', { conversationId: chat.id })).some((message) => message.body === 'Written while it loads')) found.push(chat.title);
    }
    return found;
  };
  assert.deepEqual(await holding(rpc), ['My own notes'], 'here the line is in the chat it was written in');
  await until(() => holding(a), (titles) => titles.join() === 'My own notes', 'the line in the same chat on the other PC');
  assert.equal(await page.locator('article.message.human', { hasText: 'Written while it loads' }).count(), 1, 'and that chat is still open');
  await shot(page, '3-new-pc-loaded');

  // This PC is off while the other one writes on; one dot was read there, another came.
  rpc.close();
  await app.close();
  await write(MISSED_ROUNDS, 'Later', chats.filter((_, i) => !asked.includes(i))); // a line of the person's own would read the chat
  await answered(askedLater);
  await readThere(4);
  await readThere(60);
  const second = await listOf(a);
  assert.deepEqual(dots(second), ['Chat 011', 'Chat 091', 'Chat 171'], 'there: one read since, one new');
  const stayed = second.filter((row, i) => row.slice(0, 8) === first[i].slice(0, 8)).length;
  assert.ok(stayed < CHATS / 4, `there: the order is another one (${stayed} chats in the same place)`);
  page = await start();
  await shot(page, '4-back-before');
  const states = await settled(second, 'back after a while');
  assert.equal(states.length, 2, 'back after a while: the list as it was, then once as it is');
  assert.deepEqual(states[0], first);
  await shot(page, '5-back-loaded');

  if (shots) t.diagnostic(`screenshots: ${shots}`);
  assert.deepEqual(errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text)), [], 'no renderer errors');
});
