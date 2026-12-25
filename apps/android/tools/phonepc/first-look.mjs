// Throwaway: the ChatGPT stand-in without a phone. A second browser makes the call as the page of Autark does (offer, sound track, data
// channel), so a fault of the stand-in shows in a minute. Copied into apps/android/tools/phonepc of a throwaway branch.
// node first-look.mjs <kit folder> <relay folder, for ws> <out folder>
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { until } from './company.mjs';
import { inventedLogin, liveStandIn } from './live-stand-in.mjs';
import { sleep } from './stand-in.mjs';
import { alike, heardIn, joined, RATE, room, wavOf, wavSamples } from './voice-stand-in.mjs';

const [kit, relay, out] = process.argv.slice(2).map((one) => path.resolve(one));
mkdirSync(out, { recursive: true });
const TEXTS = {
  dictated: 'Please buy two bottles of milk and some fresh bread.', asked: 'What is on my list for tomorrow morning?', answer: 'Tomorrow morning you have one appointment, at the dentist, at half past nine.',
  more: 'And who is going to pick up the children from school?', moreAnswer: 'Your brother collects them today, shortly after three.', request: 'Please water the plants in the office tomorrow.',
  end: 'Mission complete.', other: 'The train to the airport leaves from platform seven.',
};
const sound = Object.fromEntries(Object.entries(TEXTS).map(([name, text]) => {
  const file = path.join(out, `${name}.wav`);
  execFileSync(path.join(kit, 'python/bin/python'), ['-m', 'piper', '-m', path.join(kit, 'voice.onnx'), '--noise-scale', '0', '--noise-w', '0', '-f', file, '--', text], { stdio: ['ignore', 'ignore', 'inherit'] });
  return [name, wavSamples(readFileSync(file))];
}));
const names = Object.keys(sound), start = Date.now(), log = (text) => console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(6)} ${text}`);
const pairs = names.flatMap((a) => names.filter((b) => b !== a).map((b) => [alike(sound[a], sound[b]), a, b])).sort((x, y) => y[0] - x[0]);
log(`most alike: ${pairs.slice(0, 4).map(([like, a, b]) => `${a}/${b} ${like.toFixed(2)}`).join(', ')}`);

const { WebSocket, WebSocketServer } = createRequire(path.join(relay, 'package.json'))('ws');
const login = inventedLogin(), headers = { authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.account };
const sentences = [{ text: TEXTS.dictated, samples: sound.dictated }, { text: TEXTS.asked, samples: sound.asked, answer: { text: TEXTS.answer, samples: sound.answer } }, { text: TEXTS.more, samples: sound.more, answer: { text: TEXTS.moreAnswer, samples: sound.moreAnswer } }, { text: TEXTS.request, samples: sound.request }, { text: TEXTS.end, samples: sound.end }];
const service = await liveStandIn({ sentences, WebSocketServer, login, profile: mkdtempSync(path.join(tmpdir(), 'peer-')), log });
const at = `http://127.0.0.1:${service.port}`;

const PAGE = `<!doctype html><script>
const socket = new WebSocket('ws://' + location.host + '/caller'), send = (m) => socket.send(JSON.stringify(m)); let peer, context, mouth;
const EAR = "registerProcessor('ear', class extends AudioWorkletProcessor { constructor() { super(); this.kept = new Int16Array(960); this.at = 0; } process([[sound]]) { for (const one of sound ?? []) { this.kept[this.at++] = Math.max(-32768, Math.min(32767, one * 32768)); if (this.at === 960) { this.port.postMessage(this.kept.slice()); this.at = 0; } } return true; } })";
const b64 = (s) => { let t = ''; for (const b of new Uint8Array(s.buffer)) t += String.fromCharCode(b); return btoa(t); };
async function offer() {
  (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
  context = new AudioContext({ sampleRate: 24000 }); await context.audioWorklet.addModule(URL.createObjectURL(new Blob([EAR], { type: 'text/javascript' }))); await context.resume();
  mouth = context.createMediaStreamDestination(); peer = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
  for (const t of mouth.stream.getTracks()) peer.addTrack(t, mouth.stream); peer.createDataChannel('oai-events', { ordered: true });
  peer.onconnectionstatechange = () => send({ t: 'state', is: peer.connectionState });
  peer.ontrack = ({ track }) => { const stream = new MediaStream([track]), el = new Audio(); el.muted = true; el.srcObject = stream; void el.play(); window.el = el; const ear = new AudioWorkletNode(context, 'ear'); context.createMediaStreamSource(stream).connect(ear); ear.port.onmessage = ({ data }) => send({ t: 'sound', pcm: b64(data) }); window.ear = ear; };
  await peer.setLocalDescription(await peer.createOffer());
  if (peer.iceGatheringState !== 'complete') await new Promise((r) => { peer.onicegatheringstatechange = () => peer.iceGatheringState === 'complete' && r(); setTimeout(r, 5000); });
  send({ t: 'offer', sdp: peer.localDescription.sdp });
}
socket.onopen = () => offer().catch((e) => send({ t: 'failed', why: String(e) }));
socket.onmessage = async ({ data }) => { const { t, sdp, pcm } = JSON.parse(data);
  if (t === 'answer') await peer.setRemoteDescription({ type: 'answer', sdp });
  if (t === 'say') { const s = new Int16Array(Uint8Array.from(atob(pcm), (o) => o.charCodeAt(0)).buffer), b = context.createBuffer(1, s.length, 24000), src = context.createBufferSource(); b.getChannelData(0).set(Float32Array.from(s, (o) => o / 32768)); src.buffer = b; src.connect(mouth); src.start(); } };
</script>`;
let caller, offered, state, heard = [];
const web = http.createServer((request, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end(PAGE); });
new WebSocketServer({ server: web }).on('connection', (ws) => { caller = ws; ws.on('message', (data) => { const m = JSON.parse(String(data)); if (m.t === 'offer') offered = m.sdp; if (m.t === 'state') { state = m.is; log(`caller: ${m.is}`); } if (m.t === 'failed') log(`caller failed: ${m.why}`); if (m.t === 'sound') heard.push(new Int16Array(Uint8Array.from(Buffer.from(m.pcm, 'base64')).buffer)); }); });
await new Promise((resolve) => { web.listen(0, '127.0.0.1', resolve); });
const chrome = spawn(process.env.CHROME ?? 'google-chrome', ['--headless=new', '--no-first-run', '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'caller-'))}`, `http://127.0.0.1:${web.address().port}/`], { stdio: 'ignore' });

let bad = 0;
const check = (ok, what) => { log(`${ok ? 'ok  ' : 'BAD '} ${what}`); if (!ok) bad += 1; };
try {
  await until(() => offered, Boolean, 'the offer', 40_000);
  const post = (sdp, own = headers) => fetch(`${at}/backend-api/codex/realtime/calls?v=1`, { method: 'POST', headers: { ...own, 'content-type': 'application/json' }, body: JSON.stringify({ sdp, session: { model: 'x' } }) });
  check((await post(offered, { authorization: 'Bearer another' })).status === 401, 'another login is refused');
  const given = await post(offered), sdp = await given.text(), id = given.headers.get('location')?.split('/').pop();
  check(given.status === 201 && /^rtc_/.test(id ?? ''), `an answer with a call id (${given.status}, ${given.headers.get('location')?.replace(/\w{12}$/, '...')})`);
  caller.send(JSON.stringify({ t: 'answer', sdp }));
  const events = [], control = new WebSocket(`ws://127.0.0.1:${service.port}/v1/live/${id}`, { headers });
  control.on('message', (data) => events.push(JSON.parse(String(data)))); control.on('error', (error) => log(`control: ${error.message}`));
  await until(() => service.seen.calls.length, (n) => n === 1, 'the call to stand', 30_000);
  const say = async (name, samples, ms = 9000) => { heard = []; const events0 = events.length; caller.send(JSON.stringify({ t: 'say', pcm: Buffer.from(joined(room(400), samples, room(400)).buffer).toString('base64') })); await sleep(samples.length / RATE * 1000 + ms); const all = joined(...heard); writeFileSync(path.join(out, `heard-${name}.wav`), wavOf(all)); return { all, events: events.slice(events0).map((one) => one.type) }; };
  for (const [asked, answer] of [['asked', 'answer'], ['more', 'moreAnswer']]) {
    const { all, events: told } = await say(asked, sound[asked]), got = heardIn(sound[answer], all), others = names.filter((one) => one !== answer).map((one) => [alike(sound[one], all).toFixed(2), one]).sort().reverse();
    check(got.like >= 0.7, `${asked}: its answer came back, ${JSON.stringify(got)}; the next alike ${others[0].join(' ')}; events ${told.join(' ')}`);
  }
  const before = service.seen.calls[0].sentences.length, none = await say('other', sound.other, 4000);
  check(service.seen.calls[0].sentences.length === before + 1 && service.seen.calls[0].sentences.at(-1).text === '' && names.every((one) => alike(sound[one], none.all) < 0.7), `an unknown sentence arrives and gets no answer (${JSON.stringify(service.seen.calls[0].sentences.at(-1))})`);
  const quiet = await say('room', room(3000), 2000);
  check(service.seen.calls[0].sentences.length === before + 1 && names.every((one) => alike(sound[one], quiet.all) < 0.7), 'a quiet room is no sentence');
  control.send(JSON.stringify({ type: 'session.close' })); await sleep(1500);
  check(service.seen.calls[0].open === false && events.at(-1)?.type === 'session.closed' && state !== undefined, `the call is over on session.close (caller: ${state})`);
  service.turn('login run out'); check((await post(offered)).status === 401, 'a login that has run out: 401');
  service.turn('gone'); check(await post(offered).then(() => false, () => true), 'a service that is gone: no answer at all');
  log(JSON.stringify(service.seen.calls[0]));
} catch (error) { bad += 1; log(`BAD  ${error.stack}`); }
chrome.kill('SIGKILL'); service.close();
log(bad ? `${bad} bad` : 'all good'); process.exit(bad ? 1 : 0);
