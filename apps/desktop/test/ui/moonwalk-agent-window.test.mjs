// Which agent works in the browser with Moonwalk, as the person sees it (2.1.343), in the real app: the demo engine plays the
// agent, one server on this PC is the website and the model behind Moonwalk (lib/moon-world.mjs).
//   * an agent's job in the person's pane: the strip under that tab names the agent, its step and the seconds, and the chat
//     header says the same step; no field stands beside it, and a blank tab still offers the person theirs;
//   * Stop ends that job, and the agent hears that the person stopped it;
//   * a job that runs through brings its answer back to the agent, and the strip is gone.
// Owns: these checks and their pictures. Never: a real model, account or site, or the person's own jobs (moonwalk-people-window).
// Run: npm run build && node --test test/ui/moonwalk-agent-window.test.mjs   SCREENSHOTS=<dir> keeps the pictures.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { ANSWER, JOB, moonWorld, useWorld } from './lib/moon-world.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const PERSON_TOKEN = randomBytes(24).toString('hex'); // the person adds the model's key: agents work on no other one while paid use is off
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('the person sees which agent works in the browser with Moonwalk, at what step, and can stop it', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-moon-agent-'));
  const home = path.join(profile, 'home');
  const shots = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(home, { recursive: true });
  await mkdir(shots, { recursive: true });
  const world = await moonWorld();
  const app = await electron.launch({
    executablePath: electronPath, cwd: root, timeout: 60_000, args: [root, '--mute-audio'],
    env: testNetworkEnv(profile, { HOME: home, USERPROFILE: home, WORKFORCE_FAKE_ENGINE: '1', WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  const win = await app.firstWindow();
  t.after(async () => {
    await win.screenshot({ path: path.join(shots, 'agent-last.png'), timeout: 5000 }).catch(() => undefined);
    rpc?.close?.();
    await app.close().catch(() => undefined);
    await world.close();
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  win.setDefaultTimeout(20_000);
  const errors = [];
  win.on('pageerror', (error) => errors.push(error.message));
  const until = async (what, read, ms = 45_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await read();
      if (value) return value;
      if (Date.now() > end) assert.fail(`waited for ${what}`);
      await sleep(150);
    }
  };
  const shot = async (name) => { await win.waitForTimeout(250); await win.screenshot({ path: path.join(shots, `${name}.png`) }); };

  await win.waitForSelector('.shell, .onboarding', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON_TOKEN, 'cli');
  await rpc.call('settings.update', { onboarding: { completed: true, step: 'done' } });
  await useWorld(rpc, world, until);
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const lena = await rpc.call('agents.create', { name: 'Lena', role: 'Researcher', managerId: manager.id });
  const chat = await rpc.call('chats.create', { title: 'Harbour orders', agentIds: [manager.id, lena.id] });
  await rpc.call('chats.update', { id: chat.id, settings: { mode: 'browser' } });
  await win.reload();
  await win.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 860));

  /** Sends Lena the directives; the promise holds her finished answer. */
  const lenaDoes = async (body) => {
    const sent = await rpc.call('messages.send', { conversationId: chat.id, body: `@Lena ${body}`, mentions: [lena.id] });
    return { answer: () => until("Lena's answer", async () => (await rpc.call('messages.list', { conversationId: chat.id, limit: 30 }))
      .find((message) => message.authorId === lena.id && message.seq > sent.seq && message.body && message.state === 'final')?.body, 60_000) };
  };
  const giveJob = () => lenaDoes(`[[tool:browser.moonwalk ${JSON.stringify({ job: JOB, where: 'global' })}]]`);

  await win.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await win.locator('textarea.composer-input').waitFor();
  const pane = win.locator('.global-pane');
  const cell = win.locator('.frame-workspace-cell button');
  if ((await cell.getAttribute('aria-expanded')) !== 'true') await cell.click();
  await pane.locator('.browser-bar').waitFor();
  await (await lenaDoes(`[[tool:browser.open ${JSON.stringify({ url: `${world.url}/shop`, where: 'global', newTab: true })}]]`)).answer();
  const shopTab = pane.locator('.browser-strip-tab', { hasText: 'Harbour Supplies' }).first();
  await shopTab.waitFor();
  await shopTab.getByRole('tab').click();

  // ---- 1. at work: who, what, how long ----
  const moon = pane.getByRole('region', { name: 'Moonwalk' });
  const line = moon.locator('.moon-line');
  const field = moon.getByRole('textbox', { name: 'Job for Moonwalk' });
  world.hold();
  const stopped = await giveJob();
  await line.waitFor({ timeout: 45_000 });
  assert.equal(await line.locator('.moon-who').textContent(), 'Lena', 'the strip names the agent');
  await until('a step in words', async () => /\S/.test(await line.locator('.moon-step').textContent()));
  await until('seconds that count', async () => /^[1-9]\d*s$/.test(await line.locator('.moon-time').textContent()));
  assert.equal(await field.count(), 0, "no field of the person's on a tab an agent works in");
  const step = await line.locator('.moon-step').textContent();
  const job = win.locator('.work-view .work-tap').first();
  await until('the step in the title of her line above the composer', async () => (await job.getAttribute('title').catch(() => ''))?.toLowerCase().includes(step.toLowerCase()));
  await shot('30-agent-running');

  // the person can still give a job of their own, on another tab
  await pane.locator('.browser-strip').getByRole('button', { name: 'New tab', exact: true }).click();
  await field.waitFor();
  assert.equal(await line.count(), 0, "Lena's line stays with her tab");
  await shot('31-own-tab-beside-an-agent');
  await shopTab.getByRole('tab').click();
  await line.waitFor();

  // ---- 2. stopped by the person ----
  await line.getByRole('button', { name: 'Stop' }).click();
  assert.match(await stopped.answer(), /The person stopped this job/, 'the agent hears who stopped it');
  await until('a strip without her line', async () => await line.count() === 0);
  world.go();
  await until('the address of her tab, not the empty field of the new one', async () => /\/shop/.test(await pane.getByRole('button', { name: 'Website address' }).textContent({ timeout: 2_000 }).catch(() => '')));
  await shot('32-agent-stopped');

  // ---- 3. run through ----
  const done = await (await giveJob()).answer();
  assert.ok(done.includes(ANSWER), `the agent has the answer: ${done.slice(0, 400)}`);
  await until('a strip without her line', async () => await line.count() === 0);
  await shot('33-agent-answered');
  assert.deepEqual(errors, [], 'the window made no errors');
});
