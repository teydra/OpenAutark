// Which agent works on the phone with Moonwalk, as the person sees it on the PC, in the real app: the demo engine plays the agent,
// lib/moon-world.mjs the model, and this file the phone – a paired one with its own key, linked over the real socket.
//   * an agent's job on the phone: under the agent's line in its chat stand the phone by its name, the step and the seconds, and
//     the chat header says the same step; no tab in the browser shows it;
//   * Stop ends that job before anything is tapped, the agent hears that the person stopped it, and the phone's bubble hears the end;
//   * a job that runs through brings its answer back to the agent, and the line is gone;
//   * no line of it, on the PC or on the phone, says what stands on the phone's screen.
// Owns: these checks and their pictures. Never: a real phone, model or account, or what the bubble looks like (the Android app's).
// Run: npm run build && node --test test/ui/moonwalk-phone-window.test.mjs   SCREENSHOTS=<dir> keeps the pictures.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { WebSocket } from 'ws';
import { connectSecure, wrapWs } from '../../src/runtime/devices/channel.ts';
import { DeviceIdentity } from '../../src/runtime/devices/identity.ts';
import { b64url } from '../../src/runtime/devices/keys.ts';
import { systemClock } from '../../src/runtime/system/clock.ts';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { fakeHost, memoryDb } from '../unit/devices/fakes.ts';
import { PretendPhone } from '../unit/phone/pretend-phone.ts';
import { PhoneEnd } from '../unit/phones/rig.ts';
import { PHONE_ANSWER, PHONE_JOB, PHONE_QUOTE, moonWorld, useWorld } from './lib/moon-world.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const PERSON_TOKEN = randomBytes(24).toString('hex'); // the person adds the model's key: agents work on no other one while paid use is off
const PHONE_ID = 'dev_moonphone000001';
const PHONE = 'Pixel 9 Pro Fold'; // a long name, as phones have them
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const INBOX = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
  { in: 1, cls: 'TextView', text: 'Anna Berger', bounds: [0, 100, 500, 200] },
  { in: 1, cls: 'TextView', text: 'Lunch?', bounds: [0, 200, 500, 300] },
  { in: 0, cls: 'Button', text: 'New mail', clickable: true, bounds: [600, 1800, 1000, 1900] },
];
const MAIL = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'TextView', text: 'Lunch?', bounds: [0, 100, 1000, 200] },
  { in: 0, cls: 'TextView', text: PHONE_QUOTE, bounds: [0, 200, 1000, 400] },
];
/** What stands on the phone's screen and in the job: none of it belongs in a line about the work. */
const PRIVATE = /Anna|Berger|Lunch|harbour|noon/i;

/** A phone with its mail open, as the Autark app on it answers the PC's steps. `said`: the lines its bubble was given. */
function pretendPhone() {
  const screen = new PretendPhone(INBOX);
  screen.onAct = (act, node) => { if (act === 'tap' && node?.cls === 'LinearLayout') screen.show(MAIL, { title: 'Mail', window: 8 }); };
  const said = [];
  const unknown = [];
  const answers = {
    state: () => ({ interactive: true, locked: false, biometric: false, pkg: screen.now.pkg, title: 'Mail', target: { pkg: 'com.mail', title: 'Mail' } }),
    moon: (args) => { if (args.act === 'open') screen.show(INBOX, { title: 'Inbox', window: 7 }); return screen.step(args); },
    say: ({ text }) => { said.push(text); return {}; },
    done: () => ({}),
    alive: () => ({}),
  };
  return {
    screen, said, unknown,
    use: ({ op, args }) => {
      if (answers[op]) return answers[op](args ?? {});
      unknown.push(op);
      throw Object.assign(new Error(`This phone does not know ${op}.`), { code: 'bad_request' });
    },
  };
}

test('the person sees which agent works on the phone with Moonwalk, at what step, and can stop it', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-moon-phone-'));
  const home = path.join(profile, 'home');
  const shots = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(home, { recursive: true });
  await mkdir(shots, { recursive: true });
  const world = await moonWorld();
  const app = await electron.launch({
    executablePath: electronPath, cwd: root, timeout: 60_000, args: [root, '--mute-audio'],
    env: testNetworkEnv(profile, { HOME: home, USERPROFILE: home, WORKFORCE_FAKE_ENGINE: '1', WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc, socket;
  const win = await app.firstWindow();
  t.after(async () => {
    await win.screenshot({ path: path.join(shots, 'phone-last.png'), timeout: 5000 }).catch(() => undefined);
    socket?.close();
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

  // ---- 0. the phone: its row as a pairing leaves it, then its own socket with its own key ----
  const handset = await DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name: PHONE });
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  db.prepare(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at, allow)
    VALUES (?, ?, 'phone', 'client', ?, ?, '[]', '{}', 'offline', 0, ?, NULL, NULL, '{}')`).run(PHONE_ID, PHONE, handset.fingerprint, b64url(handset.publicKey), Date.now());
  db.close();
  await rpc.call('settings.update', { devices: { peerPort: 0 } }); // a pairing opens the door for phones; a row put into the file does not, this does
  const door = await until('the door for phones', async () => {
    const { peer } = await rpc.call('system.info');
    return peer?.status === 'open' && peer.addresses?.[0];
  });
  const desk = await (await fetch(new URL('/.well-known/workforce', door))).json();
  socket = new WebSocket(new URL('/peer/phone', door.replace(/^http/, 'ws')));
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const phone = pretendPhone();
  const end = new PhoneEnd(await connectSecure(wrapWs(socket), handset, desk.fingerprint), { 'phoneUse.request': phone.use });
  await end.call('phoneUse.attach', { model: 'SM-TEST', screen: { width: 1000, height: 2000 }, ready: true });

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const lena = await rpc.call('agents.create', { name: 'Lena', role: 'Assistant', managerId: manager.id });
  const chat = await rpc.call('chats.create', { title: 'Lunch this week', agentIds: [manager.id, lena.id] });
  await win.reload();
  await win.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => {
    const [shell] = BrowserWindow.getAllWindows();
    shell.setMinimumSize(320, 480);
    shell.setSize(w, h);
  }, [width, height]);
  await size(1360, 860);

  /** Lena gets the job; the promise holds her finished answer. */
  const giveJob = async () => {
    const body = `@Lena [[tool:phone.moonwalk ${JSON.stringify({ job: PHONE_JOB, app: 'Mail' })}]]`;
    const sent = await rpc.call('messages.send', { conversationId: chat.id, body, mentions: [lena.id] });
    return { answer: () => until("Lena's answer", async () => (await rpc.call('messages.list', { conversationId: chat.id, limit: 30 }))
      .find((message) => message.authorId === lena.id && message.seq > sent.seq && message.body && message.state === 'final')?.body, 60_000) };
  };

  await win.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await win.locator('textarea.composer-input').waitFor();
  const row = win.locator('.work-moon');
  const steps = new Set();
  const step = async () => {
    const words = (await row.locator('.work-say').textContent({ timeout: 1_000 }).catch(() => '')) ?? '';
    if (words) steps.add(words);
    return words;
  };

  // ---- 1. at work: who, where, what, how long ----
  world.hold();
  const stopped = await giveJob();
  await row.waitFor({ timeout: 45_000 });
  await until('the phone by its name', async () => (await row.locator('.sr-only').textContent()) === `Moonwalk on ${PHONE}: `);
  assert.equal(await row.count(), 1, 'one line for the one job');
  await until('the step while the model is asked', async () => (await step()) === 'Choosing the next step');
  await until('seconds that count', async () => /^[1-9]\d* s$/.test(await row.locator('.work-time').textContent()));
  const line = win.locator('.work-view .work-tap').first();
  await until('the step in the title of her line above the composer', async () => (await line.getAttribute('title').catch(() => ''))?.toLowerCase().includes('choosing the next step'));
  const [job, ...more] = (await rpc.call('moonwalk.state')).jobs;
  assert.equal(more.length, 0, 'one job in the list');
  assert.deepEqual([job.agent, job.phone, job.tab], ['Lena', PHONE, undefined], 'a job on a phone, in no tab');
  assert.ok(phone.said.includes('Lena: choosing the next step'), `the bubble on the phone says it too: ${JSON.stringify(phone.said)}`);
  await shot('40-phone-running');

  // as wide as a phone: the line and its Stop stay on the screen
  await size(390, 844);
  await win.locator('.mobile-shell').waitFor();
  await row.waitFor();
  await until('the line and its Stop inside a phone-wide window', async () => {
    const box = await row.getByRole('button', { name: `Stop Moonwalk on ${PHONE}` }).boundingBox();
    const page = await win.evaluate(() => ({ width: innerWidth, height: innerHeight, over: document.documentElement.scrollWidth - innerWidth }));
    return box && page.over <= 1 && box.x >= 0 && box.x + box.width <= page.width && box.y + box.height <= page.height;
  });
  await shot('40b-phone-running-narrow');
  await size(1360, 860);
  await win.locator('.mobile-shell').waitFor({ state: 'detached' });

  // ---- 2. stopped by the person ----
  await row.getByRole('button', { name: `Stop Moonwalk on ${PHONE}` }).click();
  assert.match(await stopped.answer(), /The person stopped this job/, 'the agent hears who stopped it');
  await until('a chat without the line', async () => await row.count() === 0);
  world.go();
  await until('the bubble without a step', async () => phone.said.at(-1) === 'Lena is using this phone');
  await sleep(1_500); // the model's answer to the stopped job is on its way now: it may touch nothing
  assert.deepEqual(phone.screen.did, [], 'nothing was tapped on the phone');
  assert.deepEqual((await rpc.call('moonwalk.state')).jobs, [], 'no job is left');
  await shot('41-phone-stopped');

  // ---- 3. run through ----
  const going = await giveJob();
  let answered = false;
  const done = going.answer().finally(() => { answered = true; });
  while (!answered) { await step(); await sleep(60); }
  assert.ok((await done).includes(PHONE_ANSWER), `the agent has the answer: ${(await done).slice(0, 400)}`);
  assert.deepEqual(phone.screen.did, ['tap LinearLayout'], 'one tap: the mail');
  await until('a chat without the line', async () => await row.count() === 0);
  await shot('42-phone-answered');

  for (const words of [...steps, ...phone.said]) assert.doesNotMatch(words, PRIVATE, 'a line about the work says nothing from the screen or the job');
  assert.deepEqual(phone.unknown, [], 'the phone was asked nothing it does not know');
  assert.deepEqual(errors, [], 'the window made no errors');
});
