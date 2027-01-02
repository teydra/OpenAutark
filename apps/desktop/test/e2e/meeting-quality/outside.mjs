// What of one person's camera and voice arrives with somebody outside, in a meeting the Autark call is connected to:
//   node outside.mjs <app folder> <camera.y4m> <voice.wav> <out folder>
// The real app, built, with a file as camera and microphone; a stand-in page for Google Meet (test/ui/lib/meeting-stand-in.mjs).
// Writes numbers.json, picture.png, clip.webm and sound.wav, all taken where the person outside sees and hears them.
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, camera, voice, out] = process.argv.slice(2).map((one) => path.resolve(one));
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { _electron: electron } = await load('node_modules/playwright-core/index.mjs');
const { testNetworkEnv } = await load('scripts/test-network-env.mjs');
const { watchPeers } = await load('test/e2e/lib/guest-rig.mjs');
const { localRelays } = await load('test/e2e/lib/local-relays.mjs');
const { connect } = await load('test/e2e/lib/runtime-client.mjs');
const { runtimeInfo } = await load('test/ui/lib/runtime-info.mjs');
const { meetings, pictureOutside, standIn } = await load('test/ui/lib/meeting-stand-in.mjs');
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const WARM_S = 60; // the large picture is tried only after the line held for a while (people-large.ts)
const LOOK_S = 30;

async function until(what, read, good, ms = 60_000) {
  for (const end = Date.now() + ms; ; await wait(300)) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(value)}`);
  }
}

const speech = http.createServer((req, res) => {
  const reply = (body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/v1/models') return reply({ object: 'list', data: [{ id: 'whisper-1', object: 'model' }] });
  req.resume();
  req.on('end', () => reply({ text: '' }));
});
await new Promise((done) => { speech.listen(0, '127.0.0.1', done); });
await mkdir(out, { recursive: true });
const profile = await mkdtemp(path.join(os.tmpdir(), 'outside-'));
const relays = await localRelays();
const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron'), cwd: root, timeout: 60_000,
  args: [root, '--mute-audio', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${camera}`, `--use-file-for-fake-audio-capture=${voice}`],
  env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0', WORKFORCE_TEST_NO_BROWSER: '1', WORKFORCE_TEST_FIND: relays.side().at('') }),
});
const outside = (code) => app.evaluate(({ BrowserWindow }, text) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('https://meet.google.com/')).webContents.executeJavaScript(text, true), code);
let failed;
try {
  await standIn(app, 500);
  const page = await app.firstWindow();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.addInitScript(watchPeers);
  const info = await runtimeInfo(profile);
  const rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { name: 'Stan Test' } });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Local whisper', baseUrl: `http://127.0.0.1:${speech.address().port}/v1` });
  await rpc.call('models.list', { refresh: true });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Design sync', agentIds: [manager.id], room: true });
  await rpc.call('chats.update', { id: chat.id, settings: { outsideLink: 'https://meet.google.com/abc-defg-hij' } });
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/meeting/${id}`; }, chat.id);
  await page.locator('.meeting-join').click({ timeout: 20_000 });
  await until('in the meeting', () => meetings(app), (open) => open.length === 1 && open[0].connected && open[0].seat.leg === 'connected' && open[0].film > 0);
  await page.getByRole('button', { name: 'Turn camera on' }).first().click();
  await app.evaluate(({ app: one }) => one.getAppMetrics().length);

  /** Sums of what runs in and out of a page's connections now. */
  const counts = `async (peers) => {
    const all = [];
    for (const peer of peers) for (const one of (await peer.getStats()).values()) if (one.type === 'inbound-rtp' || one.type === 'outbound-rtp')
      all.push({ id: one.id, way: one.type, kind: one.kind, at: one.timestamp, bytes: one.bytesReceived ?? one.bytesSent, frames: one.framesDecoded ?? one.framesEncoded, width: one.frameWidth, height: one.frameHeight, limit: one.qualityLimitationReason, freezes: one.freezeCount, qp: one.qpSum, lost: one.packetsLost });
    return all;
  }`;
  const look = async () => ({
    'arrives outside': await outside(`(${counts})([standIn.person])`),
    'sent by the window': await outside(`(${counts})([standIn.client])`),
    'sent by the member': await page.evaluate(`(${counts})((globalThis.testPeers ?? []).filter((one) => one.connectionState === 'connected'))`),
  });
  const between = (was, now) => Object.fromEntries(Object.entries(now).map(([where, all]) => [where, all.flatMap((one) => {
    const before = was[where].find(({ id }) => id === one.id);
    const s = before && (one.at - before.at) / 1000;
    if (!s || one.bytes === before.bytes) return [];
    const frames = one.frames - before.frames;
    return [{ way: one.way, kind: one.kind, kbits: Math.round((one.bytes - before.bytes) * 8 / s / 1000), ...(one.kind === 'video' ? { size: `${one.width}x${one.height}`, fps: +(frames / s).toFixed(1), qp: Math.round((one.qp - before.qp) / frames), limit: one.limit, freezes: one.freezes === undefined ? undefined : one.freezes - before.freezes } : { lost: one.lost }) }];
  })]));
  for (let at = 0; at < WARM_S; at += 10) {
    const was = await look();
    await wait(10_000);
    console.log(`${at + 10} s`, JSON.stringify(between(was, await look())['arrives outside']));
  }
  await app.evaluate(({ app: one }) => one.getAppMetrics().length);
  const was = await look();
  await wait(LOOK_S * 1000);
  const numbers = between(was, await look());
  const load = await app.evaluate(({ app: one }) => one.getAppMetrics().map(({ type, cpu, memory }) => ({ type, cpu: Math.round(cpu.percentCPUUsage), mb: Math.round(memory.workingSetSize / 1024) })));
  numbers.app = { cpu: load.reduce((sum, { cpu }) => sum + cpu, 0), cores: os.cpus().length, mb: load.reduce((sum, { mb }) => sum + mb, 0) };
  await writeFile(path.join(out, 'picture.png'), await pictureOutside(app));
  const sound = await outside(`(async () => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    const tap = ctx.createScriptProcessor(4096, 1, 1), parts = [];
    tap.onaudioprocess = ({ inputBuffer }) => parts.push(inputBuffer.getChannelData(0).slice());
    ctx.createMediaStreamSource(new MediaStream([standIn.person.getReceivers().find(({ track }) => track.kind === 'audio').track])).connect(tap).connect(ctx.destination);
    await new Promise((done) => setTimeout(done, 25000));
    const pcm = new Int16Array(parts.length * 4096);
    parts.forEach((part, at) => part.forEach((value, i) => { pcm[at * 4096 + i] = Math.max(-1, Math.min(1, value)) * 32767; }));
    const url = await new Promise((done) => { const read = new FileReader(); read.onload = () => done(read.result); read.readAsDataURL(new Blob([pcm])); });
    return url.split(',')[1];
  })()`);
  const pcm = Buffer.from(sound, 'base64');
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(48_000, 24); head.writeUInt32LE(96_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  await writeFile(path.join(out, 'sound.wav'), Buffer.concat([head, pcm]));
  const clip = await outside(`(async () => {
    const parts = [], tape = new MediaRecorder(new MediaStream([standIn.person.getReceivers().find(({ track }) => track.kind === 'video').track]), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 8000000 });
    tape.ondataavailable = ({ data }) => parts.push(data);
    tape.start();
    await new Promise((done) => setTimeout(done, 8000));
    await new Promise((done) => { tape.onstop = done; tape.stop(); });
    const url = await new Promise((done) => { const read = new FileReader(); read.onload = () => done(read.result); read.readAsDataURL(new Blob(parts)); });
    return url.split(',')[1];
  })()`);
  await writeFile(path.join(out, 'clip.webm'), Buffer.from(clip, 'base64'));
  await page.screenshot({ path: path.join(out, 'member.png') });
  await writeFile(path.join(out, 'numbers.json'), JSON.stringify(numbers, null, 1));
  console.log(JSON.stringify(numbers, null, 1));
} catch (error) {
  failed = error;
  console.error(error);
  await (await app.firstWindow()).screenshot({ path: path.join(out, 'failed.png') }).catch(() => undefined);
}
await Promise.race([app.close().catch(() => undefined), wait(10_000)]);
process.exit(failed ? 1 : 0);
