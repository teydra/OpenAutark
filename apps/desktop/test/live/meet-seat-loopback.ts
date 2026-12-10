// F4 (meetings, PR 1): the seat's audio without a Meet – the real seat browser (seat-browser.ts, the page script, the pump) in front
// of a LOCAL page that carries sound through two real RTCPeerConnections, so the page's own WebRTC stack hands the seat a remote audio
// track exactly where Meet's would. It measures what does not depend on Meet: in-page capture of a remote track, our voice through the
// page mic, an off-screen window's throttling, a long run's stalls, and RAM/CPU. What only Meet can tell (admission, its codec and noise
// suppression, its network leg) stays in meet-seat.test.ts. Test-only; works on Linux and Windows.

import http from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSeatBrowser } from '../../src/runtime/calls/meet/seat-browser.ts';
import { SeatPump } from '../../src/runtime/calls/meet/seat-audio.ts';
import { seatPageScript } from '../../src/runtime/calls/meet/seat-page.ts';
import { cpuPercent, gapsInside, readWav24, seatOf, sleep, speech, treeSample, treeSampleWin, writeWav24, type TreeSample } from './meet-seat-harness.ts';

const PAGE = `<!doctype html><title>loopback</title><script>
let ctx, dest;
async function link(stream) {
  const a = new RTCPeerConnection(), b = new RTCPeerConnection();
  a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
  b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
  for (const t of stream.getAudioTracks()) a.addTrack(t, stream);
  await a.setLocalDescription(await a.createOffer()); await b.setRemoteDescription(a.localDescription);
  await b.setLocalDescription(await b.createAnswer()); await a.setRemoteDescription(b.localDescription);
}
/** the "guest": a decoded WAV, played into a peer connection whose far end is the seat's remote track */
async function guestReady() {
  ctx = new AudioContext(); dest = ctx.createMediaStreamDestination();
  window.guestBuf = await ctx.decodeAudioData(await (await fetch('/guest.wav')).arrayBuffer());
  await link(dest.stream); return 'ok';
}
function guestPlay() { const s = ctx.createBufferSource(); s.buffer = window.guestBuf; s.connect(dest); const t = Date.now(); s.start(); return t; }
/** our voice: the seat's page mic, sent over a peer connection; its far end is the remote track the seat captures */
async function micLoop() { await link(await navigator.mediaDevices.getUserMedia({ audio: true })); return 'ok'; }
</script>`;

export interface LoopbackResult {
  mode: 'hear' | 'push';
  seconds: number;
  /** Frames' worth of audio captured, in seconds, against the wall clock: a stall shows as a shortfall. */
  capturedSeconds: number;
  /** Per guest sentence: how many speech segments the capture shows, when the first came after the play started, and the same minus the sentence's own leading silence. */
  sourceLeadMs: number;
  /** The raw times (ms, the run's clock), so the analysis can be run again anywhere ffmpeg is. */
  t0: number;
  plays: number[];
  segments: Array<{ playedAt: number; speechSegments: number; startedAfterMs: number | null; latencyMs: number | null }>;
  gaps: Array<{ at: number; length: number }>;
  stats: SeatPump['stats'];
  ram: Array<TreeSample>;
  cpuPercent: number;
  peakPssMb: number;
  wav: string;
}

export interface LoopbackOptions {
  /** The guest's sentence (mono 24 kHz PCM16 WAV; test-de.wav in the probe). */
  guestWav: string;
  outDir: string;
  mode: 'hear' | 'push';
  seconds: number;
  /** hear: seconds between the guest's sentences. */
  everyS?: number;
  /** push: a mono 24 kHz PCM16 WAV the seat speaks, in 20 ms frames in real time. */
  pushWav?: string;
  /** Report the gaps inside the captured speech too (always so for push): a single long sentence played by the guest is the baseline of the codec's own gaps. */
  gaps?: boolean;
  tag: string;
}

export async function runLoopback(options: LoopbackOptions): Promise<LoopbackResult> {
  mkdirSync(options.outDir, { recursive: true });
  const guest = readFileSync(options.guestWav);
  const server = http.createServer((request, response) => {
    if (request.url === '/guest.wav') { response.setHeader('content-type', 'audio/wav'); response.end(guest); return; }
    response.setHeader('content-type', 'text/html'); response.end(PAGE);
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const port = (server.address() as { port: number }).port;
  const win = process.platform === 'win32';
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'seat-loop-'));
  const browser = await openSeatBrowser({
    dataDir, callId: `loop_${options.tag}`, lang: 'en',
  });
  const seat = seatOf(browser);
  const pump = new SeatPump(seat.ev);
  const frames: Uint8Array[] = [];
  const firstFrameAt: number[] = [];
  const sample = () => win ? treeSampleWin(browser.pid!) : treeSample(browser.pid!);
  const ram: TreeSample[] = [];
  try {
    await seat.send('Page.enable');
    await seat.send('Page.addScriptToEvaluateOnNewDocument', { source: seatPageScript() });
    await seat.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await sleep(1500);
    const plays: number[] = [];
    if (options.mode === 'hear') await seat.ev('guestReady()'); else await seat.ev('micLoop()');
    const began = Date.now();
    pump.start((frame, at) => { if (!firstFrameAt.length) firstFrameAt.push(at); frames.push(frame); });
    ram.push(sample());
    // sampling reads /proc or runs PowerShell on THIS thread, which would starve the pump: so only the listening runs sample on the way
    const tickRam = options.mode === 'hear' ? setInterval(() => ram.push(sample()), Math.max(5_000, options.seconds * 1000 / 30)) : undefined;
    if (options.mode === 'hear') {
      const every = (options.everyS ?? 15) * 1000;
      for (let next = began + 2000; next < began + options.seconds * 1000 - every / 2; next += every) { await sleep(Math.max(0, next - Date.now())); plays.push(await seat.ev('guestPlay()') as number); }
      await sleep(options.seconds * 1000 + began - Date.now());
    } else {
      const pcm = readWav24(options.pushWav!);
      await sleep(1000);
      const started = Date.now();
      for (let at = 0, k = 0; at + 960 <= pcm.byteLength; at += 960, k += 1) { pump.push(pcm.subarray(at, at + 960)); await sleep(Math.max(0, started + 20 * (k + 1) - Date.now())); }
      await sleep(options.seconds * 1000 + began - Date.now() > 0 ? options.seconds * 1000 + began - Date.now() : 2000);
    }
    if (tickRam) clearInterval(tickRam);
    ram.push(sample());
    pump.stop();
    const wav = path.join(options.outDir, `${options.tag}.wav`);
    const pcm = Buffer.concat(frames);
    writeWav24(wav, pcm);
    const capturedSeconds = +(pcm.byteLength / 48_000).toFixed(1);
    const t0 = firstFrameAt[0] ?? began;
    // no ffmpeg on this PC (the Windows one): the raw times are in the result and `analyse` runs again where ffmpeg is
    let analysed: ReturnType<typeof analyse> = { sourceLeadMs: 0, segments: [], gaps: [] };
    try { analysed = analyse({ wav, t0, plays, guestWav: options.guestWav, push: options.mode === 'push' || !!options.gaps }); } catch { /* analysed later */ }
    const peakPssMb = Math.max(...ram.map((r) => r.pssMb));
    const cpu = cpuPercent(ram[0]!, ram[ram.length - 1]!);
    const result: LoopbackResult = { mode: options.mode, seconds: options.seconds, capturedSeconds, t0, plays, ...analysed, stats: { ...pump.stats }, ram, cpuPercent: cpu, peakPssMb, wav };
    writeFileSync(path.join(options.outDir, `${options.tag}.json`), JSON.stringify(result, null, 1));
    return result;
  } finally {
    pump.stop();
    await browser.close();
    rmSync(dataDir, { recursive: true, force: true });
    server.close();
  }
}

/** The part that needs ffmpeg: speech segments of the capture against the guest's play times, and the gaps inside the speech. */
export function analyse(input: { wav: string; t0: number; plays: number[]; guestWav: string; push: boolean }): Pick<LoopbackResult, 'sourceLeadMs' | 'segments' | 'gaps'> {
  const segs = speech(input.wav);
  const sourceLeadMs = Math.round((speech(input.guestWav)[0]?.[0] ?? 0) * 1000);
  const segments = input.plays.map((playedAt) => {
    const inside = segs.filter(([start]) => input.t0 + start * 1000 >= playedAt - 200 && input.t0 + start * 1000 < playedAt + 9_500);
    const first = inside[0];
    const after = first ? Math.round(input.t0 + first[0] * 1000 - playedAt) : null;
    return { playedAt, speechSegments: inside.length, startedAfterMs: after, latencyMs: after === null ? null : after - sourceLeadMs };
  });
  return { sourceLeadMs, segments, gaps: input.push ? gapsInside(input.wav) : [] };
}
