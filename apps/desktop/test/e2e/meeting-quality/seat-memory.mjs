// ci/meet-memory only, never main: which part of a meeting seat in a real Chrome makes its memory grow?
// One Chrome, a stand-in meeting page that sends a camera and gets one back, and – for the product's page code – a second page
// that plays Autark's bridge. Private memory of every Chrome process every 10 s, and what arrives at the person outside.
// Use: node seat-memory.mjs <canvas|canvas-soft|canvas-reader|product> <front|tab|hide> <minutes> <out.json>
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { meetingPage } from '../../../src/preload/meeting-page.ts';
import { pictureMix } from '../../../src/shared/media/picture-mix.ts';

const [kind, state, minutes, out] = process.argv.slice(2);
const LIMIT_MB = 3_000;

/** A moving 1280×720 picture with fine detail, drawn on a timer. */
function moving(soft) {
  const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
  const g = c.getContext('2d', soft ? { willReadFrequently: true } : undefined);
  const tex = Object.assign(document.createElement('canvas'), { width: 1600, height: 720 });
  const tg = tex.getContext('2d');
  for (let i = 0; i < 9000; i++) { tg.fillStyle = `hsl(${(i * 47) % 360} 45% ${30 + (i * 13) % 45}%)`; tg.fillRect((i * 7919) % 1600, (i * 104729) % 720, 14 + i % 40, 10 + i % 27); }
  let n = 0;
  setInterval(() => {
    n++;
    g.drawImage(tex, -(n * 2 % 320), 0);
    g.fillStyle = '#e8b48c'; g.beginPath(); g.ellipse(640 + 60 * Math.sin(n / 20), 380, 150, 200, 0, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 64px monospace'; g.fillText(String(n).padStart(6, '0'), 40, 88);
  }, 1000 / 30);
  return c.captureStream(30).getVideoTracks()[0];
}

/** The test picture as I had put it into the real Meet page. */
function testCamera(soft, reader) {
  const track = moving(soft);
  const md = navigator.mediaDevices;
  md.getUserMedia = async (wanted) => {
    const stream = new MediaStream();
    if (wanted.video) stream.addTrack(track.clone());
    if (wanted.audio) stream.addTrack(new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]);
    return stream;
  };
  if (reader) window.unread = () => { const one = track.clone(); window.kept = new MediaStreamTrackProcessor({ track: one }).readable.getReader(); return window.kept.read().then(({ value }) => value.close()); };
}

/** The meeting service: takes the page's camera and microphone, and one person outside who sees it and films back. */
async function join() {
  const Outside = RTCPeerConnection.prototype.constructor; // not the seat's
  const mine = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  const client = new RTCPeerConnection();
  const person = window.person = new Outside();
  client.onicecandidate = ({ candidate }) => person.addIceCandidate(candidate ?? undefined);
  person.onicecandidate = ({ candidate }) => client.addIceCandidate(candidate ?? undefined);
  for (const track of mine.getTracks()) client.addTrack(track, mine);
  person.addTrack(moving(true), new MediaStream());
  const video = document.querySelector('video');
  person.ontrack = ({ track }) => { if (track.kind === 'video') { video.srcObject = new MediaStream([track]); void video.play().catch(() => undefined); } };
  await client.setLocalDescription(await client.createOffer());
  await person.setRemoteDescription(client.localDescription);
  await person.setLocalDescription(await person.createAnswer());
  await client.setRemoteDescription(person.localDescription);
}

/** Autark's bridge: answers the seat's offer with a moving picture and says that somebody is seen. */
async function bridge(sdp) {
  const pc = window.leg = new RTCPeerConnection();
  pc.ondatachannel = ({ channel }) => { const say = () => channel.send('seen'); if (channel.readyState === 'open') say(); else channel.onopen = say; };
  await pc.setRemoteDescription({ type: 'offer', sdp });
  const line = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'video');
  line.direction = 'sendrecv';
  await line.sender.replaceTrack(moving(true));
  await pc.setLocalDescription(await pc.createAnswer());
  if (pc.iceGatheringState !== 'complete') await new Promise((done) => { setTimeout(done, 2000); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && done(); });
  return pc.localDescription.sdp;
}

async function arrives() {
  const seen = [...(await window.person.getStats()).values()].find((one) => one.type === 'inbound-rtp' && one.kind === 'video') ?? {};
  return { visibility: document.visibilityState, heap: Math.round(performance.memory.usedJSHeapSize / 1e6), width: seen.frameWidth, height: seen.frameHeight, fps: seen.framesPerSecond, bytes: seen.bytesReceived, dropped: seen.framesDropped, at: performance.now() };
}

const powershell = (...args) => execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8' });
const processes = () => JSON.parse(powershell('-Command', "ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { @{ pid = $_.ProcessId; mb = [math]::Round($_.PrivatePageCount / 1MB); type = $(if ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'browser' }) } })"));

const server = http.createServer((_, answer) => answer.setHeader('content-type', 'text/html').end('<!doctype html><title>seat</title><video muted width="640" height="360"></video>')).listen(0, '0.0.0.0');
await new Promise((done) => server.once('listening', done));
const at = (host) => `http://${host}:${server.address().port}/`;

const context = await chromium.launchPersistentContext(mkdtempSync(path.join(os.tmpdir(), 'seat-')), {
  channel: 'chrome', headless: false, viewport: null,
  args: ['--no-first-run', '--no-default-browser-check', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1280,860'],
});
for (const host of ['localhost', '127.0.0.1']) await context.grantPermissions(['microphone', 'camera'], { origin: at(host).slice(0, -1) });
const seat = context.pages()[0] ?? await context.newPage();
seat.on('pageerror', (error) => console.log('page:', error.message));
await seat.addInitScript({ content: `window.moving = ${moving};` });
if (kind === 'product') {
  await seat.addInitScript({ content: `(${pictureMix})(); (${meetingPage})(true, true);` });
  await seat.goto(at('localhost'));
  const other = await context.newPage(); // another site: its own process
  await other.addInitScript({ content: `window.moving = ${moving};` });
  await other.goto(at('127.0.0.1'));
  await seat.evaluate(() => window.autarkSeat.roster(['Ava Test', 'Ben Test']));
  await seat.evaluate((sdp) => window.autarkSeat.answer(sdp), await other.evaluate(bridge, await seat.evaluate(() => window.autarkSeat.offer())));
  await seat.evaluate(join);
} else {
  await seat.goto(at('localhost'));
  await seat.evaluate(`(${testCamera})(${kind === 'canvas-soft'}, ${kind === 'canvas-reader'})`);
  await seat.evaluate(join);
  if (kind === 'canvas-reader') await seat.evaluate(() => window.unread());
}
await seat.bringToFront();

const rows = [];
const began = Date.now();
let last = null;
const look = async () => {
  const page = await seat.evaluate(arrives);
  const all = processes();
  const biggest = (type) => Math.max(0, ...all.filter((one) => one.type === type).map((one) => one.mb));
  const row = { second: Math.round((Date.now() - began) / 1000), renderer: biggest('renderer'), gpu: biggest('gpu-process'), browser: biggest('browser'), whole: all.reduce((sum, one) => sum + one.mb, 0), ...page, kbps: last ? Math.round((page.bytes - last.bytes) * 8 / (page.at - last.at)) : 0 };
  last = page;
  rows.push(row);
  console.log([`${kind}/${state}`, `${row.second}s`, `renderer ${row.renderer}`, `gpu ${row.gpu}`, `browser ${row.browser}`, `whole ${row.whole}`, `heap ${row.heap}`, row.visibility, `${row.width}x${row.height}`, `${row.fps} fps`, `${row.kbps} kbit/s`].join(' | '));
  return row;
};
const until = async (seconds) => { for (;;) { const row = await look(); if (row.second >= seconds || row.whole > LIMIT_MB) return; await new Promise((done) => setTimeout(done, 9_000)); } };
await until(120); // in front first: the same start for every state
if (state === 'tab') { const cover = await context.newPage(); await cover.goto('about:blank'); await cover.bringToFront(); }
if (state === 'hide') console.log(powershell('-File', path.join(import.meta.dirname, 'hide-window.ps1'), '-ProcId', String(processes().find((one) => one.type === 'browser').pid), '-Show', '0'));
console.log(`--- ${state} from here`);
await until(Number(minutes) * 60);
writeFileSync(out, JSON.stringify({ kind, state, chrome: context.browser()?.version() ?? '', rows }, null, 1));
await context.close();
server.close();
