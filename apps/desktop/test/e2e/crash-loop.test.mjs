// A message whose turn takes the app down (3.1.37), against the real headless runtime, started again and again on one profile
// like the desktop app does after a crash: the turn's own command kills the runtime process while a marker file is there. After
// the third crash the app stays up, the chat says so in one line, an ordinary restart changes nothing, and one tap on the line in
// a real browser (phone width and desktop width) gives the message its answer once the cause is gone; so does a new message.
// Uses an installed Chrome or Edge through playwright-core for the taps and does them over the RPC when neither exists.
// Screenshots land in test-results/<date>-crash-loop.
// Owns: this flow. Never: a real engine, real data.
// Run: npm run build && node --test test/e2e/crash-loop.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { detectChannel } from '../../src/runtime/browser/channel.ts';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = path.join(root, 'test-results', `${new Date().toISOString().slice(0, 10)}-crash-loop`);

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();

async function until(check, what, timeoutMs = 45_000) {
  for (const end = Date.now() + timeoutMs; ;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await delay(200);
  }
}

test('a message whose turn kills the app at every start: the app stays up after the third time, and one tap brings the message back', { timeout: 420_000 }, async (t) => {
  await mkdir(shots, { recursive: true });
  const dataDir = await mkdtemp(path.join(shots, 'runtime-'));
  const poison = path.join(dataDir, 'poison');
  const killer = path.join(dataDir, 'killer.mjs');
  // What the turn runs: it ends the runtime as a crash does (no shutdown step runs) as long as the marker is there.
  await writeFile(killer, `import { existsSync, readFileSync } from 'node:fs';
if (existsSync(${JSON.stringify(poison)})) process.kill(JSON.parse(readFileSync(${JSON.stringify(path.join(dataDir, 'runtime.json'))}, 'utf8')).pid, 'SIGKILL');
console.log('harmless');
`);
  let runtime;
  let browser;
  t.after(async () => {
    await browser?.close().catch(() => undefined);
    await runtime?.stop().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  const down = () => runtime.child.exitCode !== null || runtime.child.signalCode !== null;
  /** One start; true when the runtime went down by itself within the time a turn needs. The kill can beat startRuntime's first call. */
  const startAndWatch = async () => {
    runtime = undefined;
    try { runtime = await startRuntime({ dataDir, keepData: true }); } catch (error) {
      if (!/connection closed|exited|ECONNRESET|ECONNREFUSED|hang up/.test(String(error))) throw error;
      return true;
    }
    for (const end = Date.now() + 15_000; Date.now() < end;) { if (down()) return true; await delay(100); }
    return false;
  };
  const messages = async (chatId) => runtime.client.call('messages.list', { conversationId: chatId, limit: 100 });
  const heldLines = async (chatId) => (await messages(chatId)).filter((line) => line.meta?.status?.details?.held);

  runtime = await startRuntime({ dataDir, keepData: true });
  const manager = (await runtime.client.call('agents.list')).find((agent) => agent.template === 'manager');

  /** Sends a message whose turn kills the app and starts the app until it stays up; how many starts went down. */
  const killsAll = async (title) => {
    const chat = await runtime.client.call('chats.create', { title, agentIds: [manager.id] });
    await writeFile(poison, '');
    const body = `Please finish the report. [[tool:shell.exec ${JSON.stringify({ command: `node "${killer.replaceAll('\\', '/')}"` })}]]`;
    await runtime.client.call('messages.send', { conversationId: chat.id, body }).catch(() => undefined);
    await until(down, 'the turn to kill the runtime');
    let crashes = 1;
    while (await startAndWatch()) assert.ok(++crashes < 12, 'the app never gets on its feet');
    return { chat, crashes };
  };

  const first = await killsAll('Report');
  t.diagnostic(`the runtime went down ${first.crashes} times, then stayed up`);
  assert.equal(first.crashes, 3);
  assert.equal((await heldLines(first.chat.id)).length, 1, 'the chat says so once');
  t.diagnostic(`the line: ${(await heldLines(first.chat.id))[0].meta.status.text}`);
  await runtime.stop();
  assert.equal(await startAndWatch(), false, 'an ordinary restart does not begin it again');
  assert.equal((await heldLines(first.chat.id)).length, 1, 'still one line');

  await rm(poison); // the cause is gone
  const answered = async (chatId) => (await messages(chatId)).some((line) => line.authorKind === 'agent' && line.kind === 'text' && /harmless/.test(line.body));
  const text = 'Take it up again';
  if (channel) {
    browser = await chromium.launch({ channel, headless: true });
    const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
    const desk = await browser.newPage({ viewport: { width: 1180, height: 760 } });
    for (const page of [phone, desk]) {
      await page.goto(ownPageUrl(runtime));
      await page.waitForLoadState('load');
      await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, first.chat.id);
    }
    await phone.getByRole('button', { name: text }).waitFor({ timeout: 45_000 });
    await desk.getByRole('button', { name: text }).waitFor({ timeout: 45_000 });
    await phone.screenshot({ path: path.join(shots, 'phone-held.png') });
    await desk.screenshot({ path: path.join(shots, 'desktop-held.png') });
    await phone.getByRole('button', { name: text }).tap();
    await until(() => answered(first.chat.id), 'the answer after the tap');
    await desk.getByRole('button', { name: text }).waitFor({ state: 'detached', timeout: 20_000 });
    await delay(500);
    await phone.screenshot({ path: path.join(shots, 'phone-after.png') });
    await desk.screenshot({ path: path.join(shots, 'desktop-after.png') });
  } else {
    await runtime.client.call('messages.retry', { messageId: (await heldLines(first.chat.id))[0].id });
    await until(() => answered(first.chat.id), 'the answer after the tap');
  }
  assert.equal((await heldLines(first.chat.id)).length, 0, 'the line is gone');

  const second = await killsAll('Second report');
  assert.equal(second.crashes, 3);
  await rm(poison);
  await runtime.client.call('messages.send', { conversationId: second.chat.id, body: 'Are you there?' });
  await until(() => answered(second.chat.id), 'the answer after a new message');
  assert.equal((await heldLines(second.chat.id)).length, 0, 'a new message took it up as well');
  assert.equal(existsSync(poison), false);
});
