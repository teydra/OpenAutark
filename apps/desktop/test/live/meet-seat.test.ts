// F4 (meetings, PR 1): the seat's audio, measured. Two live checks, both opt-in (WORKFORCE_LIVE=1), daytime, on teydra-linux:
//  1. loopback (needs GUEST_WAV = a mono 24 kHz test sentence, PUSH_WAV = a gapless 10 s of speech): the real seat browser, page script and
//     pump in front of a local WebRTC page – no Meet, no host. Runs on Linux and Windows (a hidden off-screen window there).
//  2. Meet (needs MEET_TEST_URL = our own test Meet room, and someone who lets the seat and the guest in): the seat and a second
//     normal Chrome (the guest, its mic and speaker are PulseAudio null sinks) join; the guest speaks GUEST_WAV, the seat captures it in the
//     page; the seat speaks PUSH_WAV and the guest's speaker is recorded. The numbers go to MEET_OUT as JSON.
// Never joins any room but the one in MEET_TEST_URL.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openSeatBrowser, type SeatChild } from '../../src/runtime/calls/meet/seat-browser.ts';
import { SeatPump } from '../../src/runtime/calls/meet/seat-audio.ts';
import { seatPageScript } from '../../src/runtime/calls/meet/seat-page.ts';
import { analyse, runLoopback } from './meet-seat-loopback.ts';
import { clickText, knockAndWait, LEAVE_CALL, readWav24, seatOf, sleep, treeSample, writeWav24 } from './meet-seat-harness.ts';

const live = process.env.WORKFORCE_LIVE === '1';
const guestWav = process.env.GUEST_WAV;
const pushWav = process.env.PUSH_WAV;
const out = process.env.MEET_OUT ?? path.join(os.tmpdir(), 'meet-seat-out');

test('seat loopback: in-page capture of a remote track, our voice through the page mic, no stall, no extra gap', { skip: !live || !guestWav || !pushWav ? 'live: set WORKFORCE_LIVE=1, GUEST_WAV and PUSH_WAV' : false, timeout: 300_000 }, async () => {
  const hear = await runLoopback({ guestWav: guestWav!, outDir: out, mode: 'hear', seconds: 30, everyS: 15, tag: 'hear' });
  assert.ok(hear.segments.length >= 2 && hear.segments.every((s) => s.speechSegments === 3), `each sentence shows its 3 speech segments: ${JSON.stringify(hear.segments)}`);
  assert.ok(hear.segments.every((s) => s.startedAfterMs !== null && s.startedAfterMs <= 1000), 'the capture starts within 1 s of the guest');
  assert.equal(hear.stats.stalls, 0);
  const push = await runLoopback({ guestWav: guestWav!, pushWav, outDir: out, mode: 'push', seconds: 16, tag: 'push' });
  assert.equal(push.stats.under, 0, 'the page never ran dry while our voice played');
  assert.equal(push.stats.failures, 0);
});

test('seat in our own test Meet: admitted over the pipe, hears the guest in the page, speaks to the guest', { skip: !live || !process.env.MEET_TEST_URL || !guestWav || !pushWav || process.platform !== 'linux' ? 'live: set WORKFORCE_LIVE=1, MEET_TEST_URL, GUEST_WAV, PUSH_WAV (Linux, PulseAudio)' : false, timeout: 1_800_000 }, async () => {
  const url = process.env.MEET_TEST_URL!;
  mkdirSync(out, { recursive: true });
  const events: Array<Record<string, unknown>> = [];
  const log = (event: string, extra: Record<string, unknown> = {}) => { events.push({ t: Date.now(), event, ...extra }); console.log(event, JSON.stringify(extra)); };
  const pactl = (...args: string[]) => spawnSync('pactl', args, { encoding: 'utf8' }).stdout.trim();
  const modules = [pactl('load-module', 'module-null-sink', 'sink_name=f4spk', 'sink_properties=device.description=f4spk'), pactl('load-module', 'module-null-sink', 'sink_name=f4null', 'sink_properties=device.description=f4null')];
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'seat-meet-'));
  const unmuted = (exe: string, args: string[], env: NodeJS.ProcessEnv) => spawn(exe, args.filter((arg) => arg !== '--mute-audio'), { env, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }) as unknown as SeatChild;
  const guest = await openSeatBrowser({ dataDir, callId: 'guest', lang: 'en', env: { PULSE_SINK: 'f4null', PULSE_SOURCE: 'f4spk.monitor' }, spawnBrowser: unmuted });
  const seat = await openSeatBrowser({ dataDir, callId: 'seat', lang: 'en' });
  const guestPage = seatOf(guest);
  const seatPage = seatOf(seat);
  try {
    // the seat's own page script goes in before Meet's code; the guest is a plain browser with a real (virtual) microphone
    await seatPage.send('Page.enable');
    await seatPage.send('Page.addScriptToEvaluateOnNewDocument', { source: seatPageScript() });
    await Promise.all([
      knockAndWait(guestPage, url, 'Autark test guest', (e, x) => log(`guest ${e}`, x)),
      knockAndWait(seatPage, url, 'Autark test seat (AI)', (e, x) => log(`seat ${e}`, x)),
    ]);
    const pump = new SeatPump(seatPage.ev);
    const frames: Uint8Array[] = [];
    const first: number[] = [];
    pump.start((frame, at) => { if (!first.length) first.push(at); frames.push(frame); });
    const ram = [treeSample(seat.pid!)];
    // hearing: the guest speaks GUEST_WAV into its virtual mic three times; the seat's capture must show it
    const plays: number[] = [];
    for (let i = 0; i < 3; i += 1) { await sleep(5000); plays.push(Date.now()); spawnSync('paplay', ['--device=f4spk', guestWav!]); }
    await sleep(3000);
    // speaking: our voice in 20 ms frames, real time; what the guest's speaker plays is recorded at the OS
    const recording = spawn('parecord', ['--device=f4null.monitor', '--file-format=wav', '--rate=48000', '--channels=1', path.join(out, 'listener-hears-seat.wav')]);
    await sleep(1000);
    const pcm = readWav24(pushWav!);
    const pushStart = Date.now();
    for (let at = 0, k = 0; at + 960 <= pcm.byteLength; at += 960, k += 1) { pump.push(pcm.subarray(at, at + 960)); await sleep(Math.max(0, pushStart + 20 * (k + 1) - Date.now())); }
    await sleep(3000);
    recording.kill('SIGINT');
    ram.push(treeSample(seat.pid!));
    pump.stop();
    const wav = path.join(out, 'seat-hears-guest.wav');
    const all = Buffer.concat(frames);
    writeWav24(wav, all);
    const hear = analyse({ wav, t0: first[0] ?? 0, plays, guestWav: guestWav!, push: false });
    log('result', { hear, push: { startedAt: pushStart }, stats: pump.stats, ramMb: ram.map((r) => r.pssMb) });
    writeFileSync(path.join(out, 'meet-run.json'), JSON.stringify({ events, hear, stats: pump.stats, ram }, null, 1));
    assert.ok(hear.segments.every((s) => s.speechSegments === 3), `the capture shows the guest's 3 speech segments each time: ${JSON.stringify(hear.segments)}`);
    await clickText(seatPage, LEAVE_CALL);
  } finally {
    await seat.close();
    await guest.close();
    for (const id of modules) pactl('unload-module', id);
    rmSync(dataDir, { recursive: true, force: true });
  }
});
