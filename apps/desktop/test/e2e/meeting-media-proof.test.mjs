// Meetings measured with real media: a host (the app's own page from the runtime) and a web guest in two real browsers,
// their sound carried by a local TURN relay (coturn) so the path between them can be cut and come back, as at a network
// change. Every microphone is a tone of its own, so what the other side plays says which device it came from:
//   a) the path goes silent, the relay loses everything, or signalling is gone too: how long until both hear again;
//   b) another microphone, one that is unplugged, another speaker: does sound go on, and from which.
// Unplugging is played by ending the track and taking the device off the list, as Chromium does it; no hardware moves.
// Prints "PROOF a|b {json}" lines. Runs only with MEETING_PROOF set (not part of CI): it needs the built app
// (npm run build), Linux with `turnserver`, and minutes. WORKFORCE_PWA_CHANNEL=chromium takes Playwright's own browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { DEFAULT_RELAY } from '../../src/shared/model/relay.ts';
import { startRelay } from '../unit/rendezvous/rig.ts';
import { bridge, channel, openGuest, until } from './lib/guest-rig.mjs';

const HOST = 500; // the tone of each side's default microphone; its "Input 1" is +400, its "Input 2" +1000
const GUEST = 700;
const TURN_PORT = 34_780;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const address = () => Object.values(os.networkInterfaces()).flat().find((one) => one.family === 'IPv4' && !one.internal)?.address;

/** In the page, before its own code: relay-only connections, tones for microphones, and ears on everything it plays. */
const instrument = ({ turn, base }) => {
  const Peer = window.RTCPeerConnection;
  const relayOnly = { iceServers: [turn], iceTransportPolicy: 'relay' };
  window.testPeers = [];
  window.testStates = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(config, ...rest) {
      super({ ...config, ...relayOnly }, ...rest);
      const n = window.testPeers.push(this);
      window.testStates.push({ t: Date.now(), n, state: 'made' });
      this.addEventListener('connectionstatechange', () => window.testStates.push({ t: Date.now(), n, state: this.connectionState }));
    }
    setConfiguration(config) { super.setConfiguration({ ...config, ...relayOnly }); }
  };

  const media = navigator.mediaDevices;
  const open = media.getUserMedia.bind(media);
  const list = media.enumerateDevices.bind(media);
  window.testMics = [];
  window.testUnplugged = new Set();
  window.testDefault = base;
  let tones;
  media.enumerateDevices = async () => (await list()).filter((one) => !window.testUnplugged.has(one.label));
  media.getUserMedia = async (constraints) => {
    const real = await open(constraints);
    const heard = real.getAudioTracks()[0];
    if (!heard) return real;
    if (window.testUnplugged.has(heard.label)) { for (const track of real.getTracks()) track.stop(); throw new DOMException('gone', 'NotFoundError'); }
    const input = /Input (\d)/.exec(heard.label)?.[1];
    const hz = input === '1' ? base + 400 : input === '2' ? base + 1000 : window.testDefault;
    tones ??= new AudioContext();
    await tones.resume();
    const source = tones.createOscillator();
    source.frequency.value = hz;
    const loud = tones.createGain();
    loud.gain.value = 0.3;
    const out = tones.createMediaStreamDestination();
    source.connect(loud).connect(out);
    source.start();
    const track = out.stream.getAudioTracks()[0];
    const mic = { label: heard.label, hz, track, stopped: false };
    const stop = track.stop.bind(track);
    track.stop = () => { if (!mic.stopped) { mic.stopped = true; heard.stop(); source.stop(); } stop(); };
    window.testMics.push(mic);
    return new MediaStream([track, ...real.getVideoTracks()]);
  };
  /** The microphones named like `match` end. With `next` the default is now another device that sounds so; without, they are off the list. */
  window.testUnplug = (match, next) => {
    const live = window.testMics.filter((one) => !one.stopped && one.label.includes(match));
    if (!live.length) throw new Error('no such microphone is open: ' + window.testMics.map((one) => one.label + (one.stopped ? ' (closed)' : '')).join(', '));
    if (next) window.testDefault = next; else for (const one of live) window.testUnplugged.add(one.label);
    for (const one of live) { one.track.stop(); one.track.dispatchEvent(new Event('ended')); }
    media.dispatchEvent(new Event('devicechange'));
    return live.length;
  };
  /** Everything unplugged is back; the default sounds like `hz` now. */
  window.testPlug = (hz) => { window.testDefault = hz; window.testUnplugged.clear(); media.dispatchEvent(new Event('devicechange')); };

  const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
  const players = new Set();
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
    configurable: true, enumerable: true,
    get() { return own.get.call(this); },
    set(value) { players.add(this); own.set.call(this, value); },
  });
  let ears;
  const taps = new Map();
  window.testHeard = [];
  setInterval(() => {
    const sample = { t: Date.now(), rms: 0, hz: 0, sinks: [] };
    for (const player of players) {
      const track = player.srcObject?.getAudioTracks()[0];
      if (!track || player.muted || player.paused) continue;
      ears ??= new AudioContext();
      void ears.resume();
      let tap = taps.get(track);
      if (!tap) { tap = ears.createAnalyser(); tap.fftSize = 4096; ears.createMediaStreamSource(new MediaStream([track])).connect(tap); taps.set(track, tap); }
      const wave = new Float32Array(tap.fftSize);
      tap.getFloatTimeDomainData(wave);
      const rms = Math.sqrt(wave.reduce((sum, value) => sum + value * value, 0) / wave.length);
      if (rms > 0.02) sample.sinks.push(player.sinkId);
      if (rms <= sample.rms) continue;
      const spectrum = new Float32Array(tap.frequencyBinCount);
      tap.getFloatFrequencyData(spectrum);
      let loudest = 0;
      for (let at = 10; at < spectrum.length; at += 1) if (spectrum[at] > spectrum[loudest] || !loudest) loudest = at;
      sample.rms = rms;
      sample.hz = Math.round(loudest * ears.sampleRate / tap.fftSize);
    }
    window.testHeard.push(sample);
  }, 100);
};

async function startTurn(ip) {
  let proc;
  const start = async () => {
    proc = spawn(process.env.TURNSERVER ?? 'turnserver', ['-c', '/dev/null', '-n', '--listening-ip', ip, '--relay-ip', ip, '--listening-port', String(TURN_PORT), '--user', 'proof:proof', '--lt-cred-mech', '--realm', 'proof',
      '--no-tls', '--no-dtls', '--no-cli', '--fingerprint', '--min-port', '49200', '--max-port', '49399', '--no-multicast-peers', '--log-file', 'stdout', '--pidfile', `${os.tmpdir()}/proof-turn.pid`], { stdio: 'ignore' });
    proc.on('error', () => undefined);
    await until('the TURN relay listens', () => new Promise((resolve) => {
      const socket = net.connect(TURN_PORT, ip, () => { socket.destroy(); resolve(true); });
      socket.on('error', () => resolve(false));
    }), Boolean, 10_000);
  };
  await start();
  return {
    ice: { urls: `turn:${ip}:${TURN_PORT}?transport=udp`, username: 'proof', credential: 'proof' },
    start,
    freeze: () => proc.kill('SIGSTOP'),
    thaw: () => proc.kill('SIGCONT'),
    async kill() { if (proc.exitCode !== null || proc.signalCode) return; const gone = new Promise((resolve) => { proc.once('exit', resolve); }); proc.kill('SIGKILL'); await gone; },
  };
}

/** The guest's way to the meeting server, which a test can take away. */
async function signalling(relayUrl) {
  const target = new URL(relayUrl);
  const sockets = new Set();
  let cut = false;
  const server = net.createServer((from) => {
    if (cut) { from.destroy(); return; }
    const to = net.connect(Number(target.port), target.hostname);
    for (const socket of [from, to]) { sockets.add(socket); socket.on('error', () => undefined); socket.on('close', () => { sockets.delete(socket); from.destroy(); to.destroy(); }); }
    from.pipe(to);
    to.pipe(from);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    url: `${target.protocol}//127.0.0.1:${server.address().port}${target.pathname}${target.search}`,
    cut() { cut = true; for (const socket of sockets) socket.destroy(); },
    restore() { cut = false; },
    close() { this.cut(); return new Promise((resolve) => { server.close(resolve); }); },
  };
}

const browserArgs = ['--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];

/** A meeting of the host and one guest, both hearing each other. */
async function meeting(turn) {
  const relay = await startRelay();
  const signal = await signalling(relay.url);
  const runtime = await startRuntime();
  const browsers = [await chromium.launch({ channel, headless: true, args: browserArgs }), await chromium.launch({ channel, headless: true, args: browserArgs })];
  const close = async () => { for (const browser of browsers) await browser.close().catch(() => undefined); await runtime.stop(); await signal.close(); await relay.close(); };
  try {
    await runtime.client.call('chats.create', { title: 'Company room', agentIds: [], room: true });
    const host = await browsers[0].newPage({ viewport: { width: 1280, height: 800 } });
    host.setDefaultTimeout(20_000);
    await host.addInitScript(instrument, { turn: turn.ice, base: HOST });
    await host.routeWebSocket(DEFAULT_RELAY, bridge(relay));
    await host.goto(ownPageUrl(runtime));
    await host.locator('.app-frame').waitFor();
    await host.waitForFunction(() => !location.hash.includes('token='));
    await host.evaluate(() => { location.hash = '#/calls'; });
    await host.getByRole('button', { name: 'Invite guests to Company room', exact: true }).click();
    const field = host.getByLabel('Guest link', { exact: true });
    await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
    const link = await field.inputValue();
    await host.getByRole('button', { name: 'Close', exact: true }).first().click();
    const errors = [];
    const guest = await openGuest(browsers[1], signal, link, { viewport: { width: 1280, height: 800 } }, { asked: [], errors }, [instrument, { turn: turn.ice, base: GUEST }]);
    await guest.getByLabel('Your name').fill('Jo');
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await host.getByRole('group', { name: 'Jo (guest) wants to join' }).getByRole('button', { name: 'Let in' }).click();
    const began = Date.now();
    assert.ok(await heard(host, began, GUEST, 30_000), 'the host hears the guest');
    assert.ok(await heard(guest, began, HOST, 30_000), 'the guest hears the host');
    return { host, guest, signal, close, errors };
  } catch (error) { await close(); throw error; }
}

const samples = (page, since) => page.evaluate((from) => window.testHeard.filter((one) => one.t >= from), since);
const sounds = (sample, hz) => sample.rms > 0.02 && Math.abs(sample.hz - hz) < 40;
/** From `since` on: the time at which the tone `hz` began to be played for 1.5 seconds on end, or undefined after `ms`. */
async function heard(page, since, hz, ms) {
  for (const end = Date.now() + ms; ;) {
    const all = await samples(page, since);
    let run = 0;
    for (let at = 0; at < all.length; at += 1) {
      run = sounds(all[at], hz) ? run + 1 : 0;
      if (run === 15) return all[at - 14].t;
    }
    if (Date.now() > end) return undefined;
    await sleep(300);
  }
}
const seconds = (ms) => (ms === undefined ? undefined : Math.round(ms / 100) / 10);
/** How long nothing was played between two times. */
const silent = (all, from, to) => seconds(all.filter((one) => one.t >= from && one.t <= to && one.rms <= 0.02).length * 100);
const report = (part, row) => console.log(`PROOF ${part} ${JSON.stringify(row)}`);

// [name, cut, restore, the least seconds of silence that show the path was really gone]
const PATH = [
  ['relay silent for 3 s', async ({ turn }) => { turn.freeze(); await sleep(3_000); }, async ({ turn }) => turn.thaw()],
  ['relay silent for 20 s', async ({ turn }) => { turn.freeze(); await sleep(20_000); }, async ({ turn }) => turn.thaw(), 10],
  ['relay restarted at once (all its connections lost)', async ({ turn }) => { await turn.kill(); }, async ({ turn }) => turn.start()],
  ['relay gone for 30 s', async ({ turn }) => { await turn.kill(); await sleep(30_000); }, async ({ turn }) => turn.start(), 15],
  ['relay and the guest\'s signalling gone for 12 s', async ({ turn, signal }) => { signal.cut(); await turn.kill(); await sleep(12_000); }, async ({ turn, signal }) => { await turn.start(); signal.restore(); }, 5],
];

const parts = process.env.MEETING_PROOF ?? '';
const skip = !parts ? 'set MEETING_PROOF' : !channel || !address() ? 'no browser or no network address' : false;

test('a) sound comes back after the path between two meeting peers was gone', { timeout: 900_000, skip: skip || (!/1|a/.test(parts) && 'not asked for') }, async (t) => {
  const turn = await startTurn(address());
  t.after(() => turn.kill());
  const failed = [];
  for (const [name, cut, restore, cutS = 0] of PATH) {
    let at;
    try {
      at = await meeting(turn);
      const t0 = Date.now();
      await cut({ turn, signal: at.signal });
      const t1 = Date.now();
      await restore({ turn, signal: at.signal });
      const row = { scenario: name, pathGoneS: seconds(t1 - t0) };
      const back = await Promise.all([heard(at.host, t1, GUEST, 90_000), heard(at.guest, t1, HOST, 90_000)]);
      for (const [side, page, when] of [['host', at.host, back[0]], ['guest', at.guest, back[1]]]) {
        const all = await samples(page, t0);
        const states = await page.evaluate((from) => window.testStates.filter((one) => one.t >= from), t0);
        row[side] = {
          silentS: silent(all, t0, when ?? Date.now()),
          hearsAgainAfterPathBackS: seconds(when === undefined ? undefined : when - t1) ?? 'never (90 s)',
          states: states.map((one) => `+${seconds(one.t - t0)} #${one.n} ${one.state}`),
        };
        if (when === undefined) failed.push(`${name}: ${side}`);
        if (row[side].silentS < cutS) failed.push(`${name}: ${side} was silent for ${row[side].silentS} s only, the path was not cut`);
      }
      report('a', row);
    } catch (error) {
      failed.push(`${name}: ${error.message}`);
      report('a', { scenario: name, error: error.message.slice(0, 300) });
    } finally {
      turn.thaw();
      await at?.close();
      await turn.kill();
      await turn.start();
    }
  }
  assert.deepEqual(failed, []);
});

test('b) sound goes on through another microphone, an unplugged one and another speaker', { timeout: 420_000, skip: skip || (!/1|b/.test(parts) && 'not asked for') }, async (t) => {
  const turn = await startTurn(address());
  t.after(() => turn.kill());
  const at = await meeting(turn);
  t.after(() => at.close());
  const { host, guest } = at;
  const failed = [];
  const pick = async (name, last = false) => {
    await host.getByRole('button', { name: 'Audio devices' }).first().click();
    const rows = host.getByRole('menuitemcheckbox', { name, exact: true });
    await (last ? rows.last() : rows.first()).click();
  };
  /** Does `act`, then waits for the tone `hz` at `listener`. */
  const step = async (name, act, listener, hz, extra) => {
    const t0 = Date.now();
    const row = { step: name, expectedHz: hz };
    try {
      await act();
      const when = await heard(listener, t0, hz, 12_000);
      const all = await samples(listener, t0);
      row.heard = when !== undefined;
      row.afterS = seconds(when === undefined ? undefined : when - t0);
      row.silentS = silent(all, t0, when ?? Date.now());
      row.lastHz = all.at(-1)?.hz;
      row.lastRms = Math.round((all.at(-1)?.rms ?? 0) * 100) / 100;
      Object.assign(row, await extra?.());
    } catch (error) { row.error = error.message.slice(0, 300); }
    if (!row.heard || row.error || row.wrongSpeaker) failed.push(name);
    report('b', row);
    return row.heard;
  };
  await step('start: the host\'s default microphone', async () => undefined, guest, HOST);
  await step('host picks Input 1', () => pick('Fake Audio Input 1'), guest, HOST + 400);
  await step('host picks Input 2', () => pick('Fake Audio Input 2'), guest, HOST + 1000);
  await step('the picked Input 2 is unplugged: the default takes over', () => host.evaluate(() => window.testUnplug('Input 2')), guest, HOST);
  await step('host picks Input 1 again', () => pick('Fake Audio Input 1'), guest, HOST + 400);
  await step('host picks Default again', () => pick('Default', true), guest, HOST);
  const came = await step('the default microphone is unplugged, another one is the default now', () => host.evaluate((hz) => window.testUnplug('Default', hz), HOST + 600), guest, HOST + 600);
  if (!came) await step('after that the host picks Default by hand', () => pick('Default', true), guest, HOST + 600);
  await step('the guest\'s microphone is unplugged and the guest presses Unmute', async () => {
    await guest.evaluate((hz) => window.testUnplug('Default', hz), GUEST + 600);
    await guest.getByRole('button', { name: 'Unmute' }).click();
  }, host, GUEST + 600);
  await step('the only microphone is unplugged, and plugged in again 5 s later', async () => {
    await host.evaluate(() => window.testUnplug('Default'));
    await sleep(5_000);
    await host.evaluate((hz) => window.testPlug(hz), HOST + 800);
  }, guest, HOST + 800);
  let speaker;
  await step('host picks another speaker', async () => {
    speaker = await host.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).find((one) => one.kind === 'audiooutput' && one.label === 'Fake Audio Output 1')?.deviceId);
    await pick('Fake Audio Output 1');
    await sleep(1_000);
  }, host, GUEST + 600, async () => {
    const sinks = (await samples(host, Date.now() - 1_000)).at(-1)?.sinks ?? [];
    return { playsOnPickedSpeaker: sinks.length > 0 && sinks.every((id) => id === speaker), wrongSpeaker: !(sinks.length > 0 && sinks.every((id) => id === speaker)) || undefined };
  });
  for (const [side, page] of [['host', host], ['guest', guest]]) {
    const openMicrophones = await page.evaluate(() => window.testMics.filter((one) => !one.stopped).length);
    report('b', { step: `${side}: microphones left open`, openMicrophones });
    if (openMicrophones !== 1) failed.push(`${side}: ${openMicrophones} microphones open`);
  }
  report('b', { step: 'page errors of the guest', errors: at.errors.map((one) => String(one).slice(0, 200)) });
  assert.deepEqual(failed, []);
  assert.deepEqual(at.errors, []);
});
