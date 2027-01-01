// C38 (19.12.2026): the Electron window check of a recorded meeting, with the app's real runtime, a web guest and a phone-sized page:
//   * Record opens the sheet, the sheet starts it; the one who records, a page that has not joined, a guest and a guest who comes later read it;
//   * Stop takes the sign away everywhere and leaves one message: the sound (both voices in it), who said what, the summary.
// A person at the PC says one tone, the guest another; the speech server here names the tone it hears, so each line of the transcript shows whose sound it was.
// Silent: the microphones are files and the app runs with --mute-audio.
// The guests need a browser of their own: WORKFORCE_GUEST_BROWSER=<chromium or its headless shell>, else an installed Chrome or Edge;
// with neither the test runs without them and says so.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium } from 'playwright-core';
import { channel, openGuest, watchPeers } from '../e2e/lib/guest-rig.mjs';
import { localRelays } from '../e2e/lib/local-relays.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const INSIDE = 1310; // Hz; neither is an overtone of the other
const GUEST = 2130;
/**
 * FX1: a test profile hands main the person token (main/runtime-link.ts personTokenOf). The phone page needs it: with the
 * launch token it is an owner session that is not the person, so calls.live answers it 'forbidden' (rpc/handlers/calls.ts
 * callDevice) and the page would see the running meeting only if a later 'calls.live' push happened to come – a race.
 */
const PERSON_TOKEN = randomBytes(24).toString('hex');
const WORDS = { [INSIDE]: 'The offer goes out on Friday', [GUEST]: 'Then I send the numbers tomorrow' };

/** 48 kHz mono 16-bit: a quiet tone for two seconds, then three of silence, so it reads as turns of speech. */
function beeps(hertz, seconds) {
  const rate = 48_000;
  const data = Buffer.alloc(rate * 2 * seconds);
  for (let at = 0; at < rate * seconds; at++) if (at % (rate * 5) < rate * 2 && at % rate < rate * 0.8) data.writeInt16LE(Math.round(6_000 * Math.sin(2 * Math.PI * hertz * at / rate)), at * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** How much of `hertz` is in the samples (Goertzel), over all of them. Runs here and in the page. */
function loud(samples, rate, hertz) {
  const turn = 2 * Math.cos(2 * Math.PI * hertz / rate);
  let total = 0;
  for (let from = 0; from + 1024 <= samples.length; from += 1024) {
    let a = 0;
    let b = 0;
    for (let at = from; at < from + 1024; at++) [a, b] = [samples[at] + turn * a - b, a];
    total += a * a + b * b - turn * a * b;
  }
  return total;
}

/** A hearing model that knows two sounds: it answers with the words of the tone that is louder in the WAV it gets. */
async function speechServer(heard) {
  const server = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/v1/models') return reply(200, { object: 'list', data: [{ id: 'whisper-1', object: 'model' }] });
    if (req.method !== 'POST' || req.url !== '/v1/audio/transcriptions') return reply(404, { error: { message: 'not here' } });
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const wav = body.indexOf('RIFF');
      const data = wav < 0 ? -1 : body.indexOf('data', wav);
      if (data < 0) { heard.push('no WAV'); return reply(200, { text: '' }); }
      const samples = Array.from({ length: Math.floor((body.length - data - 8) / 2) }, (_, at) => body.readInt16LE(data + 8 + at * 2));
      const [inside, guest] = [INSIDE, GUEST].map((tone) => loud(samples, body.readUInt32LE(wav + 24), tone));
      heard.push({ seconds: Math.round(samples.length / body.readUInt32LE(wav + 24) * 10) / 10, inside: Math.round(Math.log10(inside + 1) * 10), guest: Math.round(Math.log10(guest + 1) * 10) });
      return reply(200, { text: WORDS[inside > guest ? INSIDE : GUEST] });
    });
    return undefined;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function until(what, read, good, ms = 40_000) {
  for (const end = Date.now() + ms; ; await new Promise((done) => { setTimeout(done, 300); })) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(`${what}: ${JSON.stringify(value)}`);
  }
}

test('a recorded meeting: everyone reads it, and the sound, who said what and the summary come into its chat', { timeout: 400_000 }, async (t) => {
  const heard = [];
  const speech = await speechServer(heard);
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-record-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const microphone = path.join(profile, 'inside.wav');
  await writeFile(microphone, beeps(INSIDE, 20));
  const relays = await localRelays();
  t.after(() => relays.close());
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--mute-audio', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${microphone}`], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_FIND: relays.side().at('') }),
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
  await page.addInitScript(watchPeers);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { name: 'Stan Test' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local whisper', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Design sync', agentIds: [manager.id], room: true });
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  await page.locator('.meeting-join').click({ timeout: 20_000 });
  const controls = page.locator('.meeting-controls');
  const record = controls.getByRole('button', { name: 'Record this meeting' });
  const more = controls.getByRole('button', { name: 'More', exact: true });
  await more.waitFor({ timeout: 20_000 });
  const sign = page.locator('.meeting-notice.recording');
  assert.equal(await sign.count(), 0, 'nothing records by itself');

  const executablePath = process.env.WORKFORCE_GUEST_BROWSER;
  const withGuests = !!(executablePath || channel);
  let browser;
  let address;
  const guests = { asked: [], errors: [] };
  const letIn = async (name, options) => {
    const guest = await openGuest(browser, relays.side(), address, options, guests);
    await guest.getByLabel('Your name').fill(name);
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await page.getByRole('group', { name: `${name} (guest) wants to join` }).getByRole('button', { name: 'Let in' }).click();
    return guest;
  };
  let jo;
  if (withGuests) {
    const voice = path.join(profile, 'guest.wav');
    await writeFile(voice, beeps(GUEST, 20));
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--disable-gpu', '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${voice}`] });
    t.after(() => browser.close());
    await page.locator('.meeting-controls').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Invite guests' }).click();
    address = await until('the guest link', () => page.getByLabel('Guest link', { exact: true }).inputValue(), (value) => value.startsWith('https://'));
    await page.getByRole('button', { name: 'Close', exact: true }).first().click();
    jo = await letIn('Jo', { viewport: { width: 1180, height: 800 } });
    await jo.locator('.meeting-top').waitFor();
    assert.equal(await jo.locator('.meeting-notice.recording').count(), 0);
  } else t.diagnostic('no browser for web guests here: that part did not run');

  // the app's own page at a phone's size, the person's session of its own (as a paired phone is) and not in the meeting
  await rpc.call('pwa.enable', { enabled: true, bind: 'localhost' });
  const opened = app.waitForEvent('window');
  await app.evaluate(({ BrowserWindow }, url) => { void new BrowserWindow({ width: 390, height: 844, useContentSize: true, webPreferences: { partition: 'member-phone' } }).loadURL(url); }, `http://localhost:${info.port}/#token=${PERSON_TOKEN}`);
  const member = await opened;
  member.on('pageerror', (error) => errors.push(`phone page: ${error.message}`));
  await member.waitForSelector('.mobile-shell', { timeout: 60_000 });
  // the page takes its login out of the address itself: a new address before that would take the login with it
  await member.waitForFunction(() => !location.hash.includes('token='));
  await member.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  await until('the member\'s page shows the meeting', () => member.evaluate(() => document.body.innerText), (text) => text.includes('until you join'), 90_000);

  await more.click();
  await record.click();
  const sheet = page.getByRole('dialog', { name: 'Record this meeting' });
  await sheet.getByLabel('What should the summary hold? (optional)').fill('Who does what by when');
  await page.screenshot({ path: path.join(shots, 'record-sheet.png') });
  await sheet.getByRole('button', { name: 'Start recording' }).click();
  await sign.waitFor({ timeout: 20_000 });
  assert.equal(await sign.innerText(), 'You are recording this meeting');
  await until('the sheet is closed', () => sheet.count(), (count) => count === 0);
  await more.click();
  assert.equal(await record.count(), 0, 'one recording at a time');
  await page.keyboard.press('Escape');
  const started = Date.now();
  const reads = (who, window) => until(`${who} reads it`, () => window.locator('.meeting-notice.recording').allInnerTexts(), (all) => all.length === 1 && all[0] === 'Stan Test is recording this meeting');
  await reads('a member who has not joined', member);
  assert.equal(await member.getByRole('button', { name: 'Record this meeting' }).count(), 0);
  await member.screenshot({ path: path.join(shots, 'record-member-phone.png') });
  if (withGuests) {
    await reads('the guest', jo);
    const late = await letIn('Mia', { viewport: { width: 390, height: 844 } });
    await reads('a guest who comes later', late);
    await late.screenshot({ path: path.join(shots, 'record-guest-phone.png') });
    await late.close();
    await jo.screenshot({ path: path.join(shots, 'record-guest.png') });
  }
  await page.screenshot({ path: path.join(shots, 'record-running.png') });
  await page.evaluate(() => { location.hash = '#/calls'; });
  await page.getByText('You are recording this meeting · Design sync').waitFor({ timeout: 10_000 });
  const [lines, bar] = await Promise.all(['.status-host', '.global-call-bar'].map((which) => page.locator(which).boundingBox()));
  assert.ok(bar.y >= lines.y + lines.height, `the call's small bar covers no line: ${JSON.stringify([lines, bar])}`);
  await page.screenshot({ path: path.join(shots, 'record-status-line.png') });
  await page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  await new Promise((done) => { setTimeout(done, Math.max(0, started + 16_000 - Date.now())); });
  await more.click();
  await controls.getByRole('button', { name: 'Stop recording' }).click();
  await until('the sign is gone', () => sign.count(), (count) => count === 0);
  for (const window of [member, ...(jo ? [jo] : [])]) await until('the sign is gone there too', () => window.locator('.meeting-notice.recording').count(), (count) => count === 0);
  await more.click();
  await record.waitFor({ timeout: 10_000 });
  await page.keyboard.press('Escape');

  const said = async () => (await rpc.call('messages.list', { conversationId: chat.id })).filter((message) => message.body?.startsWith('**Recording of this meeting**'));
  const [message] = await until('the recording with its summary', said, (all) => all.length === 1 && !all[0].body.includes('The summary follows'), 90_000);
  t.diagnostic(message.body);
  t.diagnostic(JSON.stringify(heard));
  const [sound, transcript] = message.attachments;
  const stored = async (file) => (await rpc.call('files.read', { id: file.fileId })).dataBase64;
  assert.equal(sound.mime, 'audio/webm');
  assert.ok(sound.durationMs >= 15_000 && sound.size < sound.durationMs * 8, `small: ${sound.size} bytes for ${sound.durationMs} ms`);
  assert.match(transcript.name, /^Design sync .* transcript\.md$/);
  // 14.1.39: each speaker also has a file of their own, at podcast quality beside the small mix
  const tracks = message.attachments.slice(2);
  assert.ok(tracks.length >= (withGuests ? 2 : 1) && tracks.every((file) => / - track \d+ .+ from \d\dm\d\ds\.webm$/.test(file.name)), JSON.stringify(tracks.map((file) => file.name)));
  assert.ok(tracks.some((file) => / Stan Test from /.test(file.name) && file.size > sound.size), JSON.stringify(tracks.map((file) => [file.name, file.size])));
  assert.match(message.body, /Spoke: .*Stan Test/);
  assert.match(message.body, /Who does what by when/, 'the wish reached the one who writes the summary (the test engine repeats what it is asked)');
  assert.match(message.body, withGuests ? /Spoke: .*Jo \(guest\)/ : /Spoke: /);

  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
  const player = page.locator('audio.attachment-audio').first(); // the mix; the speakers' own follow
  await player.waitFor({ timeout: 20_000 });
  await page.getByText('Recording of this meeting').first().scrollIntoViewIfNeeded();
  await until('the player knows its length', () => player.evaluate((audio) => audio.duration), (seconds) => Math.abs(seconds - sound.durationMs / 1000) < 1);
  assert.equal(await page.locator('.message p').filter({ hasText: /^Spoke: / }).count(), 1, 'a line of its own');
  await page.screenshot({ path: path.join(shots, 'record-message.png') });
  await player.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, 'record-message-files.png') });
  const inSound = await page.evaluate(async ([code, tones, base64]) => {
    const measure = new Function(`return (${code})`)();
    const decoded = await new AudioContext().decodeAudioData(Uint8Array.from(atob(base64), (one) => one.charCodeAt(0)).buffer);
    return tones.map((tone) => Math.round(10 * Math.log10(measure(decoded.getChannelData(0), decoded.sampleRate, tone) + 1e-9)));
  }, [loud.toString(), [INSIDE, GUEST, 3_310], await stored(sound)]);
  t.diagnostic(`in the sound: ${INSIDE} Hz ${inSound[0]} dB, ${GUEST} Hz ${inSound[1]} dB, nobody's tone ${inSound[2]} dB`);
  for (const [at, who] of [[0, 'the one who records'], ...(withGuests ? [[1, 'the guest']] : [])]) assert.ok(inSound[at] - inSound[2] > 20, `${who} is in the sound`);
  const text = Buffer.from(await stored(transcript), 'base64').toString('utf8');
  t.diagnostic(text);
  assert.match(text, new RegExp(`\\] Stan Test: ${WORDS[INSIDE]}`));
  assert.doesNotMatch(text, new RegExp(`Stan Test: ${WORDS[GUEST]}`), 'nobody is given another one\'s words');
  if (withGuests) {
    assert.match(text, new RegExp(`\\] Jo \\(guest\\): ${WORDS[GUEST]}`));
    assert.doesNotMatch(text, new RegExp(`Jo \\(guest\\): ${WORDS[INSIDE]}`));
  }
  assert.deepEqual(errors, [], 'no renderer errors');
  assert.deepEqual(guests.errors, [], 'no errors on the guests\' pages');
});
