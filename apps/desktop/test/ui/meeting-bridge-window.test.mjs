// Electron window check of a whole call's seat in an outside meeting (CEO 19.12.2026), against a stand-in page for Google Meet
// (lib/meeting-stand-in.mjs; no real service): a person in the Autark call says one tone, a person outside another.
//   * each hears the other and not themselves; the seat's picture and its name say who is in the Autark call;
//   * another link moves the seat, the call's end closes it; a service that turns it away or asks for a human is told in the chat.
// Silent: the microphone is a file and the app runs with --mute-audio.
// Run: npm run test:ui (needs a fresh build). SCREENSHOTS=<dir> keeps the shots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { heardOutside, listen, meetings, pictureOutside, standIn } from './lib/meeting-stand-in.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const INSIDE = 1310; // Hz; neither is an overtone of the other
const OUTSIDE = 500;

/** 48 kHz mono 16-bit: a quiet tone, on and off, so no noise filter takes it for a hum. */
function beeps(hertz, seconds) {
  const rate = 48_000;
  const data = Buffer.alloc(rate * 2 * seconds);
  for (let at = 0; at < rate * seconds; at++) if (at % rate < rate * 0.6) data.writeInt16LE(Math.round(6_000 * Math.sin(2 * Math.PI * hertz * at / rate)), at * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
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

async function until(what, read, good, ms = 40_000) {
  for (const end = Date.now() + ms; ; await new Promise((done) => { setTimeout(done, 300); })) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) assert.fail(`${what}: ${JSON.stringify(value)}`);
  }
}

test('a call with a Google Meet link: both sides hear each other, the names are shown, the seat follows the link and the call', { timeout: 400_000 }, async (t) => {
  const speech = await fakeSpeechServer();
  t.after(() => speech.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-bridge-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const microphone = path.join(profile, 'beeps.wav');
  await writeFile(microphone, beeps(INSIDE, 20));
  const app = await electron.launch({
    executablePath: electronPath, args: [root, '--mute-audio', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${microphone}`], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  await standIn(app, OUTSIDE);
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.addInitScript(() => {
    const Peer = window.RTCPeerConnection;
    window.testPeers = [];
    window.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); window.testPeers.push(this); } };
  });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { name: 'Stan Test' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local whisper', baseUrl: `http://127.0.0.1:${speech.port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Design sync', agentIds: [manager.id], room: true });
  const link = (code) => rpc.call('chats.update', { id: chat.id, settings: { outsideLink: code && `https://meet.google.com/${code}` } });
  const lines = async () => (await rpc.call('messages.list', { conversationId: chat.id })).map((message) => message.body ?? '');
  await link('abc-defg-hij');
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  await page.locator('.meeting-join').click({ timeout: 20_000 });

  const entered = (code) => until(`in ${code}`, () => meetings(app), (open) => open.length === 1 && open[0].path === `/${code}` && open[0].connected && open[0].seat.leg === 'connected' && open[0].film > 0);
  const seat = (await entered('abc-defg-hij'))[0];
  assert.equal(seat.name, 'Stan Test, Manager (AI) (Autark)', 'the name it knocked with: who is in the call, agents too');
  assert.deepEqual([seat.muted, seat.visible, seat.presses], [true, false, 1]);
  await until('told', lines, (all) => all.includes('Google Meet joined the call'));

  /** What this window's connections bring in, all of them together. */
  const heardInside = () => page.evaluate(async ([code, tones]) => {
    const ctx = new AudioContext();
    const spectrum = ctx.createAnalyser();
    spectrum.fftSize = 4096;
    let count = 0;
    for (const peer of window.testPeers.filter((one) => one.connectionState === 'connected')) for (const { track } of peer.getReceivers()) if (track.kind === 'audio') { ctx.createMediaStreamSource(new MediaStream([track])).connect(spectrum); count++; }
    const levels = await new Function(`return (${code})`)()(spectrum, tones, 3_000);
    await ctx.close();
    return { count, levels };
  }, [listen.toString(), [INSIDE, OUTSIDE]]);
  const bothWays = async (when) => {
    const outside = await until(`${when}: heard outside`, () => heardOutside(app, [INSIDE, OUTSIDE]), ([wanted]) => wanted > -60);
    const inside = await until(`${when}: heard inside`, heardInside, ({ levels }) => levels[1] > -60);
    t.diagnostic(`${when}: outside hears ${INSIDE} Hz at ${outside[0]} dB, its own ${OUTSIDE} Hz at ${outside[1]} dB; inside hears ${OUTSIDE} Hz at ${inside.levels[1]} dB, its own ${INSIDE} Hz at ${inside.levels[0]} dB (${inside.count} tracks)`);
    assert.ok(outside[0] - outside[1] > 25, 'the person outside does not hear themselves');
    assert.ok(inside.levels[1] - inside.levels[0] > 25, 'the person inside does not hear themselves');
  };
  await bothWays('first meeting');
  await writeFile(path.join(shots, 'bridge-outside-sees.png'), await pictureOutside(app));
  await page.screenshot({ path: path.join(shots, 'bridge-inside.png') });

  await link('xyz-defg-hij');
  await entered('xyz-defg-hij');
  await bothWays('another link');

  for (const [code, says] of [['rob-otro-bot', /checks whether a person is joining, and Autark does not answer such a check/], ['den-iedd-den', /did not let Autark in/]]) {
    await link(code);
    await until(`${code} is told`, lines, (all) => all.some((line) => says.test(line)));
    await until(`${code}: no window stays`, () => meetings(app), (open) => open.length === 0);
  }
  await page.screenshot({ path: path.join(shots, 'bridge-refused.png') });
  await link('end-defg-hij');
  await entered('end-defg-hij');
  await page.locator('.meeting-controls').getByRole('button', { name: 'Leave', exact: true }).click();
  await until('the call is over: every window of the seat is gone', () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((one) => one.webContents.getURL()).filter((url) => /meet\.google|meeting-bridge/.test(url))), (open) => open.length === 0);
  t.diagnostic((await lines()).join(' | '));
  assert.deepEqual(errors, [], 'no renderer errors');
});
