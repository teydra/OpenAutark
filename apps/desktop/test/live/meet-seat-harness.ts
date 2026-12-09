// F4 (meetings, PR 1/2): what the live seat checks share – the Meet page steps (the product's own, meet-dom.ts: the join, the name, the
// knock, the state of the visit), WAV files, silencedetect, and the RAM/CPU of a browser's process tree.
// Test-only. Owns: those helpers. Never: product code paths.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { SeatBrowser } from '../../src/runtime/calls/meet/seat-browser.ts';
import { askToJoin, continueAsGuest, leaveCall, meetState, readMeet, typeName, type MeetPage } from '../../src/runtime/calls/meet/meet-dom.ts';
import { pageEval, type PageEval } from '../../src/runtime/calls/meet/seat-audio.ts';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- the Meet page (the product's own steps: meet-dom.ts)

export interface Seat extends MeetPage { browser: SeatBrowser; ev: PageEval; send: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>> }

export function seatOf(browser: SeatBrowser): Seat {
  const ev = pageEval(browser.cdp, browser.sessionId);
  return { browser, ev, eval: ev, send: (method, params = {}) => browser.cdp.send(method, params, browser.sessionId) };
}

export const bodyText = async (seat: Seat) => (await readMeet(seat)).text.slice(0, 300);

/** Clicks "Leave call" (the meeting's own step, meet-dom.ts); false when the page has no such button. */
export const leaveMeeting = async (seat: Seat) => leaveCall(seat, await readMeet(seat));

/** Open the meeting link, name the seat, knock once. Waits up to `waitMs` for the host to let it in – 'in-call' by meet-dom's reading, never a lobby's hang-up button; returns when it is in. */
export async function knockAndWait(seat: Seat, url: string, name: string, log: (event: string, extra?: Record<string, unknown>) => void, waitMs = 10 * 60_000): Promise<void> {
  await seat.send('Page.enable');
  await seat.send('Browser.grantPermissions', { origin: 'https://meet.google.com', permissions: ['audioCapture'] });
  await seat.send('Page.navigate', { url });
  let named = false;
  for (let i = 0; i < 60 && !named; i += 1) { await sleep(500); const now = await readMeet(seat); if (await continueAsGuest(seat, now)) { await sleep(1000); continue; } named = await typeName(seat, now, name); }
  if (!named) throw new Error(`no name field: ${await bodyText(seat)}`);
  await sleep(1000);
  let knocked = false;
  for (let i = 0; i < 30 && !knocked; i += 1) { knocked = await askToJoin(seat, await readMeet(seat)); if (!knocked) await sleep(500); }
  if (!knocked) throw new Error(`no join button: ${await bodyText(seat)}`);
  log('knock', { name });
  const until = Date.now() + waitMs;
  while (Date.now() < until) { if (meetState(await readMeet(seat)) === 'in-call') { log('admitted'); return; } await sleep(1000); }
  throw new Error(`not admitted in ${waitMs / 1000} s: ${await bodyText(seat)}`);
}

// ---------------------------------------------------------------- WAV and silencedetect

export function writeWav24(file: string, pcm: Uint8Array): void {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.byteLength, 4); head.write('WAVE', 8); head.write('fmt ', 12);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(24_000, 24);
  head.writeUInt32LE(48_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.byteLength, 40);
  writeFileSync(file, Buffer.concat([head, Buffer.from(pcm)]));
}

export function readWav24(file: string): Uint8Array {
  const bytes = readFileSync(file);
  if (bytes.readUInt32LE(24) !== 24_000 || bytes.readUInt16LE(22) !== 1) throw new Error('The clip must be mono 24 kHz PCM16.');
  let at = 12;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(at + 4);
    if (bytes.toString('ascii', at, at + 4) === 'data') return new Uint8Array(bytes.subarray(at + 8, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}

/** Speech segments [start, end] in seconds, as analyze.py found them (silencedetect, -40 dB, minimum silence `minSilence` s). */
export function speech(file: string, minSilence = 0.3): Array<[number, number]> {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', `silencedetect=noise=-40dB:d=${minSilence}`, '-f', 'null', '-'], { encoding: 'utf8' });
  if (out.error) throw new Error(`ffmpeg is not available: ${out.error.message}`);
  const marks = [...String(out.stderr).matchAll(/silence_(start|end): ([0-9.]+)/g)].map((m) => [m[1]!, Number(m[2])] as const);
  const total = Number(/Duration: (\d+):(\d+):([\d.]+)/.exec(String(out.stderr))?.slice(1).reduce((s, v, i) => s + Number(v) * [3600, 60, 1][i]!, 0) ?? 0);
  const segments: Array<[number, number]> = [];
  let from = 0;
  for (const [kind, t] of marks) {
    if (kind === 'start') { if (t > from) segments.push([from, t]); } else from = t;
  }
  if (total > from + 0.05 && (marks.length === 0 || marks[marks.length - 1]![0] === 'end')) segments.push([from, total]);
  return segments;
}

/** Silences longer than `minSilence` s that lie BETWEEN the first and the last speech of a recording: the gaps inside what was said. */
export function gapsInside(file: string, minSilence = 0.06): Array<{ at: number; length: number }> {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', `silencedetect=noise=-40dB:d=${minSilence}`, '-f', 'null', '-'], { encoding: 'utf8' });
  const text = String(out.stderr);
  const duration = /Duration: (\d+):(\d+):([\d.]+)/.exec(text)?.slice(1).reduce((sum, v, i) => sum + Number(v) * [3600, 60, 1][i]!, 0) ?? 0;
  const starts = [...text.matchAll(/silence_start: ([0-9.]+)/g)].map((m) => Number(m[1]));
  const ends = [...text.matchAll(/silence_end: ([0-9.]+) \| silence_duration: ([0-9.]+)/g)].map((m) => ({ end: Number(m[1]), length: Number(m[2]) }));
  // the first silence runs to where speech starts (it begins at 0) and the last one to the end of the file: neither is INSIDE the speech
  return ends.map((e, i) => ({ at: +starts[i]!.toFixed(3), length: +e.length.toFixed(3), end: e.end })).filter((g) => g.at > 0.02 && g.end < duration - 0.05).map(({ at, length }) => ({ at, length }));
}

// ---------------------------------------------------------------- RAM and CPU of a browser's process tree (Linux; the Windows proof has its own script)

export interface TreeSample { at: number; processes: number; pssMb: number; rssMb: number; cpuTicks: number }

function descendants(root: number): number[] {
  const parents = new Map<number, number[]>();
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      (parents.get(ppid) ?? parents.set(ppid, []).get(ppid)!).push(Number(name));
    } catch { /* gone */ }
  }
  const all = [root];
  for (let i = 0; i < all.length; i += 1) all.push(...(parents.get(all[i]!) ?? []));
  return all;
}

export function treeSample(root: number): TreeSample {
  let pss = 0, rss = 0, ticks = 0, count = 0;
  for (const pid of descendants(root)) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').slice(readFileSync(`/proc/${pid}/stat`, 'utf8').lastIndexOf(')') + 2).split(' ');
      ticks += Number(stat[11]) + Number(stat[12]);
      const smaps = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      pss += Number(/Pss:\s+(\d+)/.exec(smaps)?.[1] ?? 0);
      rss += Number(/Rss:\s+(\d+)/.exec(smaps)?.[1] ?? 0);
      count += 1;
    } catch { /* gone */ }
  }
  return { at: Date.now(), processes: count, pssMb: Math.round(pss / 1024), rssMb: Math.round(rss / 1024), cpuTicks: ticks };
}

/** CPU of the tree between two samples, in percent of ONE core (a Linux tick is 10 ms). */
export const cpuPercent = (a: TreeSample, b: TreeSample) => +(((b.cpuTicks - a.cpuTicks) * 10) / (b.at - a.at) * 100).toFixed(1);

/** The same numbers on Windows: private working set, working set and CPU time of the browser's process tree (PowerShell; `ParentProcessId` walks the tree). */
export function treeSampleWin(root: number): TreeSample {
  const script = `$all = Get-CimInstance Win32_Process; $ids = @(${root}); $i = 0; while ($i -lt $ids.Count) { $p = $ids[$i]; $all | Where-Object { $_.ParentProcessId -eq $p } | ForEach-Object { $ids += $_.ProcessId }; $i++ }; $mine = $all | Where-Object { $ids -contains $_.ProcessId }; $perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains $_.IDProcess }; 'ws=' + ($mine | Measure-Object WorkingSetSize -Sum).Sum; 'priv=' + ($perf | Measure-Object WorkingSetPrivate -Sum).Sum; 'cpu=' + (($mine | Measure-Object KernelModeTime -Sum).Sum + ($mine | Measure-Object UserModeTime -Sum).Sum); 'n=' + @($mine).Count`;
  const out = spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout;
  const value = (key: string) => Number(new RegExp(`${key}=(\\d+)`).exec(out)?.[1] ?? 0);
  // private working set (shared pages counted once, like Pss) and the plain working set; Windows times are 100 ns units, a "tick" here is 10 ms
  return { at: Date.now(), processes: value('n'), pssMb: Math.round(value('priv') / 1048576), rssMb: Math.round(value('ws') / 1048576), cpuTicks: Math.round(value('cpu') / 100_000) };
}
