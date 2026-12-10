// F4 (meetings, PR 1): what the live seat checks share – the few Meet page steps they need before PR 2's meet-dom.ts exists
// (text/role lookups in German and English, trusted Input.* clicks), WAV files, silencedetect, and the RAM/CPU of a browser's process tree.
// Test-only. Owns: those helpers. Never: product code paths; the page steps here are NOT the product's (meet-dom.ts will be).

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { SeatBrowser } from '../../src/runtime/calls/meet/seat-browser.ts';
import { pageEval } from '../../src/runtime/calls/meet/seat-audio.ts';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- the Meet page (test-only lookups)

const FIND = (source: string) => `(() => {
  const re = new RegExp(${JSON.stringify(source)}, 'i');
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  for (const e of document.querySelectorAll('button, [role=button], [role=menuitem]')) {
    const text = (e.getAttribute('aria-label') || e.innerText || '').trim();
    if (re.test(text) && visible(e) && !e.disabled) { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text }; }
  }
  return null;
})()`;

export const ASK_TO_JOIN = 'ask to join|teilnahme erbitten|join now|jetzt teilnehmen';
export const LEAVE_CALL = 'leave call|anruf verlassen';

export interface Seat { browser: SeatBrowser; ev: (expression: string) => Promise<unknown>; send: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>> }

export function seatOf(browser: SeatBrowser): Seat {
  return { browser, ev: pageEval(browser.cdp, browser.sessionId), send: (method, params = {}) => browser.cdp.send(method, params, browser.sessionId) };
}

/** A trusted click (Input.dispatchMouseEvent) on the first visible button whose label or text matches; false when there is none. */
export async function clickText(seat: Seat, source: string): Promise<boolean> {
  const hit = await seat.ev(FIND(source)) as { x: number; y: number } | null;
  if (!hit) return false;
  await seat.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hit.x, y: hit.y });
  await seat.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hit.x, y: hit.y, button: 'left', clickCount: 1 });
  await seat.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hit.x, y: hit.y, button: 'left', clickCount: 1 });
  return true;
}

export async function typeName(seat: Seat, name: string): Promise<boolean> {
  const hit = await seat.ev(`(() => { const e = [...document.querySelectorAll('input[type=text]')].find((i) => i.getBoundingClientRect().width > 0); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`) as { x: number; y: number } | null;
  if (!hit) return false;
  for (const type of ['mousePressed', 'mouseReleased']) await seat.send('Input.dispatchMouseEvent', { type, x: hit.x, y: hit.y, button: 'left', clickCount: 3 });
  await seat.send('Input.insertText', { text: name });
  return true;
}

export const inCall = (seat: Seat) => seat.ev(`!!(${FIND(LEAVE_CALL)})`) as Promise<boolean>;
export const bodyText = async (seat: Seat) => String(await seat.ev('document.body.innerText.replace(/\\s+/g, " ").slice(0, 300)'));

/** Open the meeting link, name the seat, knock once. Waits up to `waitMs` for the host to let it in; returns when it is in. */
export async function knockAndWait(seat: Seat, url: string, name: string, log: (event: string, extra?: Record<string, unknown>) => void, waitMs = 10 * 60_000): Promise<void> {
  await seat.send('Page.enable');
  await seat.send('Browser.grantPermissions', { origin: 'https://meet.google.com', permissions: ['audioCapture'] });
  await seat.send('Page.navigate', { url });
  let named = false;
  for (let i = 0; i < 60 && !named; i += 1) { await sleep(500); named = await typeName(seat, name); }
  if (!named) throw new Error(`no name field: ${await bodyText(seat)}`);
  await sleep(1000);
  let knocked = false;
  for (let i = 0; i < 30 && !knocked; i += 1) { knocked = await clickText(seat, ASK_TO_JOIN); if (!knocked) await sleep(500); }
  if (!knocked) throw new Error(`no join button: ${await bodyText(seat)}`);
  log('knock', { name });
  const until = Date.now() + waitMs;
  while (Date.now() < until) { if (await inCall(seat)) { log('admitted'); return; } await sleep(1000); }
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
