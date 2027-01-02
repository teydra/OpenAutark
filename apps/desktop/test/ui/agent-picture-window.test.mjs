// Electron window check of an agent's own picture in a call (22.12.2026): the agent fills it with call.show (the demo engine's
// [[tool:…]]), and what counts is what the others' windows really receive – the app's own and a web guest's on the meeting link:
//   * its look at first, without any window that captures; then a screen, a window that lies behind another, an area (never
//     more than it), an image, a video with its sound, which ends by itself;
//   * the title of a window stays inside the company; Stop, back to the look and leaving the call each end it;
//   * the same in a chat's call, also at phone width, small and dark;
//   * the same on the owner's phone (a paired device's own session, 390 x 844 with touch) that calls the agent, Stop by a tap.
// Another program's coloured windows (lib/boards.mjs) are what it shows. The screen captured is the display the test runs on:
// run it on a virtual one (xvfb-run -a), never on a person's.
// The guest and the phone need a browser of their own: WORKFORCE_GUEST_BROWSER=<chromium or its headless shell>, else an installed Chrome or
// Edge; with neither the test runs without them and says so.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { channel, openGuest, watchPeers } from '../e2e/lib/guest-rig.mjs';
import { localRelays } from '../e2e/lib/local-relays.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { COLOURS, openBoards } from './lib/boards.mjs';
import { listen } from './lib/meeting-stand-in.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const ORANGE = [240, 128, 16];
const PURPLE = [128, 32, 192];
const TONE = 880;
const MIDDLE = [[0.5, 0.5]];
const CORNERS = [[0.04, 0.05], [0.96, 0.05], [0.04, 0.95], [0.96, 0.95], [0.5, 0.5]];

/** 16 kHz mono 16-bit PCM silence. */
function silence(seconds) {
  const data = Buffer.alloc(32_000 * seconds);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24); header.writeUInt32LE(32_000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function fakeSpeechServer() {
  const server = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/v1/models') return reply(200, { object: 'list', data: [{ id: 'whisper-1', object: 'model' }] });
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') { req.resume(); req.on('end', () => reply(200, { text: '' })); return undefined; }
    return reply(404, { error: { message: 'not here' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function until(what, read, good, ms = 30_000) {
  for (const end = Date.now() + ms; ; await new Promise((done) => { setTimeout(done, 300); })) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(`${what}: ${JSON.stringify(value)}`);
  }
}

/** What a window plays of the agent's picture: its size and the colours at these points of it (parts of its width and height). */
const seen = (window, selector, points) => window.evaluate(([css, at]) => {
  const video = document.querySelector(css);
  if (!video?.videoWidth) return null;
  const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
  const pen = canvas.getContext('2d');
  pen.drawImage(video, 0, 0);
  return { width: canvas.width, height: canvas.height, colours: at.map(([x, y]) => [...pen.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data].slice(0, 3)) };
}, [selector, points]);
const near = (one, other) => one.every((value, at) => Math.abs(value - other[at]) < 50);

/** What a window's connections bring in, all of them together: how loud the video's tone is (dB). */
const toneIn = (window) => window.evaluate(async ([code, tones]) => {
  const ctx = new AudioContext();
  const spectrum = ctx.createAnalyser();
  spectrum.fftSize = 4096;
  for (const peer of globalThis.testPeers.filter((one) => one.connectionState === 'connected')) for (const { track } of peer.getReceivers()) if (track.kind === 'audio') ctx.createMediaStreamSource(new MediaStream([track])).connect(spectrum);
  const levels = await new Function(`return (${code})`)()(spectrum, tones, 2_000);
  await ctx.close();
  return levels[0];
}, [listen.toString(), [TONE]]);

/** Three seconds of one colour with a tone, recorded in the window. */
const record = (window) => window.evaluate(async ([colour, tone]) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
  const pen = canvas.getContext('2d');
  const ctx = new AudioContext();
  const voice = Object.assign(ctx.createOscillator(), { type: 'sine' });
  voice.frequency.value = tone;
  const out = ctx.createMediaStreamDestination();
  voice.connect(out);
  voice.start();
  const recorder = new MediaRecorder(new MediaStream([...canvas.captureStream(20).getTracks(), ...out.stream.getTracks()]), { mimeType: 'video/webm;codecs=vp8,opus' });
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start(250);
  for (const began = performance.now(); performance.now() - began < 3_000; await new Promise((next) => { setTimeout(next, 50); })) {
    pen.fillStyle = `rgb(${colour.join(',')})`;
    pen.fillRect(0, 0, 640, 360);
    pen.fillStyle = '#fff';
    pen.fillRect(((performance.now() - began) / 3_000) * 600, 20, 40, 20); // something moves
  }
  recorder.stop();
  await done;
  await ctx.close();
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  let text = '';
  for (let at = 0; at < bytes.length; at += 8_192) text += String.fromCharCode(...bytes.subarray(at, at + 8_192));
  return btoa(text);
}, [PURPLE, TONE]);

/** How large and how often a picture arrives at a window over five seconds. */
const rate = (window, selector) => window.evaluate(async (css) => {
  const video = document.querySelector(css);
  let frames = 0;
  let looking = true;
  const mark = () => { frames += 1; if (looking) video.requestVideoFrameCallback(mark); };
  video.requestVideoFrameCallback(mark);
  await new Promise((done) => { setTimeout(done, 5_000); });
  looking = false;
  return { fps: frames / 5, width: video.videoWidth, height: video.videoHeight };
}, selector);

test('an agent fills its picture in a meeting and in a call: everyone receives what it shows, a web guest too', { timeout: 420_000 }, async (t) => {
  const speech = await fakeSpeechServer();
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-picture-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const quiet = path.join(profile, 'silence.wav');
  await writeFile(quiet, silence(30));
  const relays = await localRelays();
  t.after(() => relays.close());
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${quiet}`], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_FIND: relays.side().at('') }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const main = BrowserWindow.getAllWindows().find((one) => one.isVisible()); main.setMinimumSize(320, 480); main.setBounds({ x: 0, y: 0, width: w, height: h }); }, [width, height]);
  await page.addInitScript(watchPeers);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { name: 'Stan Test' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local whisper', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const meeting = await rpc.call('chats.create', { title: 'Design sync', agentIds: [manager.id], room: true });
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await size(1180, 760);

  // what it shows: another program's windows, an image, a video
  const boards = await openBoards(t, electronPath, path.join(profile, 'boards'));
  const image = path.join(profile, 'poster.png');
  await writeFile(image, Buffer.from(await app.evaluate(({ nativeImage }, [red, green, blue]) => nativeImage.createFromBitmap(Buffer.concat(Array.from({ length: 640 * 400 }, () => Buffer.from([blue, green, red, 255]))), { width: 640, height: 400 }).toPNG().toString('base64'), ORANGE), 'base64'));
  const clip = path.join(profile, 'clip.webm');
  await writeFile(clip, Buffer.from(await record(page), 'base64'));

  /** The windows that capture or play for an agent now. */
  const senders = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((one) => one.webContents.getURL().startsWith('wf-file://call-picture')).length);
  const lines = async (chat) => (await rpc.call('messages.list', { conversationId: chat.id })).map((message) => message.body ?? '');
  /** The agent runs call.show in a chat; its answer. */
  const show = async (chat, args) => {
    const before = new Set((await rpc.call('messages.list', { conversationId: chat.id })).map((message) => message.id));
    await rpc.call('messages.send', { conversationId: chat.id, body: `[[tool:call.show ${JSON.stringify(args)}]]` });
    const answers = await until(`call.show ${JSON.stringify(args)} answers`, async () => (await rpc.call('messages.list', { conversationId: chat.id })).filter((message) => !before.has(message.id) && message.state === 'final' && message.body?.includes('call.show → ')).map((message) => message.body), (all) => all.length > 0, 60_000);
    t.diagnostic(answers[0].slice(0, 300));
    return answers[0];
  };

  /** Every source in turn, as each of `eyes` (name, window, where the picture is) receives it. */
  const everySource = async (chat, prefix, eyes) => {
    const all = async (source, points, good) => {
      for (const [who, window, selector] of eyes) {
        const got = await until(`${prefix}: ${who} sees ${source}`, () => seen(window, selector, points), (value) => value !== null && good(value));
        t.diagnostic(`${prefix}: ${who} receives ${source} at ${got.width}×${got.height}, ${JSON.stringify(got.colours)}`);
        await window.screenshot({ path: path.join(shots, `${prefix}-${who}-${source}.png`) });
      }
    };
    const only = (colour) => ({ colours }) => colours.every((one) => near(one, colour));
    const middleOf = (board) => [(board.x + board.width / 2) / boards.screen.width, (board.y + board.height / 2) / boards.screen.height];

    assert.match(await show(chat, { screen: 0 }), /"ok":true/);
    await all('screen', [middleOf(boards.blue), middleOf(boards.red)], ({ colours: [one, other] }) => near(one, COLOURS.blue) && near(other, COLOURS.red));
    assert.equal(await senders(), 1);

    if (boards.named) {
      assert.match(await show(chat, { window: 'board' }), /Several open windows/, 'words that fit two windows show neither');
      assert.match(await show(chat, { window: 'Green board' }), /Green board.{1,3}" \(300×200\)/, 'its own size, not the screen\'s');
      await all('window', CORNERS, (value) => only(COLOURS.green)(value) && value.width === 300); // it lies wholly behind the red one
      await boards.paintCovered('yellow');
      const [, window, selector] = eyes[0];
      const changed = await until('repainted', () => seen(window, selector, MIDDLE), (value) => near(value.colours[0], COLOURS.yellow), 8_000).then(() => 'arrives', () => 'does not arrive');
      t.diagnostic(`${prefix}: what changes in a covered window ${changed}`);
      await boards.paintCovered('green');
    } else t.diagnostic('no window can be named here (xprop is missing): that part did not run');

    assert.match(await show(chat, { area: boards.blue }), /"ok":true/);
    await all('area', CORNERS, (value) => only(COLOURS.blue)(value) && Math.abs(value.width / value.height - boards.blue.width / boards.blue.height) < 0.05);

    // One sender refuses the switch once. The agent has already stopped its old capture;
    // a connected peer can keep displaying that last frame until the replacement goes through.
    const picturePage = (fn) => app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows()
      .find((one) => one.webContents.getURL().startsWith('wf-file://call-picture')).webContents.executeJavaScript(code), '(' + fn.toString() + ')()');
    if (prefix === 'meeting') await picturePage(() => {
      const sender = RTCRtpSender.prototype;
      const swap = sender.replaceTrack;
      sender.replaceTrack = function (next) {
        if (next?.kind !== 'video') return swap.call(this, next);
        sender.replaceTrack = swap;
        window.refusedSwap = this.track?.readyState;
        return Promise.reject(new DOMException('One refused picture change', 'OperationError'));
      };
    });
    assert.match(await show(chat, { file: image }), /"ok":true/);
    if (prefix === 'meeting') {
      const refused = await picturePage(() => window.refusedSwap);
      t.diagnostic('refused one swap, old track: ' + refused);
      assert.ok(refused, 'the first video replacement was refused');
    }
    try { await all('image', CORNERS, only(ORANGE)); }
    catch (error) {
      for (const [who, win, selector] of eyes) t.diagnostic(who + ' after the switch: ' + JSON.stringify(await seen(win, selector, CORNERS)));
      throw error;
    }

    assert.match(await show(chat, { file: clip, loop: true }), /"ok":true/);
    await all('video', MIDDLE, only(PURPLE));
    for (const [who, window] of eyes) t.diagnostic(`${prefix}: ${who} hears the video's tone at ${await until(`${prefix}: ${who} hears the video`, () => toneIn(window), (level) => level > -60)} dB`);
    assert.equal(await senders(), 1, 'one source at a time, one window');
  };
  /** Beside a picture the call still says whole that its voice is a machine's, and can be hung up without scrolling. */
  const inReach = async (window, where) => {
    const notice = await window.locator('.in-call > .call-ai-voice').evaluate((line) => { const box = line.getBoundingClientRect(); return { height: box.height, line: parseFloat(getComputedStyle(line).lineHeight), hit: line.contains(document.elementFromPoint(box.x + 8, box.y + box.height / 2)) }; });
    assert.ok(notice.hit && notice.height >= notice.line - 1, `${where}: the AI-voice line shows whole (${JSON.stringify(notice)})`);
    const at = await window.locator('.in-call .call-control.hang-up').evaluate((button) => { const box = button.getBoundingClientRect(); return { box: box.toJSON(), hit: button.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 4)) }; });
    assert.ok(at.hit, `${where}: End is in reach (${JSON.stringify(at.box)})`);
  };
  /** Nobody gets a picture any more and nothing captures. */
  const over = async (when, eyes) => {
    for (const [who, window, selector] of eyes) await until(`${when}: ${who} sees the look again`, () => window.locator(selector).count(), (count) => count === 0);
    await until(`${when}: no window sends`, senders, (count) => count === 0);
  };

  // ---- a meeting, with a web guest
  await page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, meeting.id);
  await page.locator('.meeting-join').click({ timeout: 20_000 });
  // a meeting starts with no agent in it: the person adds the manager
  await page.locator('.meeting-controls').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Add to the meeting', exact: true }).click();
  const adding = page.locator('.call-sheet');
  const row = adding.locator('.call-member[data-kind="agent"]').filter({ hasText: manager.name });
  await row.click({ timeout: 10_000 });
  await row.getByText('In the call', { exact: true }).waitFor({ timeout: 10_000 });
  await adding.getByRole('button', { name: 'Close' }).click();
  await adding.waitFor({ state: 'detached', timeout: 5_000 });
  const eyes = [['app', page, '.meeting-screen video']];
  const executablePath = process.env.WORKFORCE_GUEST_BROWSER;
  let guest;
  let browser;
  if (executablePath || channel) {
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--disable-gpu', '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${quiet}`] });
    t.after(() => browser.close());
    await page.locator('.meeting-controls').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Invite guests' }).click();
    const field = page.getByLabel('Guest link', { exact: true });
    const address = await until('the guest link', () => field.inputValue(), (value) => value.startsWith('https://'));
    await page.getByRole('button', { name: 'Close', exact: true }).first().click();
    guest = await openGuest(browser, relays.side(), address, { viewport: { width: 1180, height: 800 } });
    await guest.getByLabel('Your name').fill('Jo');
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await page.getByRole('group', { name: 'Jo (guest) wants to join' }).getByRole('button', { name: 'Let in' }).click();
    await guest.locator('[data-tile^="agent:"]').waitFor({ timeout: 20_000 });
    eyes.push(['guest', guest, '.meeting-screen video']);
  } else t.diagnostic('no browser for a web guest here: that part did not run');

  await over('at first', eyes);
  for (const [who, window] of eyes) await window.screenshot({ path: path.join(shots, `meeting-${who}-look.png`) });
  await everySource(meeting, 'meeting', eyes);
  // MEETING_PROOF=1: the numbers, with the source standing still and with something moving in it
  if (/1|c/.test(process.env.MEETING_PROOF ?? '') && boards.named) {
    for (const [source, args, board] of [['screen', { screen: 0 }, 'Blue board'], ['window', { window: 'Green board' }, 'Green board'], ['area', { area: boards.blue }, 'Blue board']]) {
      await show(meeting, args);
      await until(`${source} is there`, () => seen(page, eyes[0][2], MIDDLE), (value) => value !== null);
      for (const moving of [false, true]) {
        if (moving) await boards.move(board, true);
        await page.waitForTimeout(3_000);
        const got = await Promise.all(eyes.map(([, window, selector]) => rate(window, selector)));
        got.forEach((one, at) => console.log(`PROOF c ${JSON.stringify({ source, moving, at: eyes[at][0], screen: boards.screen, ...one })}`));
        for (const one of got) {
          const sizeOK = source === 'screen' ? one.width >= 320 && one.height >= 180 : one.width === 300 && one.height === 200;
          assert.ok(sizeOK, `${source}: a picture of ${one.width} x ${one.height}`);
          if (moving) assert.ok(one.fps >= 2, `${source}: ${one.fps} frames a second while it moves`);
        }
      }
      await boards.move(board, false);
    }
  }
  const stop = page.getByRole('button', { name: `Stop what ${manager.name} shows` });
  if (guest) {
    assert.equal(await guest.getByRole('button', { name: /^Stop what/ }).count(), 0, 'a guest sees it, and does not end it');
    if (boards.named) {
      await show(meeting, { window: 'Green board' });
      await until('the guest sees the window', () => seen(guest, eyes[1][2], MIDDLE), (value) => value !== null && near(value.colours[0], COLOURS.green));
      assert.match(await page.locator('.meeting-screen').innerText(), /shows the window "Green board"/);
      const told = await guest.locator('body').innerText();
      assert.match(told, new RegExp(`${manager.name}'s picture`));
      assert.doesNotMatch(told, /Green board/, 'a window\'s title is not for guests');
    }
  }
  await stop.click();
  await over('Stop', eyes);
  await until('the chat says so', () => lines(meeting), (all) => all.some((line) => line.includes(`${manager.name} was stopped from showing`)));

  await show(meeting, { file: clip }); // once: it ends by itself
  await until('the video plays', () => seen(page, eyes[0][2], MIDDLE), (value) => value !== null && near(value.colours[0], PURPLE));
  await over('the video is over', eyes);
  await show(meeting, { file: image });
  await until('the image is there', () => seen(page, eyes[0][2], MIDDLE), (value) => value !== null);
  assert.match(await show(meeting, {}), /my look/);
  await over('back to its look', eyes);

  await show(meeting, { area: boards.blue });
  await until('the area is there', () => seen(page, eyes[0][2], MIDDLE), (value) => value !== null);
  await page.locator('.meeting-controls').getByRole('button', { name: 'Leave', exact: true }).click();
  await until('the meeting is over: nothing captures any more', senders, (count) => count === 0);

  // ---- a chat's own call
  const chat = await rpc.call('chats.create', { title: 'Launch plan', agentIds: [manager.id] });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  await page.locator('.chat-header [data-cell="call"] button[aria-label="Call"]').click({ timeout: 15_000 });
  await page.locator('.call-sheet .call-main').click({ timeout: 10_000 });
  await page.locator('.global-call-bar .in-call.panel').waitFor({ timeout: 20_000 });
  const callEyes = [['app', page, '.in-call-picture video']];
  await page.screenshot({ path: path.join(shots, 'call-app-look.png') });
  await everySource(chat, 'call', callEyes);
  await inReach(page, 'the panel');
  await show(chat, { area: boards.blue });
  await until('the area is there', () => seen(page, callEyes[0][2], MIDDLE), (value) => value !== null && near(value.colours[0], COLOURS.blue));
  for (const [name, width, height, theme] of [['phone-light', 420, 860, 'light'], ['phone-dark', 420, 860, 'dark'], ['small', 640, 480, 'light'], ['low', 1180, 640, 'light'], ['wide-dark', 1180, 760, 'dark']]) {
    await rpc.call('settings.update', { preferences: { theme } });
    await size(width, height);
    await page.waitForTimeout(1_000);
    if (!(await page.locator('.in-call').count())) await page.locator('.global-call-bar .call-pill').click();
    await until(`${name}: the picture plays`, () => seen(page, callEyes[0][2], MIDDLE), (value) => value !== null && near(value.colours[0], COLOURS.blue));
    const box = await page.locator('.in-call-picture').boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, `${name}: the picture lies inside the window (${JSON.stringify(box)})`);
    await inReach(page, name);
    await page.screenshot({ path: path.join(shots, `call-${name}.png`) });
  }
  await page.getByRole('button', { name: `Stop what ${manager.name} shows` }).click();
  await over('Stop in the call', callEyes);
  await show(chat, { file: image });
  await until('the image is there', () => seen(page, callEyes[0][2], MIDDLE), (value) => value !== null);
  await page.locator('.in-call').getByRole('button', { name: 'Hang up', exact: true }).click();
  await until('hang-up ended it', senders, (count) => count === 0);

  // ---- the owner's phone calls the agent: a session as a pairing leaves it (a token row and the device's row, pwa/service.ts authenticate)
  if (browser) {
    await size(1180, 760);
    await rpc.call('settings.update', { preferences: { theme: 'light' } });
    await rpc.call('pwa.enable', { enabled: true, bind: 'localhost' });
    const token = randomBytes(32).toString('base64url');
    const hash = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
    const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5_000 });
    db.prepare('INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('tok_picturephone01', 'dev_ownerphone0001', 'device', hash(token), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), 'Test phone', Date.now());
    db.prepare(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at, allow)
      VALUES (?, ?, 'phone', 'client', ?, NULL, '[]', '{}', 'offline', 0, ?, NULL, NULL, '{}')`).run('dev_ownerphone0001', 'Test phone', hash('dev_ownerphone0001'), Date.now());
    db.close();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, permissions: ['microphone'] });
    const phone = await context.newPage();
    phone.on('pageerror', (error) => errors.push(`phone: ${error.message}`));
    await phone.addInitScript(watchPeers);
    await phone.goto(`http://localhost:${info.port}/#token=${encodeURIComponent(token)}`); // loopback: a secure transport, as over adb reverse
    await phone.waitForSelector('.mobile-shell', { timeout: 60_000 });
    const talk = await rpc.call('chats.create', { title: 'On the way', agentIds: [manager.id] });
    await phone.evaluate((id) => { location.hash = `#/chat/${id}`; }, talk.id);
    await phone.getByRole('button', { name: 'Call', exact: true }).first().tap({ timeout: 20_000 });
    await phone.locator('.call-sheet .call-main').tap({ timeout: 10_000 });
    const phoneEyes = [['phone', phone, '.in-call-picture video']];
    try {
      await until('the call is open on the phone', () => phone.locator('.in-call').count(), (count) => count > 0);
      await phone.screenshot({ path: path.join(shots, 'phone-look.png') });
      await everySource(talk, 'own', phoneEyes);
      await inReach(phone, 'the phone');
      await phone.getByRole('button', { name: 'Show it large' }).tap();
      const large = await phone.locator('.in-call-picture').boundingBox();
      assert.deepEqual([large.x, large.y, large.width, large.height], [0, 0, 390, 844], 'a tap fills the phone with it');
      assert.match(await phone.locator('.in-call-picture figcaption').innerText(), /AI voice \(machine-generated\)/, 'large it lies over the AI-voice line and says it itself');
      const [stopAt, endAt] = [await phone.getByRole('button', { name: `Stop what ${manager.name} shows` }).boundingBox(), await phone.locator('.in-call .call-control.hang-up').boundingBox()];
      assert.ok(stopAt.y + stopAt.height < endAt.y, `large, Stop lies clear of End, so a second quick tap hangs nothing up (${JSON.stringify([stopAt, endAt])})`);
      await phone.setViewportSize({ width: 844, height: 390 });
      await phone.waitForTimeout(600);
      await phone.screenshot({ path: path.join(shots, 'own-phone-large.png') });
      await phone.setViewportSize({ width: 390, height: 844 });
      await phone.getByRole('button', { name: 'Show it small' }).tap();
      await phone.getByRole('button', { name: `Stop what ${manager.name} shows` }).tap();
      await over('Stop on the phone', phoneEyes);
      await show(talk, boards.named ? { window: 'Green board' } : { screen: 0 }); // the first thing its new leg shows, and nothing moves in it
      await until('the window is there', () => seen(phone, phoneEyes[0][2], MIDDLE), (value) => value !== null && (!boards.named || near(value.colours[0], COLOURS.green)));
      assert.ok(!(await lines(talk)).some((line) => line === `${manager.name} joined the call` || line === `${manager.name} left the call`), 'a picture is nobody who joins or leaves');
      await phone.locator('.in-call').getByRole('button', { name: 'Hang up', exact: true }).tap();
      await until('hang-up on the phone ended it', senders, (count) => count === 0);
    } catch (error) {
      await phone.screenshot({ path: path.join(shots, 'phone-failed.png') }).catch(() => undefined);
      throw error;
    }
  }
  assert.deepEqual(errors, [], 'no renderer errors');
});
