// Does the browser take the other person's voice out of the microphone on whichever speaker it plays? The app opens its
// microphone with echo cancellation and plays people on audio elements; a chosen speaker (setSinkId) has to be the one
// the cancellation listens to, or the other side hears itself.
//   node test/e2e/meeting-quality/echo.mjs <folder with input.py's turn-00-a.wav and turn-01-b.wav> <out folder>
// A room of its own: two speakers, both heard by the one microphone. Each case plays a received voice there while nobody
// speaks, so everything the microphone still sends is echo. Needs pulseaudio, Chrome and a screen (xvfb).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [voices, out] = process.argv.slice(2).map((arg) => path.resolve(arg));
const home = mkdtempSync(path.join(tmpdir(), 'echo-')); // its socket is nothing to keep
mkdirSync(out, { recursive: true });
const { DBUS_SESSION_BUS_ADDRESS: _, ...env } = process.env;
Object.assign(env, { HOME: home, XDG_RUNTIME_DIR: home, PULSE_RUNTIME_PATH: home, PULSE_STATE_PATH: home });
const sound = spawn('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '--log-target=stderr',
  ...[
    `module-native-protocol-unix socket=${home}/native auth-anonymous=1`,
    ...['Speaker', 'Headset', 'Room'].map((name) => `module-null-sink sink_name=${name.toLowerCase()} rate=48000 channels=2 sink_properties=device.description=${name}`),
    'module-remap-source master=room.monitor source_name=microphone source_properties=device.description=Microphone',
    ...['speaker', 'headset'].map((name) => `module-loopback source=${name}.monitor sink=room latency_msec=30`),
  ].flatMap((module) => ['-L', module])], { env, stdio: 'inherit' });
env.PULSE_SERVER = `unix:${home}/native`;
function pactl(...args) {
  const done = spawnSync('pactl', args, { env, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`pactl ${args.join(' ')}: ${done.stderr}`);
  return done.stdout.trim();
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
for (let tries = 0; ; tries += 1) { try { pactl('info'); break; } catch (error) { if (tries > 50) throw error; await wait(100); } }
pactl('set-default-sink', 'speaker');
pactl('set-default-source', 'microphone');
for (const line of pactl('list', 'short', 'sink-inputs').split('\n')) pactl('set-sink-input-volume', line.split('\t')[0], '60%'); // a room, not a cable

const files = { '/': ['text/html', '<!doctype html><title>echo</title>'], ...Object.fromEntries([['a', 'turn-00-a.wav'], ['b', 'turn-01-b.wav']].map(([who, file]) => [`/${who}.wav`, ['audio/wav', readFileSync(path.join(voices, file))]])) };
const server = http.createServer((request, answer) => {
  const [type, body] = files[request.url] ?? [];
  answer.writeHead(type ? 200 : 404, { 'content-type': type ?? 'text/plain' }).end(body ?? '');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

/** In the page: plays `voices` received over connections and returns how loud the microphone is over the last seconds, in dBFS. */
async function heard({ voices, cancel }) {
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: cancel, noiseSuppression: cancel, autoGainControl: cancel } });
  const devices = await navigator.mediaDevices.enumerateDevices(); // named only once a microphone is open
  const sink = (name) => {
    if (!name) return '';
    const found = devices.find((device) => device.kind === 'audiooutput' && device.deviceId !== 'default' && device.label.includes(name));
    if (!found) throw new Error(`no speaker ${name} among ${devices.map((device) => device.label).join(', ')}`);
    return found.deviceId;
  };
  const quiet = new AudioContext({ sampleRate: 48_000, sinkId: { type: 'none' } });
  await quiet.resume();
  const ends = [];
  for (const { who, on, then } of voices) {
    const voice = quiet.createBufferSource();
    voice.buffer = await quiet.decodeAudioData(await (await fetch(`/${who}.wav`)).arrayBuffer());
    voice.loop = true;
    const spoken = quiet.createMediaStreamDestination();
    voice.connect(spoken);
    voice.start();
    const [from, to] = [new RTCPeerConnection(), new RTCPeerConnection()];
    from.onicecandidate = ({ candidate }) => void to.addIceCandidate(candidate);
    to.onicecandidate = ({ candidate }) => void from.addIceCandidate(candidate);
    const player = new Audio();
    to.ontrack = ({ streams }) => { player.srcObject = streams[0]; void player.play(); };
    if (on) await player.setSinkId(sink(on));
    from.addTrack(spoken.stream.getAudioTracks()[0], spoken.stream);
    await from.setLocalDescription();
    await to.setRemoteDescription(from.localDescription);
    await to.setLocalDescription();
    await from.setRemoteDescription(to.localDescription);
    ends.push(async () => { if (then !== undefined) await player.setSinkId(sink(then)); }, () => { from.close(); to.close(); player.srcObject = null; });
  }
  const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  await pause(4_000);
  for (let at = 0; at < ends.length; at += 2) await ends[at](); // the pick during the call
  await pause(8_000); // the cancellation learns the room
  let [sum, count] = [0, 0];
  const tap = quiet.createScriptProcessor(4096, 1, 1);
  tap.onaudioprocess = ({ inputBuffer }) => { for (const value of inputBuffer.getChannelData(0)) { sum += value * value; count += 1; } };
  quiet.createMediaStreamSource(microphone).connect(tap);
  tap.connect(quiet.destination);
  await pause(12_000);
  for (let at = 1; at < ends.length; at += 2) ends[at]();
  microphone.getTracks().forEach((track) => track.stop());
  await quiet.close();
  if (count < 48_000 * 8) throw new Error(`the microphone gave ${count} samples`);
  return Math.max(-120, 10 * Math.log10(sum / count + 1e-12));
}

const CASES = {
  'without cancellation': { cancel: false, voices: [{ who: 'a' }] },
  'default speaker': { cancel: true, voices: [{ who: 'a' }] },
  'chosen speaker': { cancel: true, voices: [{ who: 'a', on: 'Headset' }] },
  'speaker chosen during the call': { cancel: true, voices: [{ who: 'a', then: 'Headset' }] },
  'back to the default during the call': { cancel: true, voices: [{ who: 'a', on: 'Headset', then: '' }] },
  'person and agent, both on the chosen speaker': { cancel: true, voices: [{ who: 'a', on: 'Headset' }, { who: 'b', on: 'Headset' }] },
  'person on the default, agent on the chosen speaker': { cancel: true, voices: [{ who: 'a' }, { who: 'b', on: 'Headset' }] }, // the app in 0.3.76
};
const browser = await chromium.launch({
  executablePath: process.env.MEET_CHROME ?? '/opt/google/chrome/chrome', headless: false, env,
  args: ['--disable-gpu', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const levels = {};
try {
  for (const [name, one] of Object.entries(CASES)) {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (error) => console.log('page error:', String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    levels[name] = Math.round(await page.evaluate(heard, one) * 10) / 10;
    console.log(name + ':', levels[name], 'dBFS');
    await page.context().close();
  }
} finally {
  writeFileSync(path.join(out, 'echo.json'), JSON.stringify({ browser: browser.version(), levels }, null, 1));
  const loud = levels['without cancellation'];
  writeFileSync(path.join(out, 'echo.md'), ['| What plays where | Echo left in the microphone | Less than without cancellation |', '| --- | ---: | ---: |',
    ...Object.entries(levels).map(([name, level]) => `| ${name} | ${level} dBFS | ${Math.round((loud - level) * 10) / 10} dB |`), ''].join('\n'));
  await browser.close();
  server.close();
  sound.kill();
}
