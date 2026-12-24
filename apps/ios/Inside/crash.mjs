// Why an app on the simulator ended by itself: macOS writes a report some seconds later, and this puts its telling part into a few lines.
// Owns: finding and reading that report. Never: prints the whole of it (it holds the Mac's paths and environment).

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** The newest report about `app` written after `since` (ms), waited for up to `waitMs`: what ended it and the calls of the thread it was in. */
export function crashReport(app, since, waitMs = 30_000) {
  const dir = path.join(homedir(), 'Library/Logs/DiagnosticReports');
  for (const until = Date.now() + waitMs; ; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)) {
    const found = (existsSync(dir) ? readdirSync(dir) : []).filter((name) => name.startsWith(app) && name.endsWith('.ips'))
      .map((name) => ({ file: path.join(dir, name), at: statSync(path.join(dir, name)).mtimeMs })).filter((one) => one.at >= since).sort((a, b) => b.at - a.at)[0];
    if (found) { try { return readReport(readFileSync(found.file, 'utf8')); } catch (error) { if (Date.now() > until) return `the crash report is not readable: ${error.message}`; } }
    else if (Date.now() > until) return `macOS wrote no crash report within ${Math.round(waitMs / 1000)} s: the app left by itself, or was killed`;
  }
}

/** One field of the report on one line; the words of dyld and of an abort can name folders of whoever uses the Mac. */
const field = (value) => JSON.stringify(value ?? null).replace(/\/Users\/[^/"\\\s]+/g, '/Users/-').slice(0, 2000);

/** A report is one line of JSON about the report, then the report as JSON. */
export function readReport(text) {
  const { exception, termination, asi, faultingThread, threads = [], usedImages = [] } = JSON.parse(text.slice(text.indexOf('\n') + 1));
  const calls = (thread) => (thread?.frames ?? []).slice(0, 40).map((one) => `    ${usedImages[one.imageIndex]?.name ?? '?'} ${one.symbol ? `${one.symbol} + ${one.symbolLocation ?? 0}` : `0x${(one.imageOffset ?? 0).toString(16)}`}`);
  return [
    `exception: ${field(exception)}`, `ended by: ${field(termination)}`, ...(asi ? [`it said: ${field(asi)}`] : []),
    `thread ${faultingThread} of ${threads.length}, "${threads[faultingThread]?.name ?? threads[faultingThread]?.queue ?? 'no name'}":`, ...calls(threads[faultingThread]),
    `the others: ${threads.filter((_, at) => at !== faultingThread).map((one) => one.name ?? one.queue ?? '-').join(', ')}`,
  ].join('\n');
}
